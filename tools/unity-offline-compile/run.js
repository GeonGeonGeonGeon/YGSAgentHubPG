#!/usr/bin/env node
// Unity 에디터 없이 Unity 가 만든 csproj 와 Unity 번들 Roslyn(csc.dll, dotnet exec)으로 어셈블리를 컴파일해 에러를 요약
// 사용: node tools/unity-offline-compile/run.js <Unity 프로젝트 경로> <csproj> [csproj...] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]
//   <Unity 프로젝트 경로>: Assets·Library/ScriptAssemblies·*.csproj 가 있는 폴더(…/YulGangS/YulGangS). 바깥 폴더를 줘도 됨
//   <csproj>: Assembly-CSharp, Assembly-CSharp-Editor 처럼 이름(.csproj 생략 가능). 여러 개면 순서대로 컴파일하고,
//             뒤 csproj 가 앞 csproj 를 참조하면 Library/ScriptAssemblies 의 옛 dll 대신 이번에 만든 dll 을 참조
//   소스: csproj 의 <Compile Include> (디스크에 없는 파일은 건너뜀). 참조: <HintPath> + <ProjectReference> 이름의 Library/ScriptAssemblies dll
//   --exclude 패턴: 프로젝트 기준 경로(/ 구분, 대소문자 무시)에 패턴이 들어 있으면 제외. * 는 / 를 넘지 않고 ** 는 넘음 (예: Collection/Editor/, *Tests.cs)
//   --add 경로: csproj 에 아직 없는 새 .cs 파일이나 그 폴더를 넣음(프로젝트 기준 또는 절대 경로). 다른 csproj 에 이미 든 파일은 빼고,
//               경로에 Editor 폴더가 있으면 이름에 Editor 가 든 csproj 에만, 없으면 나머지 csproj 에만 넣음. --exclude 도 적용
//   --warnings 패턴: 경로가 패턴에 맞는 파일의 경고를 파일당 5줄까지 보임(기본은 경고 수만)
//   --keep: 임시 폴더의 rsp·dll 을 지우지 않음(로그는 항상 남김)
// 종료 코드: 0 모든 csproj 에러 0, 1 컴파일 에러·csc 실패, 2 입력·환경 오류
// 테스트 전용: 환경 변수 UNITY_CSC_FAKE_JS 가 있으면 dotnet csc.dll 대신 그 .js 를 node 로 실행
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const USAGE = '사용: node tools/unity-offline-compile/run.js <Unity 프로젝트 경로> <csproj> [csproj...] [--exclude 패턴]... [--add 경로]... [--warnings 패턴] [--keep]';
const COMPILE_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_FILES = 30;
const MAX_LINES_PER_FILE = 10;

