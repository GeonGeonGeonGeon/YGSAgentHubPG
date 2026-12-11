#!/usr/bin/env node
// 허브 툴을 다른 분야(소분류)에도 보이게 하는 얇은 툴 생성기.
// 등록부 항목은 분야 하나만 가지므로, 원본 툴에 인자를 그대로 넘기는 run.js·tool.json·test.js 를 tools/<새 이름>/ 에 만든다.
// 사용: node tools/tool-thin-clone/run.js <원본 툴 이름> <새 이름> <분야 id> [--root 허브 폴더]
//   예: node tools/tool-thin-clone/run.js md-mermaid-check web-mermaid-check hub-web
// 종료 코드: 0 생성함, 2 입력 오류(이름 형식·원본 없음·분야 없음·새 폴더 이미 있음)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const USAGE = '사용: node tools/tool-thin-clone/run.js <원본 툴 이름> <새 이름> <분야 id> [--root 허브 폴더]';

function fail(message) {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

const args = process.argv.slice(2);
let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const positional = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--root') {
    if (!args[i + 1]) fail('--root 뒤에 허브 폴더 경로가 필요합니다.');
    root = path.resolve(args[(i += 1)]);
  } else if (args[i].startsWith('--')) fail(`알 수 없는 옵션: ${args[i]}`);
  else positional.push(args[i]);
}
if (positional.length !== 3) fail('원본 툴 이름·새 이름·분야 id 세 개가 필요합니다.');
const [source, name, category] = positional;

for (const [label, value] of [['원본 툴 이름', source], ['새 이름', name]]) {
  if (!NAME_RE.test(value) || value.length > 40) fail(`${label} "${value}" 는 영문 소문자·숫자·하이픈 40자 이내여야 합니다.`);
}
if (source === name) fail('새 이름이 원본 툴 이름과 같습니다.');

const toolsDir = path.join(root, 'tools');
const sourceDir = path.join(toolsDir, source);
const sourceRun = path.join(sourceDir, 'run.js');
const sourceJsonFile = path.join(sourceDir, 'tool.json');
if (!fs.existsSync(sourceRun)) fail(`원본 툴 실행 파일이 없습니다: ${sourceRun}`);
if (!fs.existsSync(sourceJsonFile)) fail(`원본 툴 tool.json 이 없습니다: ${sourceJsonFile}`);
let sourceJson;
try {
  sourceJson = JSON.parse(fs.readFileSync(sourceJsonFile, 'utf8'));
} catch (error) {
  fail(`원본 tool.json 을 읽지 못했습니다: ${error.message}`);
}

const residentFile = path.join(root, 'docs', 'residents', `${category}.md`);
if (!fs.existsSync(residentFile)) fail(`분야 id "${category}" 의 상주 프로필이 없습니다: ${residentFile}`);
const categoryName = (fs.readFileSync(residentFile, 'utf8').match(/^name:[ \t]*(.*)$/m)?.[1] || '').trim() || category;

const targetDir = path.join(toolsDir, name);
if (fs.existsSync(targetDir)) fail(`이미 있는 폴더입니다: ${targetDir}`);

const sourceCommand = String(sourceJson.command || '');
const prefix = `node tools/${source}/run.js`;
const command = sourceCommand.startsWith(prefix)
  ? `node tools/${name}/run.js${sourceCommand.slice(prefix.length)}`
  : `node tools/${name}/run.js <원본 ${source} 과 같은 인자>`;
const sourceTest = typeof sourceJson.test === 'string' ? sourceJson.test : '';

const toolJson = {
  name,
  purpose: sourceJson.purpose || `${source} 와 같은 기능`,
  command,
  input: sourceJson.input || `${source} 와 같은 인자`,
  category,
  test: `node tools/${name}/test.js`,
};
if (sourceJson.noFailCount === true) toolJson.noFailCount = true;

const runJs = `#!/usr/bin/env node
// ${categoryName}(${category}) 분야용 진입점. 허브 툴 ${source} 에 인자를 그대로 넘긴다
// (등록부 항목은 분야 하나만 가지므로, 같은 툴을 이 분야 지시문에도 보이게 함. 실제 동작은 대상 툴이 함)
// 사용: ${command}
// 종료 코드: 대상 툴의 종료 코드를 그대로 돌려줌 (대상 실행 자체가 실패하면 2)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const name = ${JSON.stringify(source)};
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', name, 'run.js');
const run = spawnSync(process.execPath, [target, ...process.argv.slice(2)], { stdio: 'inherit' });
if (run.error) {
  console.error(\`\${name} 실행 실패: \${run.error.message}\`);
  process.exit(2);
}
process.exit(run.status ?? 2);
`;

const testJs = `// ${name} 테스트: node tools/${name}/test.js (허브 폴더에서 실행, 종료 코드 0 이면 통과)
// 인자 없이 실행한 결과(종료 코드·출력)가 원본 ${source} 와 같은지로 전달을 확인하고, 원본 툴의 테스트도 함께 실행
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const SOURCE_TEST = ${JSON.stringify(sourceTest)};
const runNode = (file) => spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8', timeout: 120000 });

let failed = 0;
function test(title, fn) {
  try { fn(); console.log(\`ok - \${title}\`); } catch (error) { failed += 1; console.log(\`not ok - \${title}\\n\${error.stack}\`); }
}

test('인자 없이 실행하면 원본 ${source} 와 종료 코드·출력이 같음', () => {
  const mine = runNode(path.join(here, 'run.js'));
  const orig = runNode(path.join(here, '..', ${JSON.stringify(source)}, 'run.js'));
  assert.equal(mine.status, orig.status, \`\${mine.stdout}\${mine.stderr}\`);
  assert.equal(mine.stdout, orig.stdout);
  assert.equal(mine.stderr, orig.stderr);
});

if (SOURCE_TEST) {
  test(\`원본 테스트 통과: \${SOURCE_TEST}\`, () => {
    const r = spawnSync(SOURCE_TEST, { cwd: root, shell: true, encoding: 'utf8' });
    assert.equal(r.status, 0, \`\${r.stdout}\${r.stderr}\`);
  });
}

console.log(failed ? \`\${failed}개 실패\` : '모두 통과');
process.exit(failed ? 1 : 0);
`;

fs.mkdirSync(targetDir, { recursive: true });
fs.writeFileSync(path.join(targetDir, 'run.js'), runJs);
fs.writeFileSync(path.join(targetDir, 'test.js'), testJs);
fs.writeFileSync(path.join(targetDir, 'tool.json'), `${JSON.stringify(toolJson, null, 2)}\n`);

console.log(`생성: ${path.relative(root, targetDir).replace(/\\/g, '/')}/ (run.js·tool.json·test.js)`);
console.log(`  원본 ${source} → 새 툴 ${name}, 분야 ${categoryName}(${category})`);
console.log(`  command: ${command}`);
if (!sourceCommand.startsWith(prefix)) console.log(`  주의: 원본 command 가 "${prefix}" 로 시작하지 않아 command 를 일반 문구로 넣었습니다. tool.json 을 고치세요.`);
console.log(`  확인: node tools/${name}/test.js (통과하면 허브가 등록부에 올림, registry.json 은 직접 고치지 않음)`);
