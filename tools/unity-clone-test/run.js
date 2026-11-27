// YulGangS ParrelSync 클론 에디터로 컴파일·EditMode·PlayMode(인게임) 테스트를 돌리는 실행기
// 허브 프로젝트 설정의 테스트 명령으로 써서, 작업 턴이 끝나면 허브 자동 확인이 이걸 돌리고 실패하면 Claude 가 고친다
// 사용: node tools/unity-clone-test/run.js [--project <경로>] [--clone <경로>] [--edit <필터> | --no-edit]
//         [--play <필터> | --no-play] [--no-launch] [--timeout-min 9] [--save-baseline]
// 1) unity/AgentHubCloneTest(브리지·인게임 테스트)를 원본 Assets/AgentHubCloneTest 로 복사하고 .git/info/exclude 에 등록
//    → YulGangS git 에는 변경이 생기지 않음. 클론은 Assets 를 원본과 공유해 그대로 보임
// 2) 클론 에디터가 꺼져 있으면 켜고 브리지가 status.json 을 쓸 때까지 기다림
// 3) refresh(컴파일) → EditMode → PlayMode 순서로 요청. 필터는 그룹 이름 정규식(네임스페이스·클래스) 또는 테스트 전체 이름
// 종료 코드: 0 통과, 1 컴파일 오류·테스트 실패, 77 실행 못 함(클론·Unity 없음, 브리지 응답 없음, 시간 초과, 맞는 테스트 없음)
//   허브 자동 확인(server/auto-checks.js)은 77 을 실패가 아닌 '건너뜀'으로 처리
// 기준선: --save-baseline 으로 지금 실패하는 테스트를 <클론>/CloneTest/baseline.json 에 적어 두면
//   그 테스트의 실패는 '기존 실패'로만 보여 주고 종료 코드에 넣지 않음 (작업과 무관한 기존 실패를 Claude 가 고치러 가지 않게)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const EXIT_PASS = 0;
export const EXIT_FAIL = 1;
export const EXIT_SKIP = 77;

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BRIDGE_SRC = path.join(HERE, 'unity', 'AgentHubCloneTest');
export const BRIDGE_DIR = 'AgentHubCloneTest';
const STATUS_FRESH_SEC = 30;
// 컴파일·도메인 리로드·맵 로드 동안은 에디터가 status.json 을 못 써서 길게 봐 줌
const STATUS_LOST_SEC = 240;
const MAX_FAILURE_LINES = 12;

class Skip extends Error {}

function parseArgs(argv) {
  const opts = { project: '', clone: '', edit: '', play: '', noEdit: false, noPlay: false, launch: true, timeoutMin: 9, saveBaseline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Skip(`${arg} 뒤에 값이 없음`);
      return argv[++i];
    };
    if (arg === '--project') opts.project = value();
    else if (arg === '--clone') opts.clone = value();
    else if (arg === '--edit') opts.edit = value();
    else if (arg === '--play') opts.play = value();
    else if (arg === '--no-edit') opts.noEdit = true;
    else if (arg === '--no-play') opts.noPlay = true;
    else if (arg === '--no-launch') opts.launch = false;
    else if (arg === '--save-baseline') opts.saveBaseline = true;
    else if (arg === '--timeout-min') opts.timeoutMin = Number(value());
    else throw new Skip(`알 수 없는 인자 ${arg}`);
  }
  if (!(opts.timeoutMin > 0)) throw new Skip('--timeout-min 은 양수');
  return opts;
}

