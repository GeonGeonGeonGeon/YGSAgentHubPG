#!/usr/bin/env node
// 컨텐츠/파티(content-party) 분야용 Unity 오프라인 컴파일. 허브 툴 unity-offline-compile(rsp 생성·csc 실행·에러 요약)을 실행한 뒤
//   1) csproj 를 안 주면 Assembly-CSharp 를 컴파일
//   2) csc 로그의 에러를 알려진 무관 에러(KNOWN_ERRORS)와 새 에러로 나눠 보이고, 새 에러가 없으면 통과(종료 0)
//   3) 새 에러가 없고 --keep 가 아니면 임시 폴더(로그 포함)를 지움. 새 에러가 있으면 로그를 남김
// 사용: node tools/content-party-offline-compile/run.js <Unity 프로젝트 경로> [csproj...] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]
// 종료 코드: 0 새 에러 없음(알려진 무관 에러만 있어도 0), 1 새 컴파일 에러·csc 실패, 2 입력·환경 오류
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 수정과 무관하게 오프라인 컴파일에서만 나는 에러 (file: 프로젝트 기준 경로 끝, code: 에러 코드, message: 에러 메시지에 들어 있어야 하는 문자열)
// 줄 번호는 파일을 고치면 바뀌므로 쓰지 않고, 같은 파일·코드의 다른 에러가 섞이지 않게 message 로 대상 멤버를 고정
const KNOWN_ERRORS = [
  { file: 'AINode.cs', code: 'CS0507', message: "'AINode.DrawNode()'", why: 'NodeEditor 의 protected internal DrawNode 재정의 — dotnet SDK csc 로 컴파일할 때만 남' },
];
const VALUE_OPTIONS = new Set(['--exclude', '--add', '--warnings']);
const MAX_NEW_LINES = 30;

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'unity-offline-compile', 'run.js');
const args = process.argv.slice(2);
let positional = 0;
for (let i = 0; i < args.length; i += 1) {
  if (VALUE_OPTIONS.has(args[i])) i += 1;
  else if (!args[i].startsWith('--')) positional += 1;
}
if (positional === 1) args.push('Assembly-CSharp');
const keep = args.includes('--keep');

const run = spawnSync(process.execPath, [target, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (run.error) {
  console.error(`unity-offline-compile 실행 실패: ${run.error.message}`);
  process.exit(2);
}
process.stdout.write(run.stdout || '');
process.stderr.write(run.stderr || '');
if (run.status !== 0 && run.status !== 1) process.exit(run.status ?? 2);

// unity-offline-compile 이 찍은 "[csproj] …" 와 "로그: <경로>" 줄로 csproj 별 csc 로그를 찾음
const logs = [];
let current = null;
for (const line of (run.stdout || '').split(/\r?\n/)) {
  const head = line.match(/^\[(.+?)\] 소스 /);
  if (head) current = head[1];
  const log = line.match(/^\s*로그: (.+)$/);
  if (log) logs.push({ name: current, file: log[1].trim() });
}

const DIAG_RE = /^(.*?)\((\d+),\d+(?:,\d+,\d+)?\): error ([A-Za-z]+\d+): (.*)$/;
const NOFILE_RE = /^(?:[^:]*: )?error ([A-Za-z]+\d+): (.*)$/;
const known = [];
const fresh = [];
for (const { name, file } of logs) {
  if (!fs.existsSync(file)) continue;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(DIAG_RE);
    const n = m ? null : line.match(NOFILE_RE);
    if (!m && !n) continue;
    const err = m
      ? { name, file: m[1].replace(/\\/g, '/'), line: m[2], code: m[3], message: m[4] }
      : { name, file: '(파일 없음)', line: '', code: n[1], message: n[2] };
    const rule = KNOWN_ERRORS.find((k) => k.code === err.code && err.message.includes(k.message)
      && (err.file === k.file || err.file.endsWith(`/${k.file}`)));
    if (rule) known.push({ ...err, why: rule.why });
    else fresh.push(err);
  }
}

const where = (e) => `${e.file}${e.line ? `:${e.line}` : ''}`;
const clip = (s) => (s.length > 200 ? `${s.slice(0, 200)}…` : s);
console.log('\n[알려진 무관 에러 구분]');
console.log(`  알려진 무관 에러 ${known.length}개${known.length ? ':' : ''}`);
for (const e of known) console.log(`    ${e.name} ${where(e)} ${e.code} (${e.why})`);
console.log(`  새 에러 ${fresh.length}개${fresh.length ? ':' : ''}`);
for (const e of fresh.slice(0, MAX_NEW_LINES)) console.log(`    ${e.name} ${where(e)} ${e.code} ${clip(e.message)}`);
if (fresh.length > MAX_NEW_LINES) console.log(`    … 외 ${fresh.length - MAX_NEW_LINES}개 (로그 참고)`);

// 에러 줄 없이 csc 가 실패한 경우(크래시·시간 초과, 로그를 못 찾은 경우)도 실패로 봄
const cscCrash = (run.stdout || '').includes('에러 줄은 없지만 컴파일이 실패했습니다') || (run.status === 1 && known.length === 0);
const failed = fresh.length > 0 || cscCrash;
const dirs = [...new Set(logs.map((l) => path.dirname(l.file)))];
if (!failed && !keep) {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  if (dirs.length) console.log(`  임시 폴더 삭제: ${dirs.join(', ')}`);
} else if (dirs.length) {
  console.log(`  임시 폴더 남김: ${dirs.join(', ')}`);
}

const verdict = failed
  ? (fresh.length ? `실패 — 새 에러 ${fresh.length}개` : '실패 — 에러 줄 없이 csc 실패 (위 로그 끝 참고)')
  : `통과 — 새 에러 0${known.length ? ` (알려진 무관 에러 ${known.length}개 제외)` : ''}`;
console.log(`판정: ${verdict}`);
process.exit(failed ? 1 : 0);
