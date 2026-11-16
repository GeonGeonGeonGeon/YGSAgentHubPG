#!/usr/bin/env node
// 여러 파일의 정확한 문자열 치환·구간 삭제를 한 번에 적용. 하나라도 실패하면 아무 파일도 쓰지 않음
// 사용: node tools/batch-edit/run.js <편집목록.json | -> [--dry-run]
//   편집목록: [{ "file", "find", "replace" }, { "file", "find", "cutUntil", "replace"? }, ...]
//   - find 는 정확히 1곳이어야 함 ("all": true 면 모든 곳 치환, cutUntil 과 함께 못 씀)
//   - cutUntil: find 시작부터 그 뒤 첫 cutUntil 직전까지를 replace(기본 빈 글)로 바꿈 (cutUntil 자체는 남김)
//   - 같은 파일의 편집은 목록 순서대로, 앞 편집 결과 위에 적용
//   - file 은 현재 폴더 기준 상대 경로 또는 절대 경로. CRLF 파일이면 find·replace·cutUntil 의 \n 을 \r\n 으로 맞춤
// 종료 코드: 0 모두 적용, 1 실패 편집 있음(쓰기 안 함), 2 입력 오류
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const source = args.find((arg) => arg !== '--dry-run');

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error('사용: node tools/batch-edit/run.js <편집목록.json | -> [--dry-run]');
  process.exit(2);
}

if (!source) fail('편집 목록 파일 경로(또는 stdin 은 -)가 필요합니다');
let edits;
try {
  const text = source === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(source, 'utf8');
  edits = JSON.parse(text.replace(/^\uFEFF/, ''));
} catch (error) {
  fail(`편집 목록을 읽지 못함 (${error.message})`);
}
if (!Array.isArray(edits) || !edits.length) fail('편집 목록은 비어 있지 않은 JSON 배열이어야 합니다');
edits.forEach((edit, index) => {
  const at = `#${index + 1}`;
  if (typeof edit?.file !== 'string' || !edit.file) fail(`${at} file 이 없습니다`);
  if (typeof edit.find !== 'string' || !edit.find) fail(`${at} find 가 비었습니다`);
  const hasCut = edit.cutUntil !== undefined;
  if (hasCut && (typeof edit.cutUntil !== 'string' || !edit.cutUntil)) fail(`${at} cutUntil 이 비었습니다`);
  if (!hasCut && typeof edit.replace !== 'string') fail(`${at} replace 또는 cutUntil 이 필요합니다`);
  if (hasCut && edit.replace !== undefined && typeof edit.replace !== 'string') fail(`${at} replace 는 문자열이어야 합니다`);
  if (hasCut && edit.all) fail(`${at} cutUntil 과 all 은 함께 쓸 수 없습니다`);
});

const preview = (text) => JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}…` : text);
const countOf = (content, needle) => content.split(needle).length - 1;

// 같은 파일 판별 키: 경로가 달라도(하드링크·심볼릭 링크·대소문자) 실체가 같으면 한 묶음. 읽지 못하는 파일은 경로
function fileKey(full) {
  try {
    const stat = fs.statSync(full, { bigint: true });
    return `${stat.dev}:${stat.ino}`;
  } catch {
    return full;
  }
}

// 파일별로 원문을 읽어 편집을 순서대로 적용 (메모리에서만)
const files = new Map();
const problems = [];
edits.forEach((edit, index) => {
  const at = `#${index + 1} ${edit.file}`;
  const full = path.resolve(edit.file);
  const key = fileKey(full);
  if (!files.has(key)) {
    let content = null;
    try { content = fs.readFileSync(full, 'utf8'); } catch (error) { problems.push(`${at}: 파일을 읽지 못함 (${error.code || error.message})`); }
    files.set(key, { label: edit.file, original: content, content, applied: 0 });
  }
  const entry = files.get(key);
  if (entry.content === null) return;
  const crlf = entry.content.includes('\r\n');
  const eol = (text) => (crlf && text !== undefined ? text.replace(/\r?\n/g, '\r\n') : text);
  const find = eol(edit.find);
  const replace = eol(edit.replace) ?? '';
  const count = countOf(entry.content, find);
  if (count === 0) return problems.push(`${at}: 없음 find=${preview(edit.find)}`);
  if (edit.cutUntil !== undefined) {
    if (count > 1) return problems.push(`${at}: 여러 곳(${count})에 있음 find=${preview(edit.find)} (구간은 1곳만 지정할 수 있음)`);
    const start = entry.content.indexOf(find);
    const end = entry.content.indexOf(eol(edit.cutUntil), start + find.length);
    if (end === -1) return problems.push(`${at}: find 뒤에 없음 cutUntil=${preview(edit.cutUntil)}`);
    entry.content = entry.content.slice(0, start) + replace + entry.content.slice(end);
  } else if (count > 1 && !edit.all) {
    return problems.push(`${at}: 여러 곳(${count})에 있음 find=${preview(edit.find)} (모두 바꾸려면 "all": true)`);
  } else {
    entry.content = entry.content.split(find).join(replace);
  }
  entry.applied += 1;
});

if (problems.length) {
  console.log(`실패 ${problems.length}건 — 아무 파일도 쓰지 않았습니다`);
  for (const line of problems) console.log(`- ${line}`);
  process.exit(1);
}

for (const entry of files.values()) {
  const changed = entry.content !== entry.original;
  if (changed && !dryRun) fs.writeFileSync(path.resolve(entry.label), entry.content, 'utf8');
  console.log(`${dryRun ? '확인' : changed ? '적용' : '변화 없음'} ${entry.label}: 편집 ${entry.applied}건${dryRun && changed ? ' (--dry-run, 쓰지 않음)' : ''}`);
}
console.log(`${dryRun ? '모두 적용 가능' : '완료'}: 파일 ${files.size}개, 편집 ${edits.length}건`);
