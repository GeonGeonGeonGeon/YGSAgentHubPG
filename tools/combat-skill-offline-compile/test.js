// combat-skill-offline-compile 테스트: node tools/combat-skill-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 csproj 기본값(Assembly-CSharp)·csproj 파일 경로 입력·--warnings 대상 파일 경고·
// 기준선 무관 에러(AINode CS0507) 제외·새 에러 목록·로그 경로·종료 코드를 확인하고, 전달 대상 툴의 테스트도 함께 실행. 실제 Unity·dotnet 은 쓰지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const TARGET_TEST = path.join(here, '..', 'content-musang-offline-compile', 'test.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-compile-test-'));

// 가짜 csc: 소스에 KNOWN 이면 AINode CS0507, ERR 이면 새 에러, WARN 이면 경고를 찍음. 에러가 있으면 종료 1, 없으면 -out dll 을 씀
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
  if (text.includes('ERR')) { console.log(src + "(212,17): error CS1061: 'SkillData' does not contain a definition for 'MusangCoolTime'"); errors += 1; }
  if (text.includes('WARN')) console.log(src + "(48,22): warning CS0414: The field 'SkillButtonUI.lastClick' is assigned but its value is never used");
}
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`);

const project = path.join(base, 'proj');
const files = {
  'Assets/Scripts/UI/Skill/SkillButtonUI.cs': 'class SkillButtonUI { WARN }',
  'Assets/Scripts/UI/Skill/SkillSlotUI.cs': 'class SkillSlotUI { WARN }',
  'Assets/Scripts/Skill/MusangSkill.cs': 'class MusangSkill { ERR }',
  'Assets/Scripts/AI/BehaviourTree/NodeEditor/Nodes/AINode.cs': 'class AINode { KNOWN }',
  'Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll': 'old',
  'Assembly-CSharp.csproj': `<Project>
  <PropertyGroup><AssemblyName>Assembly-CSharp</AssemblyName></PropertyGroup>
  <ItemGroup>
    <Compile Include="Assets\\Scripts\\UI\\Skill\\SkillButtonUI.cs" />
    <Compile Include="Assets\\Scripts\\UI\\Skill\\SkillSlotUI.cs" />
    <Compile Include="Assets\\Scripts\\Skill\\MusangSkill.cs" />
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
  const m = out.match(/로그: (.+)[\/][^\/\n]+\.log/);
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

test('없는 csproj 이름이면 종료 2', () => {
  const r = run([project, 'Assembly-Nothing'], fake);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /Assembly-Nothing\.csproj 가 없습니다/);
});

test('새 에러가 있으면 종료 1, 에러 목록(파일:줄 코드 메시지)과 로그 경로를 보이고 AINode CS0507 은 무관 에러로 뺌', () => {
  const r = run([project], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /\[Assembly-CSharp\] 소스 4개/);
  assert.match(r.out, /알려진 무관 에러 1개:\n\s+Assembly-CSharp \S+AINode\.cs:129 CS0507/);
  assert.match(r.out, /새 에러 1개:\n\s+Assembly-CSharp Assets\/Scripts\/Skill\/MusangSkill\.cs:212 CS1061 'SkillData' does not contain/);
  assert.match(r.out, /판정: 실패 — 새 에러 1개/);
  const dir = tempDirOf(r.out);
  assert.ok(fs.existsSync(path.join(dir, 'Assembly-CSharp.log')), '로그가 남아야 함');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('새 에러를 빼면(--exclude) 기준선 에러만 남아 종료 0, --warnings 대상 파일 경고만 보이고 임시 폴더 삭제', () => {
  const r = run([project, '--exclude', 'Skill/MusangSkill.cs', '--warnings', 'SkillButtonUI'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /소스 3개 \(제외 1\)/);
  assert.match(r.out, /경고 \(SkillButtonUI\): 1개/);
  assert.match(r.out, /SkillButtonUI\.cs[\s\S]*CS0414/);
  assert.match(r.out, /판정: 통과 — 새 에러 0/);
  assert.equal(fs.existsSync(tempDirOf(r.out)), false);
});

test('csproj 파일 경로만 줘도 그 csproj 를 컴파일', () => {
  const r = run([path.join(project, 'Assembly-CSharp.csproj'), '--exclude', 'MusangSkill.cs'], fake);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /\[Assembly-CSharp\] 소스 3개/);
});

test('--include-known 이면 AINode CS0507 도 에러로 세어 종료 1', () => {
  const r = run([project, '--include-known', '--exclude', 'MusangSkill.cs'], fake);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /CS0507/);
});

test('전달 대상 content-musang-offline-compile 테스트 통과', () => {
  const r = spawnSync(process.execPath, [TARGET_TEST], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

fs.rmSync(base, { recursive: true, force: true });
console.log(failed ? `${failed}개 실패` : '모두 통과');
process.exit(failed ? 1 : 0);
