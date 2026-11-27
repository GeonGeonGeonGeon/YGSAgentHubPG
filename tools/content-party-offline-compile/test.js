// content-party-offline-compile 테스트: node tools/content-party-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 기본 csproj(Assembly-CSharp)·알려진 무관 에러 구분·종료 코드·임시 폴더 정리를 확인하고,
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
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'party-compile-test-'));

// 가짜 csc: 소스에 KNOWN 이 있으면 AINode CS0507, ERR 가 있으면 새 에러를 찍고 종료 1, 없으면 -out dll 을 씀
const fakeCsc = path.join(base, 'fake-csc.js');
fs.writeFileSync(fakeCsc, `
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2].slice(1), 'utf8').split('\\n');
const out = lines.find((l) => l.startsWith('-out:')).slice(5).replace(/"/g, '');
let errors = 0;
for (const l of lines) {
  if (!l.startsWith('"')) continue;
  const src = l.replace(/"/g, '');
  const text = fs.readFileSync(src, 'utf8');
  if (text.includes('KNOWN')) { console.log(src + "(129,42): error CS0507: 'AINode.DrawNode()': cannot change access modifiers when overriding 'protected internal' inherited member 'Node.DrawNode()'"); errors += 1; }
  if (text.includes('OTHER507')) { console.log(src + "(212,33): error CS0507: 'AINode.OnBodyGUI()': cannot change access modifiers when overriding 'public' inherited member 'Node.OnBodyGUI()'"); errors += 1; }
  if (text.includes('ERR')) { console.log(src + '(5,13): error CS0103: The name PartyMemberLevel does not exist in the current context'); errors += 1; }
}
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`);

const project = path.join(base, 'proj');
const files = {
  'Assets/Scripts/Party/PartyWindow.cs': 'class PartyWindow {}',
  'Assets/Scripts/Party/PartySlot.cs': 'class PartySlot { ERR }',
  'Assets/Scripts/AI/BehaviourTree/NodeEditor/Nodes/AINode.cs': 'class AINode { KNOWN }',
  'Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll': 'old',
  'Assembly-CSharp.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\Party\\PartyWindow.cs" />
    <Compile Include="Assets\\Scripts\\Party\\PartySlot.cs" />
    <Compile Include="Assets\\Scripts\\AI\\BehaviourTree\\NodeEditor\\Nodes\\AINode.cs" />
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
const tempDirOf = (out) => {
  const m = out.match(/로그: (.+)[\\/]Assembly-CSharp\.log/);
  assert.ok(m, `로그 줄 없음\n${out}`);
  return m[1].trim();
};

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok - ${name}`); } catch (error) { failed += 1; console.log(`not ok - ${name}\n${error.stack}`); }
}

test('입력 오류는 종료 2 와 사용법을 전달', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.out, /Unity 프로젝트 경로가 필요합니다/);
});

test('csproj 없이 경로만 주면 Assembly-CSharp 를 컴파일하고, 알려진 무관 에러만 있으면 종료 0·임시 폴더 삭제', () => {
  const r = run([project, '--exclude', 'Party/PartySlot.cs'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /\[Assembly-CSharp\] 소스 2개 \(제외 1\)/);
  assert.match(r.out, /알려진 무관 에러 1개:\n\s+Assembly-CSharp Assets\/Scripts\/AI\/BehaviourTree\/NodeEditor\/Nodes\/AINode\.cs:129 CS0507/);
  assert.match(r.out, /새 에러 0개/);
  assert.match(r.out, /판정: 통과 — 새 에러 0 \(알려진 무관 에러 1개 제외\)/);
  assert.match(r.out, /임시 폴더 삭제:/);
  assert.equal(fs.existsSync(tempDirOf(r.out)), false);
});

test('새 에러가 있으면 종료 1, 새 에러 목록과 무관 에러를 나눠 보이고 로그를 남김', () => {
  const r = run([project], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /알려진 무관 에러 1개/);
  assert.match(r.out, /새 에러 1개:\n\s+Assembly-CSharp Assets\/Scripts\/Party\/PartySlot\.cs:5 CS0103/);
  assert.match(r.out, /판정: 실패 — 새 에러 1개/);
  const dir = tempDirOf(r.out);
  assert.ok(fs.existsSync(path.join(dir, 'Assembly-CSharp.log')), '로그가 남아야 함');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AINode.cs 의 다른 멤버 CS0507 은 새 에러로 보고 종료 1·로그 유지', () => {
  const rel = 'Assets/Scripts/AI/BehaviourTree/NodeEditor/Nodes/AINode.cs';
  const ainode = path.join(project, rel);
  fs.writeFileSync(ainode, 'class AINode { KNOWN OTHER507 }');
  try {
    const r = run([project, '--exclude', 'Party/PartySlot.cs'], fake);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /알려진 무관 에러 1개:\n\s+Assembly-CSharp \S+AINode\.cs:129 CS0507/);
    assert.match(r.out, /새 에러 1개:\n\s+Assembly-CSharp \S+AINode\.cs:212 CS0507 'AINode\.OnBodyGUI\(\)'/);
    assert.match(r.out, /판정: 실패 — 새 에러 1개/);
    const dir = tempDirOf(r.out);
    assert.ok(fs.existsSync(path.join(dir, 'Assembly-CSharp.log')), '로그가 남아야 함');
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    fs.writeFileSync(ainode, files[rel]);
  }
});

test('csproj 를 직접 주고 에러가 없으면 종료 0, --keep 이면 임시 폴더 유지', () => {
  const r = run([project, 'Assembly-CSharp', '--exclude', 'Party/PartySlot.cs', '--exclude', 'Nodes/AINode.cs', '--keep'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /결과: 성공 — Assembly-CSharp 에러 0/);
  assert.match(r.out, /알려진 무관 에러 0개\n\s+새 에러 0개/);
  assert.match(r.out, /판정: 통과 — 새 에러 0\n/);
  const dir = tempDirOf(r.out);
  assert.ok(fs.existsSync(path.join(dir, 'Assembly-CSharp.dll')), '--keep 이면 dll 이 남아야 함');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('전달 대상 unity-offline-compile 테스트 통과', () => {
  const r = spawnSync(process.execPath, [TARGET_TEST], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
