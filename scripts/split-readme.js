// README.md 를 목차 + 장별 문서(docs/guide/NN-*.md)로 나눔 (2026-10-22 사용자 요청, 기능 목록 P3-1)
// README 가 약 10만 토큰이라 허브 대화가 매번 일부를 찾아 읽어야 했음. 1·2장(준비물·설치)은 짧아 README 에 남기고 3장부터 옮김
// 한 번만 실행: docs/guide 에 이미 장 문서가 있으면 아무것도 하지 않음. 실행: node scripts/split-readme.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const README = path.join(ROOT, 'README.md');
const GUIDE_DIR = path.join(ROOT, 'docs', 'guide');
const KEEP_INLINE = new Set([1, 2]);
const SLUGS = {
  3: 'screens', 4: 'new-task', 5: 'permissions', 6: 'sessions', 7: 'hub-chat',
  8: 'usage', 9: 'cost', 10: 'folders', 11: 'troubleshooting',
};

if (fs.existsSync(GUIDE_DIR) && fs.readdirSync(GUIDE_DIR).some((name) => /^\d\d-.*\.md$/.test(name))) {
  console.log('docs/guide 에 이미 장 문서가 있어 건너뜀');
  process.exit(0);
}

const eol = fs.readFileSync(README, 'utf8').includes('\r\n') ? '\r\n' : '\n';
const lines = fs.readFileSync(README, 'utf8').split(/\r?\n/);
const chapters = [];
let preamble = [];
let current = null;
let inFence = false;
for (const line of lines) {
  if (/^```/.test(line)) inFence = !inFence;
  const match = !inFence && /^## (\d+)\.\s*(.+)$/.exec(line);
  if (match) {
    current = { number: Number(match[1]), title: match[2].trim(), lines: [line] };
    chapters.push(current);
  } else if (current) current.lines.push(line);
  else preamble.push(line);
}
if (!chapters.length) throw new Error('"## N. 제목" 형식의 장을 찾지 못함');

fs.mkdirSync(GUIDE_DIR, { recursive: true });
const index = [];
const inline = [];
for (const chapter of chapters) {
  if (KEEP_INLINE.has(chapter.number)) {
    inline.push(...chapter.lines);
    continue;
  }
  const fileName = `${String(chapter.number).padStart(2, '0')}-${SLUGS[chapter.number] ?? `chapter-${chapter.number}`}.md`;
  // 장 제목은 문서 제목(#)으로, 아래 소제목 단계는 그대로
  const body = [`# ${chapter.number}. ${chapter.title}`, '', `> YulGangProjectHub(AgentHubPG) 안내서의 ${chapter.number}장. 목차는 루트 README.md`, ...chapter.lines.slice(1)];
  while (body.at(-1) === '') body.pop();
  fs.writeFileSync(path.join(GUIDE_DIR, fileName), `${body.join(eol)}${eol}`);
  const subheadings = chapter.lines.slice(1).filter((line) => /^### /.test(line)).map((line) => line.slice(4).trim());
  index.push(`- [${chapter.number}. ${chapter.title}](docs/guide/${fileName})${subheadings.length ? ` — ${subheadings.join(' · ')}` : ''}`);
  console.log(`${fileName}: ${chapter.lines.length}줄`);
}

while (preamble.at(-1) === '') preamble.pop();
while (inline.at(-1) === '') inline.pop();
const readme = [
  ...preamble,
  '',
  '## 안내서 목차',
  '',
  '1·2장은 이 파일 아래에, 3장부터는 `docs/guide/` 의 장별 문서에 있다. 장 번호로 서로 가리킨다 (예: "4장 `대기열과 동시 실행`" → `docs/guide/04-new-task.md` 의 그 소제목). 기능·화면·동작을 바꾸면 해당 장 문서를 같은 작업 안에서 갱신한다.',
  '',
  ...index,
  '',
  ...inline,
];
fs.writeFileSync(README, `${readme.join(eol)}${eol}`);
console.log(`README.md: ${readme.length}줄 (원래 ${lines.length}줄)`);
