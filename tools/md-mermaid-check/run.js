// md 파일 안 Mermaid 블록 문법 검사: node tools/md-mermaid-check/run.js <md 파일|폴더> [...]
// 블록마다 OK/FAIL·다이어그램 종류·md 줄 번호·오류 요약을 출력. 종료 0 모두 통과(블록 없음 포함)·1 실패 블록 있음·2 입력 오류
// mermaid 는 일부 종류(class·state·gantt 등)에서 DOMPurify 를 쓰므로 linkedom 가짜 창을 전역에 둔 뒤 불러온다
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', '.git', 'Library', 'Temp', 'obj']);

function usage(msg) {
  if (msg) console.error(msg);
  console.error('사용법: node tools/md-mermaid-check/run.js <md 파일|폴더> [...]');
  process.exit(2);
}

function collectMd(target, out) {
  const stat = fs.statSync(target);
  if (stat.isFile()) { out.push(target); return; }
  for (const ent of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, ent.name);
    if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) collectMd(full, out); }
    else if (/\.(md|markdown)$/i.test(ent.name)) out.push(full);
  }
}

// 펜스 코드 블록 중 언어가 mermaid 인 것만. 다른 펜스 안의 ```mermaid 글자는 무시
// 목록 안 펜스는 4칸 이상 들여쓸 수 있어 들여쓰기 제한을 두지 않고, 본문은 여는 펜스 들여쓰기만큼 앞 공백을 걷어냄
function extractBlocks(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let open = null;
  for (let i = 0; i < lines.length; i++) {
    if (!open) {
      const m = /^([ \t]*)(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]);
      if (m) open = { indent: m[1].length, fence: m[2], lang: m[3].toLowerCase(), start: i + 1, body: [] };
      continue;
    }
    const close = /^[ \t]*(`{3,}|~{3,})\s*$/.exec(lines[i]);
    if (close && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
      if (open.lang === 'mermaid') blocks.push({ line: open.start, code: open.body.join('\n') });
      open = null;
    } else open.body.push(lines[i].replace(new RegExp(`^[ \\t]{0,${open.indent}}`), ''));
  }
  if (open && open.lang === 'mermaid') blocks.push({ line: open.start, code: open.body.join('\n'), unclosed: true });
  return blocks;
}

function headerKind(code) {
  const lines = code.split('\n');
  let i = 0;
  if (lines[0]?.trim() === '---') { i = 1; while (i < lines.length && lines[i].trim() !== '---') i++; i++; }
  for (; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t && !t.startsWith('%%')) return t.split(/\s+/)[0];
  }
  return '(빈 블록)';
}

function summarize(err, block) {
  const raw = String(err?.message || err || '알 수 없는 오류').replace(/\r/g, '');
  const parts = raw.split('\n').map((s) => s.trim()).filter(Boolean);
  const m = /line (\d+)/i.exec(parts[0] || '');
  const blockLines = block.code.split('\n').length;
  const at = m ? block.line + Math.min(Number(m[1]), blockLines) : null;
  // 'Parse error on line N:' + 코드 조각 + 화살표 줄 + 'Expecting ...' 중 첫 줄과 마지막 줄만
  let msg = parts.length > 2 && /^Parse error/i.test(parts[0]) ? `${parts[0]} ${parts[parts.length - 1]}` : parts.slice(0, 2).join(' ');
  if (msg.length > 220) msg = msg.slice(0, 217) + '...';
  return { at, msg };
}

async function loadMermaid() {
  const req = createRequire(import.meta.url);
  const { parseHTML } = req('linkedom');
  const { window } = parseHTML('<!doctype html><html><body></body></html>');
  globalThis.window = window;
  globalThis.document = window.document;
  const { default: mermaid } = await import(pathToFileURL(req.resolve('mermaid')).href);
  mermaid.initialize({ startOnLoad: false });
  return mermaid;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('-h') || args.includes('--help')) usage();
  const files = [];
  for (const a of args) {
    if (!fs.existsSync(a)) usage(`경로 없음: ${a}`);
    collectMd(path.resolve(a), files);
  }
  if (!files.length) usage('md 파일 없음');

  let mermaid;
  try { mermaid = await loadMermaid(); }
  catch (e) { console.error(`mermaid·linkedom 을 불러오지 못함(허브 폴더에서 npm install 필요): ${e.message}`); process.exit(2); }

  let ok = 0, fail = 0;
  for (const file of files) {
    const blocks = extractBlocks(fs.readFileSync(file, 'utf8'));
    if (!blocks.length) continue;
    console.log(file);
    for (const b of blocks) {
      const kind = headerKind(b.code);
      if (b.unclosed) {
        fail++;
        console.log(`  FAIL ${b.line}행 ${kind} — 닫는 펜스 없음`);
        continue;
      }
      try {
        const r = await mermaid.parse(b.code);
        ok++;
        console.log(`  OK   ${b.line}행 ${r?.diagramType || kind}`);
      } catch (e) {
        fail++;
        const s = summarize(e, b);
        console.log(`  FAIL ${b.line}행 ${kind}${s.at ? ` (오류 ${s.at}행 부근)` : ''} — ${s.msg}`);
      }
    }
  }
  console.log(`합계: 블록 ${ok + fail}개, OK ${ok}, FAIL ${fail} (md ${files.length}개 검사)`);
  process.exit(fail ? 1 : 0);
}

main();
