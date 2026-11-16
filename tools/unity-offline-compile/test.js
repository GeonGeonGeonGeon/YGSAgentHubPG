// unity-offline-compile 테스트: node tools/unity-offline-compile/test.js (종료 코드 0 이면 통과)
// 가짜 Unity 프로젝트와 가짜 csc(UNITY_CSC_FAKE_JS)로 실행. 실제 Unity·dotnet 은 쓰지 않음
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'unity-compile-test-'));
const fakeCsc = path.join(base, 'fake-csc.js');
// 가짜 csc: rsp 의 소스를 읽어 ERR 가 있으면 에러, WARN 이 있으면 경고, CRASH 면 진단 없이 종료 3. 에러가 없으면 -out dll 을 씀
fs.writeFileSync(fakeCsc, `
const fs = require('fs');
const lines = fs.readFileSync(process.argv[2].slice(1), 'utf8').split('\\n');
const out = lines.find((l) => l.startsWith('-out:')).slice(5).replace(/"/g, '');
let errors = 0;
for (const l of lines) {
  if (!l.startsWith('"')) continue;
  const src = l.replace(/"/g, '');
  const text = fs.readFileSync(src, 'utf8');
  if (text.includes('CRASH')) { console.log('Unhandled exception: boom'); process.exit(3); }
  if (text.includes('ERR')) { console.log(src.replace(/\\//g, '\\\\') + '(3,7): error CS0246: The type or namespace name Foo could not be found'); errors += 1; }
  if (text.includes('WARN')) console.log(src + '(1,1): warning CS0649: Field x is never assigned');
}
if (lines.some((l) => l.includes('NoSuchLib.dll'))) { console.log('error CS0006: Metadata file NoSuchLib.dll could not be found'); errors += 1; }
if (errors) process.exit(1);
fs.writeFileSync(out, 'dll');
`.replace(/^\n/, ''));

const csproj = ({ name, sources, hints = [], refs = [], extra = '' }) => `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <PropertyGroup><LangVersion>9.0</LangVersion></PropertyGroup>
  <PropertyGroup><AssemblyName>${name}</AssemblyName></PropertyGroup>
  <PropertyGroup>
    <NoWarn>0169;USG0001</NoWarn>
    <DefineConstants>UNITY_EDITOR;DEBUG</DefineConstants>
    <AllowUnsafeBlocks>True</AllowUnsafeBlocks>
  </PropertyGroup>
  <ItemGroup>
${sources.map((s) => `    <Compile Include="${s}" />`).join('\n')}
  </ItemGroup>
  <ItemGroup>
${hints.map((h) => `    <Reference Include="${path.basename(h, '.dll')}">\n      <HintPath>${h}</HintPath>\n    </Reference>`).join('\n')}
  </ItemGroup>
  <ItemGroup>
${refs.map((r) => `    <ProjectReference Include="${r}.csproj">\n      <Name>${r}</Name>\n    </ProjectReference>`).join('\n')}
${extra}
  </ItemGroup>
</Project>
`;

