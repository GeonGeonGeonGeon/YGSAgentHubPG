// md-mermaid-check 테스트: node tools/md-mermaid-check/test.js (종료 코드 0 이면 통과)
// 임시 폴더에 정상·오류 md 를 만들어 run.js 를 실행하고 종료 코드·출력을 확인. 끝나면 임시 폴더 삭제
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'md-mermaid-check-test-'));
const F = '```';

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

try {
  // 정상: DOMPurify 가 필요한 classDiagram·stateDiagram·gantt, <br> 라벨, CRLF, 다른 펜스 안의 mermaid 글자(무시돼야 함)
  const good = [
    '# 정상', '',
    `${F}mermaid`, 'flowchart TD', '  A["시작<br>둘째 줄"] --> B{분기}', '  B -->|예| C', `${F}`, '',
    `${F}mermaid`, 'classDiagram', '  class PassiveSkill', '  PassiveSkill <|-- Collect', `${F}`, '',
    '~~~mermaid', 'stateDiagram-v2', '  [*] --> Idle', '  Idle --> Run', '~~~', '',
    `${F}mermaid`, 'gantt', '  title 일정', '  section 수집', '  작업 :a1, 2026-11-01, 3d', `${F}`, '',
    `${F}${F[0]}markdown`, `${F}mermaid`, 'flowchart TD', '  A -->', `${F}`, `${F}${F[0]}`, '',
    `${F}js`, 'const x = 1;', `${F}`,
  ].join('\r\n');
  fs.writeFileSync(path.join(base, 'good.md'), good);

  // 오류: 4행 블록의 6행이 깨짐, 13행 알 수 없는 종류, 17행 닫는 펜스 없음
  const bad = [
    '# 오류', '', '앞 문단',
    `${F}mermaid`, 'flowchart TD', '  A[x] --> B{y', `${F}`, '',
    `${F}mermaid`, 'sequenceDiagram', '  A->>B: ok', `${F}`,
    `${F}mermaid`, 'notADiagram', '  x', `${F}`,
    `${F}mermaid`, 'pie', '  "a" : 1',
  ].join('\n');
  fs.mkdirSync(path.join(base, 'sub'));
  fs.writeFileSync(path.join(base, 'sub', 'bad.md'), bad);
  fs.writeFileSync(path.join(base, 'none.md'), '# mermaid 블록 없음\n');
  // 목록 안 4칸 들여쓴 펜스: 4행 깨진 블록은 FAIL, 9행 mindmap 은 상대 들여쓰기가 남아 OK
  fs.writeFileSync(path.join(base, 'list.md'), [
    '# 목록', '- 깨진 항목', '',
    `    ${F}mermaid`, '    flowchart TD', '    A -->', `    ${F}`,
    '1. 정상 항목', `    ${F}mermaid`, '    mindmap', '      root', '        child', `    ${F}`,
  ].join('\n'));

  let r = run(path.join(base, 'good.md'));
  assert.equal(r.code, 0, r.out);
  for (const s of ['OK   3행 flowchart-v2', 'OK   9행 classDiagram', 'OK   15행 stateDiagram', 'OK   21행 gantt', 'OK 4, FAIL 0']) assert.ok(r.out.includes(s), `출력에 "${s}" 없음:\n${r.out}`);

  r = run(path.join(base, 'sub', 'bad.md'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAIL 4행 flowchart \(오류 6행 부근\) — Parse error on line \d+: Expecting /);
  assert.ok(r.out.includes('OK   9행 sequence'), r.out);
  assert.match(r.out, /FAIL 13행 notADiagram — No diagram type detected/);
  assert.ok(r.out.includes('FAIL 17행 pie — 닫는 펜스 없음'), r.out);
  assert.ok(r.out.includes('OK 1, FAIL 3'), r.out);

  r = run(path.join(base, 'list.md'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAIL 4행 flowchart \(오류 6행 부근\) — Parse error/);
  assert.ok(r.out.includes('OK   9행 mindmap'), r.out);

  r = run(path.join(base, 'none.md'));
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('블록 0개'), r.out);

  // 폴더 입력: 하위 md 3개 모두 검사, 하나라도 FAIL 이면 1
  r = run(base);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('OK 6, FAIL 4 (md 4개 검사)'), r.out);

  r = run(path.join(base, 'missing.md'));
  assert.equal(r.code, 2, r.out);
  assert.ok(r.out.includes('경로 없음'), r.out);
  assert.equal(run().code, 2);

  console.log('md-mermaid-check 테스트 통과');
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
