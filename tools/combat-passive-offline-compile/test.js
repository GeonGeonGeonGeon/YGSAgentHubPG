// combat-passive-offline-compile 테스트: node tools/combat-passive-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 인자·종료 코드·에러 수·에러 목록이 unity-offline-compile 로 그대로 전달되는지 확인하고,
// 전달 대상 unity-offline-compile 의 테스트도 함께 실행. 실제 Unity·dotnet 은 쓰지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const TARGET_TEST = path.join(here, '..', 'unity-offline-compile', 'test.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'passive-compile-test-'));

// 가짜 csc: 소스에 ERR 가 있으면 에러 줄을 찍고 종료 1, 없으면 -out dll 을 씀
const fakeCsc = path.join(base, 'fake-csc.js');
fs.writeFileSync(fakeCsc, `
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2].slice(1), 'utf8').split('\\n');
const out = lines.find((l) => l.startsWith('-out:')).slice(5).replace(/"/g, '');
let errors = 0;
for (const l of lines) {
  if (!l.startsWith('"')) continue;
  const src = l.replace(/"/g, '');
  if (fs.readFileSync(src, 'utf8').includes('ERR')) { console.log(src + '(7,13): error CS0117: ePassiveItemType does not contain a definition for ADDITEM'); errors += 1; }
}
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`);

const project = path.join(base, 'proj');
const files = {
  'Assets/Scripts/Passive/PassiveSkill.cs': 'class PassiveSkill {}',
  'Assets/Scripts/Passive/PassivePresetSlot.cs': 'class PassivePresetSlot { ERR }',
  'Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll': 'old',
  'Assembly-CSharp.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\Passive\\PassiveSkill.cs" />
    <Compile Include="Assets\\Scripts\\Passive\\PassivePresetSlot.cs" />
  </ItemGroup>
</Project>
`,
};
for (const [rel, text] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
  fs.writeFileSync(path.join(project, rel), text);
}

const run = (args, env = {}) => {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const fake = { UNITY_CSC_FAKE_JS: fakeCsc };

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok - ${name}`); } catch (error) { failed += 1; console.log(`not ok - ${name}\n${error.stack}`); }
}

test('입력 오류는 unity-offline-compile 의 종료 2 와 사용법을 그대로 전달', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.out, /Unity 프로젝트 경로가 필요합니다/);
});

test('컴파일 에러는 종료 1 과 에러 수·파일별 에러 목록을 전달', () => {
  const r = run([project, 'Assembly-CSharp'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /에러 1개 \(파일 1개\)/);
  assert.match(r.out, /Assets\/Scripts\/Passive\/PassivePresetSlot\.cs \(1\)/);
  assert.match(r.out, /CS0117/);
  assert.match(r.out, /결과: 실패 — Assembly-CSharp 에러 1/);
});

test('옵션(--exclude)도 그대로 넘겨 에러 없으면 종료 0', () => {
  const r = run([project, 'Assembly-CSharp', '--exclude', 'Passive/PassivePresetSlot.cs'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /소스 1개 \(제외 1\)/);
  assert.match(r.out, /결과: 성공 — Assembly-CSharp 에러 0/);
});

test('전달 대상 unity-offline-compile 테스트 통과', () => {
  const r = spawnSync(process.execPath, [TARGET_TEST], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