let project;
function makeProject() {
  project = fs.mkdtempSync(path.join(base, 'proj-'));
  const files = {
    'Assets/Scripts/A.cs': 'class A {}',
    'Assets/Scripts/Tests/ATests.cs': 'class ATests {}',
    'Assets/Scripts/New/NewRuntime.cs': 'class NewRuntime {}',
    'Assets/Scripts/New/Editor/NewEditor.cs': 'class NewEditor {}',
    'Assets/Scripts/New/Plugin/PluginOwned.cs': 'class PluginOwned {}',
    'Assets/Editor/E.cs': 'class E {}',
    'Assets/Plugins/P.cs': 'class P {}',
    'Library/ScriptAssemblies/Assembly-CSharp.dll': 'old',
    'Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll': 'old',
    'Library/ScriptAssemblies/Plugin.dll': 'old',
    'Unity/Editor/Data/Managed/UnityEngine/UnityEngine.dll': '',
    'Unity/Editor/Data/NetStandard/netstandard.dll': '',
    'Assembly-CSharp.csproj': csproj({
      name: 'Assembly-CSharp',
      sources: ['Assets\\Scripts\\A.cs', 'Assets\\Scripts\\Tests\\ATests.cs', 'Assets\\Scripts\\Deleted.cs'],
      hints: ['Unity\\Editor\\Data\\Managed\\UnityEngine\\UnityEngine.dll', 'Unity\\Editor\\Data\\NetStandard\\netstandard.dll', 'Other\\netstandard.dll', 'Library\\ScriptAssemblies\\Assembly-CSharp.dll'],
      refs: ['Assembly-CSharp-firstpass'],
    }),
    'Assembly-CSharp-Editor.csproj': csproj({
      name: 'Assembly-CSharp-Editor',
      sources: ['Assets\\Editor\\E.cs'],
      hints: ['Unity\\Editor\\Data\\Managed\\UnityEngine\\UnityEngine.dll'],
      refs: ['Assembly-CSharp', 'Assembly-CSharp-firstpass'],
    }),
    'Plugin.csproj': csproj({ name: 'Plugin', sources: ['Assets\\Scripts\\New\\Plugin\\PluginOwned.cs'] }),
    'NoUnity.csproj': csproj({ name: 'NoUnity', sources: ['Assets\\Scripts\\A.cs'] }),
    'BadRef.csproj': csproj({ name: 'BadRef', sources: ['Assets\\Scripts\\A.cs'], hints: ['Unity\\Editor\\Data\\Managed\\UnityEngine\\UnityEngine.dll', 'Missing\\NoSuchLib.dll'] }),
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
    fs.writeFileSync(path.join(project, rel), text);
  }
}

