// ez-open-probe: YulGangS Ez 네트워크(HybridSingleClient)로 서버에 접속해 키 교환(Open) 응답 시간을 회차별로 측정
// 사용: node tools/ez-open-probe/run.js <ip> <port> [--count 5] [--timeout 5000] [--gap 300] [--project <YulGangS 폴더>]
//       node tools/ez-open-probe/run.js --serve <port> [--seconds 30]   (127.0.0.1 시험용 Ez 서버, test.js 용)
// YulGangS Share/Ez 소스를 %TEMP%/ez-open-probe/<해시> 에서 dotnet 으로 빌드하고 소스가 바뀔 때만 다시 빌드
// 종료: 0 전부 open · 1 일부/전부 open 아님(timeout·openfail·close) · 2 입력 오류 · 3 빌드·실행 오류
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT = 'C:/Users/Admin/Documents/YulGangS';
const EZ_REL = 'Assets/Scripts/Share/Ez';
const SODIUM_REL = 'Assets/Plugins/libsodium/Plugins/x64/Release/v143/dynamic/libsodium.dll';

function fail(code, msg) {
  console.error(msg);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { count: 5, timeout: 5000, gap: 300, seconds: 30, project: DEFAULT_PROJECT, pos: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { opts.pos.push(a); continue; }
    const key = a.slice(2);
    if (!['count', 'timeout', 'gap', 'seconds', 'project', 'serve'].includes(key)) fail(2, `알 수 없는 옵션: ${a}`);
    const v = argv[++i];
    if (v === undefined) fail(2, `${a} 값이 없습니다`);
    opts[key] = key === 'project' ? v : intArg(a, v);
  }
  return opts;
}

function intArg(name, v) {
  if (!/^\d+$/.test(v)) fail(2, `${name} 는 0 이상 정수여야 합니다: ${v}`);
  return Number(v);
}

function checkPort(p) {
  if (!(p >= 1 && p <= 65535)) fail(2, `포트는 1~65535 여야 합니다: ${p}`);
}

// YulGangS 저장소 루트·Unity 프로젝트·Assets 폴더 중 무엇을 줘도 Assets 폴더를 찾음
function findAssets(project) {
  const p = path.resolve(project);
  for (const c of [path.join(p, 'YulGangS', 'Assets'), path.join(p, 'Assets'), p]) {
    if (fs.existsSync(path.join(c, 'Scripts', 'Share', 'Ez'))) return c;
  }
  return fail(2, `Ez 소스(${EZ_REL})를 찾지 못했습니다: ${p}\n--project 에 YulGangS 폴더를 주세요`);
}

function findSodium(assets) {
  const fixed = path.join(assets, SODIUM_REL.replace(/^Assets\//, ''));
  if (fs.existsSync(fixed)) return fixed;
  const found = listFiles(path.join(assets, 'Plugins')).find((f) => /libsodium\.dll$/i.test(f) && /[\\/]x64[\\/]/i.test(f));
  return found || fail(3, `libsodium.dll(x64)을 찾지 못했습니다: ${fixed}`);
}

function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.join(d.parentPath ?? d.path, d.name));
}