const isUnityProject = (dir) => fs.existsSync(path.join(dir, 'Assets')) && fs.existsSync(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'));

// 허브 작업 폴더는 YulGangS(상위) 라 그 아래 YulGangS 도 찾음. 클론 자체는 원본이 아니므로 제외
export function resolveProject(start) {
  const abs = path.resolve(start);
  const found = [abs, path.join(abs, 'YulGangS')].find((dir) => isUnityProject(dir) && !fs.existsSync(path.join(dir, '.clone')));
  if (!found) throw new Skip(`원본 Unity 프로젝트(Assets·ProjectSettings, .clone 없음)를 찾지 못함: ${abs}`);
  return found;
}

export function readStatus(clone) {
  try {
    return JSON.parse(fs.readFileSync(path.join(clone, 'CloneTest', 'status.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

const statusAgeSec = (status) => (status ? (Date.now() - Number(status.updatedAtUnixMs)) / 1000 : Infinity);

export function findClone(project, explicit) {
  if (explicit) {
    const dir = path.resolve(explicit);
    if (!fs.existsSync(path.join(dir, '.clone'))) throw new Skip(`ParrelSync 클론이 아님(.clone 없음): ${dir}`);
    return dir;
  }
  const parent = path.dirname(project);
  const prefix = `${path.basename(project)}_clone_`;
  const clones = fs.readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix) && fs.existsSync(path.join(parent, entry.name, '.clone')))
    .map((entry) => ({ dir: path.join(parent, entry.name), index: Number(entry.name.slice(prefix.length)) || 0 }));
  if (!clones.length) throw new Skip(`${project} 옆에 ParrelSync 클론이 없음. 원본 에디터의 ParrelSync > Clones Manager 에서 만들어 주세요`);
  // 브리지가 돌고 있는 클론을 먼저, 없으면 번호가 낮은 클론
  clones.sort((a, b) => statusAgeSec(readStatus(a.dir)) - statusAgeSec(readStatus(b.dir)) || a.index - b.index);
  return clones[0].dir;
}

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
  });
}

// 바뀐 파일만 복사하고 원본에서 사라진 파일은 .meta 와 함께 지움. .meta 는 Unity 가 대상 폴더에 만든 것을 그대로 둠
export function syncBridge(project, src = BRIDGE_SRC) {
  const dest = path.join(project, 'Assets', BRIDGE_DIR);
  const wanted = new Set(listFiles(src));
  let changed = 0;
  for (const rel of wanted) {
    const from = path.join(src, rel);
    const to = path.join(dest, rel);
    const data = fs.readFileSync(from);
    if (fs.existsSync(to) && fs.readFileSync(to).equals(data)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
    changed += 1;
  }
  for (const rel of listFiles(dest)) {
    if (rel.endsWith('.meta') || wanted.has(rel)) continue;
    fs.rmSync(path.join(dest, rel), { force: true });
    fs.rmSync(path.join(dest, `${rel}.meta`), { force: true });
    changed += 1;
  }
  excludeFromGit(project);
  return changed;
}

// .git/info/exclude 는 이 PC 에만 있는 무시 목록이라 저장소(.gitignore)를 바꾸지 않음
export function excludeFromGit(project) {
  const gitDir = path.join(project, '.git');
  if (!fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) return false;
  const file = path.join(gitDir, 'info', 'exclude');
  const lines = [`/Assets/${BRIDGE_DIR}/`, `/Assets/${BRIDGE_DIR}.meta`];
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const missing = lines.filter((line) => !text.split(/\r?\n/).includes(line));
  if (!missing.length) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  return true;
}

// Unity 가 켠 프로젝트는 Temp/UnityLockfile 을 잠가 둠
export function isEditorOpen(clone) {
  const lock = path.join(clone, 'Temp', 'UnityLockfile');
  if (!fs.existsSync(lock)) return false;
  try {
    fs.closeSync(fs.openSync(lock, 'r+'));
    return false;
  } catch (error) {
    return error.code === 'EBUSY' || error.code === 'EPERM';
  }
}

export function unityEditorPath(project) {
  const versionText = fs.readFileSync(path.join(project, 'ProjectSettings', 'ProjectVersion.txt'), 'utf8');
  const version = /^m_EditorVersion: (.+)$/m.exec(versionText)?.[1]?.trim();
  if (!version) throw new Skip('ProjectVersion.txt 에서 에디터 버전을 읽지 못함');
  const candidates = [];
  try {
    // Unity Hub 가 기록한 설치 경로 (기본 폴더 밖에 설치한 경우)
    const hub = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA ?? '', 'UnityHub', 'editors-v2.json'), 'utf8'));
    const entry = (hub.data ?? []).find((item) => item.version === version);
    candidates.push(...(entry?.location ?? []));
  } catch { /* Hub 기록이 없으면 기본 폴더만 */ }
  candidates.push(`C:/Program Files/Unity/Hub/Editor/${version}/Editor/Unity.exe`, `C:/Unity/Hub/Editor/${version}/Editor/Unity.exe`);
  const found = candidates.find((file) => fs.existsSync(file));
  if (!found) throw new Skip(`Unity ${version} 을 찾지 못함: ${candidates.join(', ')}`);
  return found;
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function waitForBridge(clone, deadline, hint) {
  let hinted = false;
  while (statusAgeSec(readStatus(clone)) > STATUS_FRESH_SEC) {
    if (Date.now() > deadline) throw new Skip(`클론 브리지가 응답하지 않음 (${clone}/CloneTest/status.json). ${hint}`);
    if (!hinted) {
      console.log(`클론 브리지 응답 대기: ${hint}`);
      hinted = true;
    }
    await sleep(1000);
  }
}