function run(args, { fake = true } = {}) {
  const env = { ...process.env };
  if (fake) env.UNITY_CSC_FAKE_JS = fakeCsc;
  else delete env.UNITY_CSC_FAKE_JS;
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', env });
  for (const m of `${r.stdout}`.matchAll(/로그: (.+.log)/g)) runTmpDirs.add(path.dirname(m[1]));
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const runTmpDirs = new Set();
const tmpDirOf = (out) => path.dirname(out.match(/로그: (.+\.log)/)[1]);
const rspLines = (dir, name) => fs.readFileSync(path.join(dir, `${name}.rsp`), 'utf8').split('\n');

let failures = 0;
function test(name, fn) {
  try {
    makeProject();
    fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL - ${name}\n${err.stack}`);
  }
}

test('입력 오류는 종료 2', () => {
  assert.equal(run([]).code, 2);
  assert.equal(run([project]).code, 2);
  assert.equal(run([base, 'Assembly-CSharp']).code, 2);
  assert.match(run([project, 'Nope']).out, /Nope\.csproj 가 없습니다/);
  assert.equal(run([project, 'Assembly-CSharp', '--add', 'Assets/NoDir']).code, 2);
  assert.equal(run([project, 'Assembly-CSharp', '--add', 'Assembly-CSharp.csproj']).code, 2);
  assert.equal(run([project, 'Assembly-CSharp', '--bogus']).code, 2);
  assert.equal(run([project, 'Assembly-CSharp', '--exclude']).code, 2);
});

test('Unity 설치 폴더를 못 찾으면 종료 2 (가짜 csc 없이)', () => {
  const r = run([project, 'NoUnity'], { fake: false });
  assert.equal(r.code, 2);
  assert.match(r.out, /DotNetSdkRoslyn\/csc\.dll/);
});

test('csproj 를 rsp 로 옮기고 이어지는 csproj 는 이번에 만든 dll 을 참조', () => {
  const r = run([project, 'Assembly-CSharp', 'Assembly-CSharp-Editor.csproj', '--exclude', 'tests/', '--exclude', '*Nothing*.cs', '--add', 'Assets/Scripts/New', '--keep']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\[Assembly-CSharp\] 소스 2개 \(제외 1, 추가 1, 디스크에 없어 건너뜀 1\)/);
  assert.match(r.out, /건너뜀: Assets\/Scripts\/Deleted\.cs/);
  assert.match(r.out, /추가: Assets\/Scripts\/New\/NewRuntime\.cs/);
  assert.match(r.out, /주의: --exclude \*Nothing\*\.cs 에 맞는 소스가 없습니다/);
  assert.match(r.out, /Assembly-CSharp\.dll 은 이번에 만든 dll 참조/);
  assert.match(r.out, /결과: 성공 — Assembly-CSharp 에러 0 · Assembly-CSharp-Editor 에러 0/);

  const dir = tmpDirOf(r.out);
  const rt = rspLines(dir, 'Assembly-CSharp');
  for (const opt of ['-noconfig', '-nostdlib+', '-target:library', '-unsafe+', '-langversion:9.0', '-define:UNITY_EDITOR;DEBUG', '-nowarn:0169,USG0001']) assert.ok(rt.includes(opt), `${opt} 없음`);
  assert.ok(rt.includes('"Assets\\Scripts\\A.cs"'));
  assert.ok(rt.includes('"Assets/Scripts/New/NewRuntime.cs"'));
  for (const bad of ['ATests.cs', 'Deleted.cs', 'NewEditor.cs', 'PluginOwned.cs']) assert.ok(!rt.some((l) => l.includes(bad)), `${bad} 가 들어감`);
  const rtRefs = rt.filter((l) => l.startsWith('-r:'));
  assert.equal(rtRefs.filter((l) => /netstandard\.dll/i.test(l)).length, 1, '같은 파일명 참조 중복');
  assert.ok(!rtRefs.some((l) => /Assembly-CSharp\.dll/.test(l)), '자기 자신 참조');
  assert.ok(rtRefs.includes('-r:"Library/ScriptAssemblies/Assembly-CSharp-firstpass.dll"'));

  const ed = rspLines(dir, 'Assembly-CSharp-Editor');
  assert.ok(ed.includes('"Assets/Scripts/New/Editor/NewEditor.cs"'));
  assert.ok(!ed.some((l) => l.includes('NewRuntime.cs')));
  assert.ok(ed.includes(`-r:"${path.join(dir, 'Assembly-CSharp.dll')}"`), '이번에 만든 Assembly-CSharp.dll 참조 아님');
  assert.ok(!ed.some((l) => l.includes('Library/ScriptAssemblies/Assembly-CSharp.dll')));
});

test('에러는 파일별로 요약하고 종료 1, 실패한 dll 은 옛 dll 로 참조', () => {
  fs.writeFileSync(path.join(project, 'Assets/Scripts/A.cs'), 'class A { ERR WARN }');
  const r = run([project, 'Assembly-CSharp', 'Assembly-CSharp-Editor', '--warnings', 'Scripts/*.cs']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /csc 종료 코드 1, 에러 1개 \(파일 1개\), 경고 1개/);
  assert.match(r.out, /Assets\/Scripts\/A\.cs \(1\)\n {6}3,7: CS0246 The type or namespace name Foo/);
  assert.match(r.out, /경고 \(Scripts\/\*\.cs\): 1개/);
  assert.match(r.out, /Assembly-CSharp\.dll 은 이번 컴파일 실패로 Library 의 옛 dll 참조/);
  assert.match(r.out, /결과: 실패 — Assembly-CSharp 에러 1 \(실패\) · Assembly-CSharp-Editor 에러 0/);
  const dir = tmpDirOf(r.out);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Assembly-CSharp-Editor.log', 'Assembly-CSharp.log'], '--keep 없이 로그 말고 남음');
});

test('파일 없는 에러와 진단 없는 실패도 실패로 보고', () => {
  const r1 = run([project, 'BadRef']);
  assert.equal(r1.code, 1);
  assert.match(r1.out, /\(파일 없음\) \(1\)\n {6}CS0006 Metadata file NoSuchLib\.dll/);
  fs.writeFileSync(path.join(project, 'Assets/Scripts/A.cs'), 'CRASH');
  const r2 = run([project, 'Assembly-CSharp']);
  assert.equal(r2.code, 1);
  assert.match(r2.out, /에러 줄은 없지만 컴파일이 실패했습니다/);
  assert.match(r2.out, /Unhandled exception: boom/);
});

test('--add 가 넣은 파일이 없으면 주의', () => {
  const r = run([project, 'Assembly-CSharp', '--add', 'Assets/Scripts/New/Editor/NewEditor.cs']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /주의: --add Assets\/Scripts\/New\/Editor\/NewEditor\.cs 에서 넣은 \.cs 가 없습니다/);
});

fs.rmSync(base, { recursive: true, force: true });
for (const dir of runTmpDirs) fs.rmSync(dir, { recursive: true, force: true });
if (failures) {
  console.log(`${failures}개 실패`);
  process.exit(1);
}
console.log('모두 통과');