// 빌드해 둔 dll 경로를 돌려줌. Ez 소스·Program.cs·libsodium 이 바뀌었을 때만 dotnet build
function ensureBuilt(project) {
  const assets = findAssets(project);
  const ezDir = path.join(assets, 'Scripts', 'Share', 'Ez');
  const sodium = findSodium(assets);
  const allEz = listFiles(ezDir).filter((f) => f.endsWith('.cs')).sort();
  const unityOnly = allEz.filter((f) => usesUnity(read(f)));
  const ezFiles = allEz.filter((f) => !unityOnly.includes(f));
  const needStub = ezFiles.some((f) => /NetLogHook\.OnSend/.test(read(f))) && !ezFiles.some((f) => /class\s+NetLogHook\b/.test(read(f)));
  const own = ['Program.cs', ...(needStub ? ['NetLogHookStub.cs'] : [])];

  const hash = crypto.createHash('sha1');
  for (const f of [...ezFiles, sodium]) { const st = fs.statSync(f); hash.update(`${f}|${st.size}|${st.mtimeMs}\n`); }
  for (const f of own) hash.update(read(path.join(DIR, f)));
  const stamp = hash.digest('hex');

  const buildDir = path.join(os.tmpdir(), 'ez-open-probe', crypto.createHash('sha1').update(ezDir.toLowerCase()).digest('hex').slice(0, 10));
  const dll = path.join(buildDir, 'bin', 'Release', 'net9.0', 'EzOpenProbe.dll');
  const stampFile = path.join(buildDir, 'stamp.txt');
  if (fs.existsSync(dll) && fs.existsSync(stampFile) && read(stampFile) === stamp) return dll;

  fs.mkdirSync(buildDir, { recursive: true });
  for (const f of fs.readdirSync(buildDir)) if (f.endsWith('.cs')) fs.rmSync(path.join(buildDir, f));
  for (const f of own) fs.copyFileSync(path.join(DIR, f), path.join(buildDir, f));
  const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  fs.writeFileSync(path.join(buildDir, 'EzOpenProbe.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net9.0</TargetFramework>
    <AllowUnsafeBlocks>true</AllowUnsafeBlocks>
    <Nullable>disable</Nullable>
    <ImplicitUsings>disable</ImplicitUsings>
    <DefineConstants>$(DefineConstants);DOTNET_ONLY</DefineConstants>
    <NoWarn>$(NoWarn);CS0168;CS0219;CS0414;CS0649;CS0169;CS8632;CS0162</NoWarn>
    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
  </PropertyGroup>
  <ItemGroup>
${own.map((f) => `    <Compile Include="${f}" />`).join('\n')}
${ezFiles.map((f) => `    <Compile Include="${xml(f)}" />`).join('\n')}
    <None Include="${xml(sodium)}" CopyToOutputDirectory="PreserveNewest" Link="libsodium.dll" />
  </ItemGroup>
</Project>
`);
  console.log(`빌드 중: ${ezDir} (${ezFiles.length}개 소스) → ${buildDir}`);
  if (unityOnly.length) console.log(`Unity 전용이라 뺀 파일: ${unityOnly.map((f) => path.relative(ezDir, f)).join(', ')}`);
  const r = spawnSync('dotnet', ['build', '-c', 'Release', '-nologo', '-v', 'q', '-clp:ErrorsOnly', '-nodeReuse:false'], { cwd: buildDir, encoding: 'utf8', timeout: 300000, windowsHide: true });
  if (r.error) fail(3, `dotnet 실행 실패(.NET 9 SDK 필요): ${r.error.message}`);
  if (r.status !== 0 || !fs.existsSync(dll)) {
    const errs = (r.stdout + r.stderr).split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 20).join('\n');
    fail(3, `빌드 실패 (종료 ${r.status})\n${errs || (r.stdout + r.stderr).slice(-2000)}`);
  }
  fs.writeFileSync(stampFile, stamp);
  return dll;
}

// #if 밖에서 using Unity* 를 쓰는 파일 (dotnet 빌드에는 Unity 어셈블리가 없음)
function usesUnity(src) {
  let depth = 0;
  for (const line of src.split(/\r?\n/)) {
    const t = line.trim();
    if (/^#if\b/.test(t)) depth++;
    else if (/^#endif\b/.test(t)) depth--;
    else if (depth === 0 && /^using\s+Unity/.test(t)) return true;
  }
  return false;
}

function read(f) {
  return fs.readFileSync(f, 'utf8');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.serve !== undefined) {
    checkPort(opts.serve);
    const dll = ensureBuilt(opts.project);
    const r = spawnSync('dotnet', [dll, 'serve', String(opts.serve), String(opts.seconds)], { stdio: 'inherit', windowsHide: true });
    process.exit(r.status === 0 ? 0 : 3);
  }

  const [ip, portText, extra] = opts.pos;
  if (!ip || !portText || extra) fail(2, '사용: node tools/ez-open-probe/run.js <ip> <port> [--count 5] [--timeout 5000] [--gap 300] [--project <YulGangS 폴더>]');
  if (!net.isIP(ip)) fail(2, `IP 주소가 아닙니다: ${ip}`);
  const port = intArg('port', portText);
  checkPort(port);
  if (opts.count < 1 || opts.count > 1000) fail(2, `--count 는 1~1000 이어야 합니다: ${opts.count}`);
  if (opts.timeout < 100) fail(2, `--timeout 은 100ms 이상이어야 합니다: ${opts.timeout}`);

  const dll = ensureBuilt(opts.project);
  console.log(`${ip}:${port} 키 교환 측정 ${opts.count}회 (회차 제한 ${opts.timeout}ms, 간격 ${opts.gap}ms)`);
  const r = spawnSync('dotnet', [dll, 'probe', ip, String(port), String(opts.count), String(opts.timeout), String(opts.gap)],
    { encoding: 'utf8', timeout: opts.count * (opts.timeout + opts.gap + 5000) + 30000, windowsHide: true });
  if (r.error) fail(3, `측정 실행 실패: ${r.error.message}`);

  const rows = [];
  for (const line of (r.stdout || '').split(/\r?\n/)) {
    const m = /^RESULT (\d+) (\S+) (\d+) (.*)$/.exec(line);
    if (m) {
      rows.push({ result: m[2], ms: Number(m[3]) });
      console.log(`${m[1].padStart(3)}: ${m[2].padEnd(9)} ${m[3].padStart(6)}ms  ${m[4]}`);
    } else if (line.trim()) console.log(line);
  }
  if (r.stderr?.trim()) console.error(r.stderr.trim());
  if (r.status !== 0 || rows.length !== opts.count) fail(3, `측정이 중간에 끝났습니다 (종료 ${r.status}, ${rows.length}/${opts.count}회)`);

  const opens = rows.filter((x) => x.result === 'open').map((x) => x.ms);
  const timeouts = rows.filter((x) => x.result === 'timeout').length;
  const fails = rows.length - opens.length - timeouts;
  const stat = opens.length ? ` (평균 ${Math.round(opens.reduce((a, b) => a + b, 0) / opens.length)}ms, 최소 ${Math.min(...opens)}, 최대 ${Math.max(...opens)})` : '';
  console.log(`요약 ${ip}:${port}: open ${opens.length}/${rows.length}${stat} · timeout ${timeouts} · fail ${fails}`);
  process.exit(opens.length === rows.length ? 0 : 1);
}

main();