async function ensureClone(clone, project, opts, deadline) {
  if (statusAgeSec(readStatus(clone)) <= STATUS_FRESH_SEC) return;
  if (isEditorOpen(clone)) {
    await waitForBridge(clone, Math.min(deadline, Date.now() + 3 * 60_000),
      '클론 에디터는 켜져 있지만 브리지가 아직 없음. 클론 창을 한 번 눌러 컴파일되게 해 주세요');
    return;
  }
  if (!opts.launch) throw new Skip(`클론 에디터가 꺼져 있음 (--no-launch): ${clone}`);
  const unity = unityEditorPath(project);
  console.log(`클론 에디터 켜는 중: ${clone}`);
  spawn(unity, ['-projectPath', clone], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  await waitForBridge(clone, deadline, '클론 에디터 시작·컴파일 중');
}

let lastStatus = null;
function liveStatus(clone) {
  // 브리지가 status.json 을 교체하는 순간에는 읽기가 실패하므로 마지막으로 읽은 값을 씀
  lastStatus = readStatus(clone) ?? lastStatus;
  return lastStatus;
}

export async function request(clone, body, deadline) {
  const base = path.join(clone, 'CloneTest');
  const requests = path.join(base, 'requests');
  const results = path.join(base, 'results');
  fs.mkdirSync(requests, { recursive: true });
  const id = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${Math.random().toString(16).slice(2, 8)}`;
  const timeoutSec = Math.max(30, Math.floor((deadline - Date.now()) / 1000));
  const tmp = path.join(requests, `${id}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ id, timeoutSec, ...body }));
  fs.renameSync(tmp, path.join(requests, `${id}.json`));
  const resultFile = path.join(results, `${id}.json`);
  // 브리지가 시간 초과를 먼저 기록하도록 조금 더 기다림
  while (!fs.existsSync(resultFile)) {
    if (Date.now() > deadline + 30_000) throw new Skip(`결과가 오지 않음 (요청 ${id}, 클론에서 아직 실행 중일 수 있음)`);
    if (statusAgeSec(liveStatus(clone)) > STATUS_LOST_SEC) throw new Skip(`클론 에디터가 ${STATUS_LOST_SEC}초 넘게 응답하지 않음 (멈춤·모달 창 확인)`);
    await sleep(500);
  }
  for (let i = 0; ; i += 1) {
    try {
      return JSON.parse(fs.readFileSync(resultFile, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      if (i >= 10) throw new Skip(`결과를 읽지 못함 ${resultFile}: ${error.message}`);
      await sleep(200);
    }
  }
}

const sec = (value) => `${Number(value ?? 0).toFixed(1)}s`;

const baselineFile = (clone) => path.join(clone, 'CloneTest', 'baseline.json');

export function readBaseline(clone) {
  try {
    return JSON.parse(fs.readFileSync(baselineFile(clone), 'utf8'));
  } catch {
    return {};
  }
}

function printResult(label, result, known = new Set()) {
  const counts = result.type === 'test' ? ` ${result.passed}/${result.total} 통과${result.failed ? `, 실패 ${result.failed}` : ''}${result.skipped ? `, 건너뜀 ${result.skipped}` : ''}` : '';
  console.log(`[${label}] ${result.status}${counts} (${sec(result.durationSec)})${result.message ? ` - ${result.message}` : ''}`);
  for (const error of result.compileErrors ?? []) console.log(`  ERROR ${error}`);
  for (const failure of result.failures ?? []) {
    if (known.has(failure.name)) {
      console.log(`  기존 실패(기준선) ${failure.name}`);
      continue;
    }
    console.log(`  FAIL ${failure.name}`);
    const detail = `${failure.message ?? ''}\n${failure.stackTrace ?? ''}`.trim().split(/\r?\n/).slice(0, MAX_FAILURE_LINES);
    for (const line of detail) console.log(`    ${line}`);
  }
  if (result.xmlPath) console.log(`  NUnit XML: ${result.xmlPath}`);
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  // 앞 단계에서 난 테스트 실패는 뒤 단계가 실행 못 함(77)으로 끝나도 실패(1)로 남김
  let code = EXIT_PASS;
  try {
    const opts = parseArgs(argv);
    const deadline = Date.now() + opts.timeoutMin * 60_000;
    const project = resolveProject(opts.project || cwd);
    const clone = findClone(project, opts.clone);
    const changed = syncBridge(project);
    console.log(`원본 ${project} · 클론 ${clone}${changed ? ` · 브리지 파일 ${changed}개 갱신` : ''}`);
    await ensureClone(clone, project, opts, deadline);

    const refresh = await request(clone, { type: 'refresh' }, deadline);
    printResult('컴파일', refresh);
    if (refresh.status === 'compileError') return EXIT_FAIL;
    if (refresh.status !== 'refreshed') return EXIT_SKIP;

    const stages = [
      !opts.noEdit && { label: 'EditMode', platform: 'EditMode', filter: opts.edit },
      !opts.noPlay && { label: 'PlayMode', platform: 'PlayMode', filter: opts.play },
    ].filter(Boolean);
    const baseline = readBaseline(clone);
    for (const stage of stages) {
      const result = await request(clone, { type: 'test', platform: stage.platform, filter: stage.filter }, deadline);
      const failed = (result.failures ?? []).map((failure) => failure.name);
      // 기준선 항목: { filter, failures } (예전 형식은 이름 배열)
      const saved = baseline[stage.platform];
      const savedFailures = Array.isArray(saved) ? saved : saved?.failures ?? [];
      const known = new Set(opts.saveBaseline ? failed : savedFailures);
      printResult(stage.label, result, known);
      const newFailures = failed.filter((name) => !known.has(name));
      if (opts.saveBaseline && result.status !== 'compileError') baseline[stage.platform] = { filter: stage.filter, failures: failed };
      // 담당 레시피처럼 필터가 다르면 기준선 테스트가 이번 실행에 없었을 수 있어 '통과로 바뀜' 은 같은 필터일 때만 알림
      else if (known.size && result.total > 0 && saved?.filter === stage.filter) {
        const fixed = [...known].filter((name) => !failed.includes(name));
        if (fixed.length) console.log(`  기준선 실패 중 ${fixed.length}개가 이번엔 통과 (--save-baseline 으로 갱신)`);
      }
      if (result.status === 'compileError' || (result.status === 'failed' && (newFailures.length || !failed.length))) code = EXIT_FAIL;
      else if (result.status !== 'passed' && result.status !== 'failed' && code === EXIT_PASS) code = EXIT_SKIP;
    }
    if (opts.saveBaseline) {
      fs.writeFileSync(baselineFile(clone), JSON.stringify(baseline, null, 2));
      console.log(`기준선 저장: ${baselineFile(clone)}`);
    }
    console.log(code === EXIT_PASS ? '결과: 통과' : code === EXIT_FAIL ? '결과: 실패' : '결과: 일부 실행 못 함');
    return code;
  } catch (error) {
    if (!(error instanceof Skip)) throw error;
    if (code === EXIT_FAIL) {
      console.log(`실행 못 함: ${error.message}`);
      console.log('결과: 실패 (앞 단계 테스트 실패)');
      return EXIT_FAIL;
    }
    console.log(`실행 못 함: ${error.message}`);
    return EXIT_SKIP;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (error) => {
    console.error(error.stack ?? error);
    process.exit(EXIT_SKIP);
  });
}