function fail(message) {
  console.error(`입력 오류: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

// 인자 해석
const args = process.argv.slice(2);
const positional = [];
const excludes = [];
const adds = [];
let warningPattern = null;
let keep = false;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const v = args[++i];
    if (!v) fail(`${arg} 뒤에 값이 필요합니다`);
    return v;
  };
  if (arg === '--exclude') excludes.push(value());
  else if (arg === '--add') adds.push(value());
  else if (arg === '--warnings') warningPattern = value();
  else if (arg === '--keep') keep = true;
  else if (arg.startsWith('--')) fail(`모르는 옵션 ${arg}`);
  else positional.push(arg);
}
const [rootArg, ...projectArgs] = positional;
if (!rootArg) fail('Unity 프로젝트 경로가 필요합니다');
if (!projectArgs.length) fail('csproj 이름이 하나 이상 필요합니다 (예: Assembly-CSharp Assembly-CSharp-Editor)');

const toSlash = (p) => p.replace(/\\/g, '/');
const key = (p) => toSlash(p).toLowerCase();

// * 는 / 를 넘지 않고 ** 는 넘는 부분 일치 패턴 (대소문자 무시)
function patternRegex(pattern) {
  const p = toSlash(pattern);
  let re = '';
  for (let i = 0; i < p.length; i += 1) {
    if (p[i] === '*' && p[i + 1] === '*') { re += '.*'; i += 1; }
    else if (p[i] === '*') re += '[^/]*';
    else if (p[i] === '?') re += '[^/]';
    else re += p[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(re, 'i');
}

const abs = path.resolve(rootArg);
const project = [abs, path.join(abs, 'YulGangS'), path.dirname(abs)]
  .find((dir) => fs.existsSync(path.join(dir, 'Assets')) && fs.existsSync(path.join(dir, 'Library', 'ScriptAssemblies')));
if (!project) fail(`Assets 와 Library/ScriptAssemblies 가 있는 Unity 프로젝트 폴더가 아닙니다: ${abs}`);
const csprojFiles = projectArgs.map((name) => {
  const file = path.join(project, name.endsWith('.csproj') ? name : `${name}.csproj`);
  if (!fs.existsSync(file)) fail(`${path.basename(file)} 가 없습니다 (Unity 에서 csproj 를 한 번 만들어야 함): ${project}`);
  return file;
});

const decodeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function readCsproj(file) {
  const xml = fs.readFileSync(file, 'utf8');
  const tag = (name) => decodeXml((xml.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1] || '').trim();
  const all = (re) => [...xml.matchAll(re)].map((m) => decodeXml(m[1]));
  return {
    file,
    name: path.basename(file, '.csproj'),
    assemblyName: tag('AssemblyName') || path.basename(file, '.csproj'),
    langVersion: tag('LangVersion'),
    defines: tag('DefineConstants'),
    noWarn: tag('NoWarn'),
    unsafe: /<AllowUnsafeBlocks>\s*true\s*</i.test(xml),
    sources: all(/<Compile Include="([^"]+)"/g),
    hints: all(/<HintPath>([^<]+)<\/HintPath>/g),
    projectRefs: [...xml.matchAll(/<ProjectReference Include="([^"]+)"\s*(?:\/>|>([\s\S]*?)<\/ProjectReference>)/g)]
      .map((m) => decodeXml((m[2] || '').match(/<Name>([^<]+)<\/Name>/)?.[1] || path.basename(toSlash(m[1]), '.csproj'))),
  };
}

// csproj 에 이미 든 소스 → csproj 이름 (--add 폴더에서 다른 어셈블리 소스를 거르는 데 씀)
let ownerIndex = null;
function sourceOwners() {
  if (ownerIndex) return ownerIndex;
  ownerIndex = new Map();
  for (const f of fs.readdirSync(project).filter((n) => n.endsWith('.csproj'))) {
    for (const src of readCsproj(path.join(project, f)).sources) ownerIndex.set(key(src), path.basename(f, '.csproj'));
  }
  return ownerIndex;
}

function listCs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name.endsWith('~')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listCs(full));
    else if (entry.name.endsWith('.cs')) out.push(full);
  }
  return out;
}

const addRules = adds.map((add) => {
  const full = path.resolve(project, add);
  if (!fs.existsSync(full)) fail(`--add 경로가 없습니다: ${full}`);
  const isFile = fs.statSync(full).isFile();
  if (isFile && !full.endsWith('.cs')) fail(`--add 파일은 .cs 여야 합니다: ${full}`);
  return { add, files: (isFile ? [full] : listCs(full)).map((f) => toSlash(path.relative(project, f))), hits: 0 };
});

function addedSources(proj) {
  const result = [];
  const editorProject = /editor/i.test(proj.name);
  for (const rule of addRules) {
    for (const r of rule.files) {
      const owner = sourceOwners().get(key(r));
      if (owner && owner !== proj.name) continue;
      if (/(^|\/)editor\//i.test(r) !== editorProject) continue;
      rule.hits += 1;
      result.push(r);
    }
  }
  return result;
}

function findCsc(hints) {
  const managed = hints.map(toSlash).find((h) => /\/Editor\/Data\/Managed\//i.test(h));
  if (!managed) return null;
  const csc = managed.replace(/\/Editor\/Data\/Managed\/.*$/i, '/Editor/Data/DotNetSdkRoslyn/csc.dll');
  return fs.existsSync(csc) ? csc : null;
}

const DIAG_RE = /^(.*?)\((\d+),(\d+)(?:,\d+,\d+)?\): (error|warning) ([A-Za-z]+\d+): (.*)$/;
const NOFILE_RE = /^(?:[^:]*: )?(error|warning) ([A-Za-z]+\d+): (.*)$/;
function parseDiagnostics(output) {
  const diags = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(DIAG_RE);
    if (m) {
      const file = path.isAbsolute(m[1]) ? toSlash(path.relative(project, m[1])) : toSlash(m[1]);
      diags.push({ file, line: m[2], col: m[3], level: m[4], code: m[5], message: m[6] });
      continue;
    }
    const n = line.match(NOFILE_RE);
    if (n) diags.push({ file: '(파일 없음)', line: '', col: '', level: n[1], code: n[2], message: n[3] });
  }
  return diags;
}

function printByFile(diags, indent, perFile = MAX_LINES_PER_FILE) {
  const byFile = new Map();
  for (const d of diags) {
    if (!byFile.has(d.file)) byFile.set(d.file, []);
    byFile.get(d.file).push(d);
  }
  const files = [...byFile.keys()].sort();
  for (const file of files.slice(0, MAX_FILES)) {
    const list = byFile.get(file);
    console.log(`${indent}${file} (${list.length})`);
    for (const d of list.slice(0, perFile)) {
      const at = d.line ? `${d.line},${d.col}: ` : '';
      console.log(`${indent}  ${at}${d.code} ${d.message.length > 220 ? `${d.message.slice(0, 220)}…` : d.message}`);
    }
    if (list.length > perFile) console.log(`${indent}  … 외 ${list.length - perFile}개`);
  }
  if (files.length > MAX_FILES) console.log(`${indent}… 외 파일 ${files.length - MAX_FILES}개 (로그 참고)`);
  return files.length;
}

const excludeRules = excludes.map((p) => ({ pattern: p, re: patternRegex(p), hits: 0 }));
const isExcluded = (rel) => {
  const rule = excludeRules.find((r) => r.re.test(toSlash(rel)));
  if (rule) rule.hits += 1;
  return Boolean(rule);
};
const warningRe = warningPattern ? patternRegex(warningPattern) : null;

const fake = process.env.UNITY_CSC_FAKE_JS;
const projects = csprojFiles.map((file) => {
  const proj = readCsproj(file);
  proj.csc = fake ? null : findCsc(proj.hints);
  if (!fake && !proj.csc) fail(`${proj.name}.csproj 의 HintPath 에서 Unity 설치 폴더(Editor/Data/Managed)를 찾지 못했거나 Editor/Data/DotNetSdkRoslyn/csc.dll 이 없습니다`);
  return proj;
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unity-compile-'));
const built = new Map(); // dll 파일명(소문자) → 이번에 만든 dll 경로
const failed = new Set(); // 이번에 컴파일 실패한 dll 파일명(소문자)
const summary = [];
let anyFailure = false;
console.log(`프로젝트: ${toSlash(project)}`);

for (const proj of projects) {
  const ownDll = `${proj.assemblyName}.dll`.toLowerCase();

  // 소스
  const sources = [];
  const seenSrc = new Set();
  const missing = [];
  let excluded = 0;
  const pushSource = (src) => {
    if (seenSrc.has(key(src))) return false;
    if (isExcluded(src)) { excluded += 1; return false; }
    if (!fs.existsSync(path.join(project, src))) { missing.push(toSlash(src)); return false; }
    seenSrc.add(key(src));
    sources.push(src);
    return true;
  };
  proj.sources.forEach(pushSource);
  const added = addedSources(proj).filter(pushSource);

  // 참조: 파일명 기준 중복 제거, 자기 자신 제외, 앞에서 이번에 만든 dll 이면 그것으로 교체
  const refs = [];
  const seenRef = new Set([ownDll]);
  const notes = [];
  const pushRef = (ref) => {
    const base = path.basename(toSlash(ref)).toLowerCase();
    if (seenRef.has(base)) return;
    seenRef.add(base);
    if (built.has(base)) { refs.push(built.get(base)); notes.push(`${path.basename(ref)} 은 이번에 만든 dll 참조`); return; }
    if (failed.has(base)) notes.push(`${path.basename(ref)} 은 이번 컴파일 실패로 Library 의 옛 dll 참조`);
    refs.push(ref);
  };
  proj.hints.forEach(pushRef);
  proj.projectRefs.forEach((name) => pushRef(`Library/ScriptAssemblies/${name}.dll`));

  const outDll = path.join(tmp, `${proj.assemblyName}.dll`);
  const rsp = [
    '-nologo', '-noconfig', '-nostdlib+', '-target:library', '-utf8output', '-preferreduilang:en-US',
    `-langversion:${proj.langVersion || '9.0'}`,
    proj.unsafe ? '-unsafe+' : '',
    proj.defines ? `-define:${proj.defines}` : '',
    proj.noWarn ? `-nowarn:${proj.noWarn.replace(/;/g, ',')}` : '',
    `-out:"${outDll}"`,
    ...refs.map((r) => `-r:"${r}"`),
    ...sources.map((s) => `"${s}"`),
  ].filter(Boolean).join('\n');
  const rspFile = path.join(tmp, `${proj.name}.rsp`);
  fs.writeFileSync(rspFile, `${rsp}\n`);

  const extra = [excluded && `제외 ${excluded}`, added.length && `추가 ${added.length}`, missing.length && `디스크에 없어 건너뜀 ${missing.length}`].filter(Boolean).join(', ');
  console.log(`\n[${proj.name}] 소스 ${sources.length}개${extra ? ` (${extra})` : ''}, 참조 ${refs.length}개`);
  for (const m of missing.slice(0, 5)) console.log(`  건너뜀: ${m}`);
  if (missing.length > 5) console.log(`  … 외 ${missing.length - 5}개`);
  for (const a of added.slice(0, 10)) console.log(`  추가: ${a}`);
  if (added.length > 10) console.log(`  … 외 ${added.length - 10}개`);
  for (const n of notes) console.log(`  ${n}`);

  const started = Date.now();
  fs.rmSync(outDll, { force: true });
  const run = fake
    ? spawnSync(process.execPath, [fake, `@${rspFile}`], { cwd: project, encoding: 'utf8', timeout: COMPILE_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 })
    : spawnSync('dotnet', ['exec', proj.csc, `@${rspFile}`], { cwd: project, encoding: 'utf8', timeout: COMPILE_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 });
  if (run.error) {
    console.error(`csc 실행 실패: ${run.error.message}${run.error.code === 'ENOENT' ? ' (dotnet 이 PATH 에 없음)' : ''}`);
    process.exit(2);
  }
  const output = `${run.stdout || ''}${run.stderr || ''}`;
  const logFile = path.join(tmp, `${proj.name}.log`);
  fs.writeFileSync(logFile, output);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);

  const diags = parseDiagnostics(output);
  const errors = diags.filter((d) => d.level === 'error');
  const warnings = diags.filter((d) => d.level === 'warning');
  const ok = run.status === 0 && errors.length === 0 && fs.existsSync(outDll);
  if (ok) built.set(ownDll, outDll);
  else { failed.add(ownDll); anyFailure = true; }

  const errorFiles = new Set(errors.map((d) => d.file)).size;
  console.log(`  csc 종료 코드 ${run.status ?? `없음(${run.signal || '시간 초과'})`}, 에러 ${errors.length}개${errors.length ? ` (파일 ${errorFiles}개)` : ''}, 경고 ${warnings.length}개, ${seconds}초`);
  if (errors.length) {
    console.log('  에러:');
    printByFile(errors, '    ');
  } else if (!ok) {
    console.log('  에러 줄은 없지만 컴파일이 실패했습니다. 로그 끝:');
    for (const l of output.trim().split(/\r?\n/).slice(-20)) console.log(`    ${l}`);
  }
  if (warningRe) {
    const picked = warnings.filter((d) => warningRe.test(d.file));
    console.log(`  경고 (${warningPattern}): ${picked.length}개`);
    if (picked.length) printByFile(picked, '    ', 5);
  }
  console.log(`  로그: ${toSlash(logFile)}`);
  summary.push(`${proj.name} 에러 ${errors.length}${ok ? '' : ' (실패)'}`);
}

for (const rule of excludeRules) if (!rule.hits) console.log(`\n주의: --exclude ${rule.pattern} 에 맞는 소스가 없습니다`);
for (const rule of addRules) if (!rule.hits) console.log(`\n주의: --add ${rule.add} 에서 넣은 .cs 가 없습니다 (다른 csproj 소속이거나 Editor 폴더 여부가 csproj 와 안 맞음)`);
if (!keep) {
  for (const f of fs.readdirSync(tmp)) if (!f.endsWith('.log')) fs.rmSync(path.join(tmp, f), { force: true });
}
console.log(`\n결과: ${anyFailure ? '실패' : '성공'} — ${summary.join(' · ')}`);
process.exit(anyFailure ? 1 : 0);
