// 안내서 소제목 줄 범위 색인: docs/guide/*.md 의 제목(#)과 굵은 항목(- **이름**)을 줄 범위와 함께 보여줌
// 사용: node scripts/doc-index.js [검색어...]
//   검색어 없으면 전체 목록, 있으면 제목이나 그 범위 내용에 검색어(대소문자 무시)가 모두 들어 있는 항목만
// 찾은 범위를 Read(offset=시작 줄, limit=줄 수)로 바로 읽기 위한 것. 읽기만 하고 파일을 만들거나 고치지 않음
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const guideDir = path.join(rootDir, 'docs', 'guide');
const HEADING = /^(#{1,4})\s+(.+)$/;
const BOLD_ITEM = /^- \*\*([^*]+)\*\*/;
const TITLE_MAX = 80;

// 반환 [{ file, start, end, title, heading, isHeading }] (줄 번호 1부터)
function entriesOf(file) {
  const lines = fs.readFileSync(path.join(guideDir, file), 'utf8').split(/\r?\n/);
  const entries = [];
  let heading = '';
  let inFence = false;
  lines.forEach((line, index) => {
    if (/^```/.test(line)) inFence = !inFence;
    if (inFence) return;
    const headingMatch = line.match(HEADING);
    const itemMatch = !headingMatch && line.match(BOLD_ITEM);
    if (!headingMatch && !itemMatch) return;
    if (headingMatch) heading = headingMatch[2].trim();
    entries.push({ file, start: index + 1, title: (headingMatch ? `${headingMatch[1]} ${headingMatch[2]}` : itemMatch[1]).trim(), heading, isHeading: Boolean(headingMatch), lines });
  });
  // 범위 끝: 제목은 다음 제목 앞, 굵은 항목은 다음 제목·굵은 항목 앞 (끝의 빈 줄 제외)
  entries.forEach((entry, index) => {
    const next = entries.slice(index + 1).find((other) => other.isHeading || !entry.isHeading);
    let end = next ? next.start - 1 : lines.length;
    while (end > entry.start && !lines[end - 1].trim()) end -= 1;
    entry.end = end;
  });
  return entries;
}

const files = fs.readdirSync(guideDir).filter((file) => file.endsWith('.md')).sort();
const terms = process.argv.slice(2).map((term) => term.toLowerCase()).filter(Boolean);
const clip = (text) => (text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX)}…` : text);
let shown = 0;
for (const file of files) {
  const matched = entriesOf(file).filter((entry) => !terms.length
    || terms.every((term) => entry.lines.slice(entry.start - 1, entry.end).join('\n').toLowerCase().includes(term)));
  // 검색 때는 가장 좁은 범위만: 안의 굵은 항목이 걸린 제목은 빼고 그 항목만 보여줌
  const narrowest = terms.length
    ? matched.filter((entry) => !entry.isHeading || !matched.some((item) => !item.isHeading && item.start > entry.start && item.end <= entry.end))
    : matched;
  for (const entry of narrowest) {
    const where = `docs/guide/${file}:${entry.start}-${entry.end} (${entry.end - entry.start + 1}줄)`;
    const parent = !entry.isHeading && entry.heading ? `  [${clip(entry.heading)}]` : '';
    console.log(`${where}  ${clip(entry.title)}${parent}`);
    shown += 1;
  }
}
if (!shown) console.log(terms.length ? `"${terms.join(' ')}" 가 들어 있는 소제목이 없습니다. Grep 으로 찾으세요.` : '소제목이 없습니다.');
