import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unityStatus } from './unity-bridge.js';
import { EDITOR_LOG, UNITY_PROJECT_DIR, ensureGitExclude } from './unity-scratch.js';

// 백그라운드 에디터: 사람이 에디터를 켜지 않았을 때 YulGangS 를 화면 없이(-batchmode) 띄움.
// 안에서 McpBridge 를 켜므로 unity_exec·unity_run·unity_screenshot 이 그대로 동작하고, 미리보기 화면을 JPEG 로 받음
// 같은 프로젝트는 Unity 하나만 열 수 있어 Library 를 그대로 공유함(추가 공간 없음). 대신 실행 중에는 사람이 에디터를 열 수 없음
// 상태는 임시 폴더 파일에 둬서 허브 서버·MCP·CLI 어느 프로세스에서 띄우거나 멈춰도 같은 것을 봄
export const BATCH_DIR = path.join(process.env.AGENTHUB_UNITY_TEMP || os.tmpdir(), 'agenthub-unity', 'batch');
const PROCESS_FILE = path.join(BATCH_DIR, 'process.json');
const START_LOCK = path.join(BATCH_DIR, 'start.lock');
const STOP_FILE = path.join(BATCH_DIR, 'stop');
const VIEW_FILE = path.join(BATCH_DIR, 'view');
const FRAME_FILE = path.join(BATCH_DIR, 'frame.jpg');
const HOST_TEMPLATE = fileURLToPath(new URL('./unity-batch/AgentHubBatchHost.cs', import.meta.url));
const HOST_DIR_REL = 'Assets/Editor/AgentHubBatch';
const HOST_FILE = 'AgentHubBatchHost.cs';
const START_LOCK_STALE_MS = 60_000;
const STOP_WAIT_MS = 30_000;
const FRAME_FRESH_MS = 10_000;
export const READY_WAIT_MS = 8 * 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// Unity Hub 에 등록된 설치(editors-v2.json)에서 버전이 같은 항목의 location (형식이 바뀌어도 되게 객체를 훑음)
function hubRegisteredExes(hubDir, version) {
  let data;
  try {
    data = JSON.parse(readText(path.join(hubDir, 'editors-v2.json')));
  } catch {
    return [];
  }
  const found = [];
  const visit = (value) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    if (value.version === version) {
      for (const location of [value.location].flat()) {
        if (typeof location === 'string' && location) found.push(/\.exe$/i.test(location) ? location : path.join(location, 'Editor', 'Unity.exe'));
      }
    }
    Object.values(value).forEach(visit);
  };
  visit(data);
  return found;
}

// 환경변수 AGENTHUB_UNITY_EXE, 없으면 ProjectVersion.txt 의 버전으로 Unity Hub 등록 설치·설치 폴더(보조·기본)에서 찾음
export function findUnityExe(projectDir = UNITY_PROJECT_DIR) {
  const version = /m_EditorVersion:\s*(\S+)/.exec(readText(path.join(projectDir, 'ProjectSettings', 'ProjectVersion.txt')))?.[1] ?? null;
  if (process.env.AGENTHUB_UNITY_EXE) return { exe: process.env.AGENTHUB_UNITY_EXE, version };
  if (!version) return { exe: null, version };
  const hubDir = path.join(process.env.APPDATA ?? '', 'UnityHub');
  const roots = [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Unity', 'Hub', 'Editor')];
  try {
    const secondary = JSON.parse(readText(path.join(hubDir, 'secondaryInstallPath.json')));
    if (typeof secondary === 'string' && secondary) roots.unshift(secondary);
  } catch {
    // 보조 설치 경로 없음
  }
  const candidates = [...hubRegisteredExes(hubDir, version), ...roots.map((root) => path.join(root, version, 'Editor', 'Unity.exe'))];
  return { exe: candidates.find((file) => fs.existsSync(file)) ?? null, version };
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function readProcess() {
  try {
    return JSON.parse(fs.readFileSync(PROCESS_FILE, 'utf8'));
  } catch {
    return null;
  }
}

// 다른 Unity 가 프로젝트를 열고 있으면 Temp/UnityLockfile 을 독점으로 잡고 있음 (확인 못 하면 false, Unity 가 스스로 거부함)
function projectLocked(projectDir) {
  const lockFile = path.join(projectDir, 'Temp', 'UnityLockfile');
  if (!fs.existsSync(lockFile)) return false;
  try {
    fs.closeSync(fs.openSync(lockFile, 'r+'));
    return false;
  } catch (error) {
    return ['EBUSY', 'EPERM', 'EACCES'].includes(error.code);
  }
}

// 바로 끝났을 때 이유: 이번 실행의 Editor.log 끝부분에서 오류로 보이는 줄
function exitReason(startedAt) {
  try {
    const stat = fs.statSync(EDITOR_LOG);
    if (startedAt && stat.mtimeMs < Date.parse(startedAt)) return '로그가 없습니다';
    const size = Math.min(stat.size, 64 * 1024);
    const fd = fs.openSync(EDITOR_LOG, 'r');
    const buffer = Buffer.alloc(size);
    fs.readSync(fd, buffer, 0, size, stat.size - size);
    fs.closeSync(fd);
    const lines = buffer.toString('utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const errors = lines.filter((line) => /another Unity instance|Multiple Unity instances|Aborting batchmode|licen[cs]e|error|exception|failed/i.test(line));
    return (errors.length ? errors.slice(-5) : lines.slice(-5)).join('\n').slice(0, 800);
  } catch {
    return `로그를 읽지 못했습니다 (${EDITOR_LOG})`;
  }
}

// state: stopped | starting(띄웠으나 브리지 전) | running | exited(스스로 끝남, detail 에 로그 요지)
// bridge: 이미 조회한 unityStatus() 결과가 있으면 넘겨 중복 호출을 피함
export async function batchStatus(bridge) {
  const info = readProcess();
  if (!info) return { state: 'stopped' };
  const base = { pid: info.pid, startedAt: info.startedAt, projectDir: info.projectDir, logFile: EDITOR_LOG };
  if (!isAlive(info.pid)) return { ...base, state: 'exited', detail: exitReason(info.startedAt) };
  const current = bridge ?? await unityStatus();
  let frameAt = null;
  try {
    frameAt = fs.statSync(FRAME_FILE).mtimeMs;
  } catch {
    // 아직 캡처 없음
  }
  return { ...base, state: current.state === 'connected' ? 'running' : 'starting', bridge: current.state, frameAt };
}

function installHost(projectDir) {
  const dir = path.join(projectDir, ...HOST_DIR_REL.split('/'));
  const file = path.join(dir, HOST_FILE);
  const source = fs.readFileSync(HOST_TEMPLATE, 'utf8');
  fs.mkdirSync(dir, { recursive: true });
  // 내용이 같으면 다시 쓰지 않음 (쓰면 다음 시작 때 다시 컴파일)
  if (readText(file) !== source) fs.writeFileSync(file, source, 'utf8');
  ensureGitExclude(projectDir, [`/${HOST_DIR_REL}/`, `/${HOST_DIR_REL}.meta`]);
}

// 허브 화면과 AI 가 동시에 시작하지 않도록 잠금 파일 (1분 넘은 것은 버림)
function takeStartLock() {
  fs.mkdirSync(BATCH_DIR, { recursive: true });
  try {
    if (Date.now() - fs.statSync(START_LOCK).mtimeMs > START_LOCK_STALE_MS) fs.rmSync(START_LOCK, { force: true });
  } catch {
    // 잠금 없음
  }
  try {
    fs.closeSync(fs.openSync(START_LOCK, 'wx'));
    return () => fs.rmSync(START_LOCK, { force: true });
  } catch {
    return null;
  }
}

async function waitReady(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await batchStatus();
    if (status.pid !== pid || status.state !== 'starting') return status;
    await sleep(2000);
  }
  return batchStatus();
}

// wait: 브리지가 연결될 때까지 기다릴 ms (0 이면 띄우고 바로 돌아옴). scene: 처음 열 씬 경로 (없으면 열린 씬 또는 빌드 첫 씬)
export async function startBatch({ projectDir = UNITY_PROJECT_DIR, scene, wait = 0 } = {}) {
  const current = readProcess();
  if (current && isAlive(current.pid)) {
    const status = wait ? await waitReady(current.pid, wait) : await batchStatus();
    return { status: 'ok', already: true, ...status };
  }
  if (!fs.existsSync(path.join(projectDir, 'Assets'))) return { status: 'error', reason: `Unity 프로젝트 폴더가 아닙니다: ${projectDir} (환경변수 AGENTHUB_UNITY_PROJECT)` };
  const bridge = await unityStatus();
  if (bridge.state === 'connected') return { status: 'error', reason: 'Unity 에디터가 이미 켜져 있습니다 (브리지 연결됨). 백그라운드 에디터 없이 그 에디터를 그대로 쓰면 됩니다' };
  if (projectLocked(projectDir)) return { status: 'error', reason: '다른 Unity 가 이 프로젝트를 열고 있습니다 (Temp/UnityLockfile 잠김). 에디터를 닫은 뒤 다시 실행하세요' };
  const { exe, version } = findUnityExe(projectDir);
  if (!exe) return { status: 'error', reason: `Unity ${version ?? '(버전 모름)'} 실행 파일을 찾지 못했습니다. 환경변수 AGENTHUB_UNITY_EXE 로 Unity.exe 경로를 지정하세요` };

  const releaseLock = takeStartLock();
  if (!releaseLock) return { status: 'error', reason: '다른 곳에서 백그라운드 에디터를 시작하는 중입니다. 잠시 뒤 상태를 확인하세요' };
  let pid;
  try {
    installHost(projectDir);
    for (const file of [STOP_FILE, VIEW_FILE, FRAME_FILE, path.join(BATCH_DIR, 'ready'), path.join(BATCH_DIR, 'frame-error')]) fs.rmSync(file, { force: true });
    // -quit 없이 띄워 에디터가 계속 살아 있음. -nographics 를 빼야 카메라 렌더(미리보기·스크린샷)가 됨
    // 로그는 기본 Editor.log 로 (즉석 실행이 컴파일 오류 줄을 거기서 읽음)
    const args = ['-batchmode', '-projectPath', projectDir, '-logFile', EDITOR_LOG, '-executeMethod', 'AgentHubBatchHost.Start', '-agenthubBatch', BATCH_DIR];
    if (scene) args.push('-agenthubScene', scene);
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    pid = child.pid;
    fs.writeFileSync(PROCESS_FILE, JSON.stringify({ pid, startedAt: new Date().toISOString(), projectDir, exe }));
  } catch (error) {
    return { status: 'error', reason: `백그라운드 에디터를 띄우지 못했습니다: ${error.message}` };
  } finally {
    releaseLock();
  }
  const status = wait ? await waitReady(pid, wait) : await batchStatus();
  return { status: status.state === 'exited' ? 'error' : 'ok', ...status, ...(status.state === 'exited' && { reason: `Unity 가 바로 종료됐습니다: ${status.detail}` }) };
}

function killTree(pid) {
  return new Promise((resolve) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve()));
}

// 중지 파일로 정상 종료를 요청하고, 30초 안에 안 끝나면(컴파일 중 등) 프로세스 트리를 강제 종료
export async function stopBatch() {
  const info = readProcess();
  let forced = false;
  if (info && isAlive(info.pid)) {
    fs.mkdirSync(BATCH_DIR, { recursive: true });
    fs.writeFileSync(STOP_FILE, '');
    const deadline = Date.now() + STOP_WAIT_MS;
    while (isAlive(info.pid) && Date.now() < deadline) await sleep(500);
    if (isAlive(info.pid)) {
      forced = true;
      await killTree(info.pid);
      const killDeadline = Date.now() + 5000;
      while (isAlive(info.pid) && Date.now() < killDeadline) await sleep(250);
      // 강제 종료도 실패하면 상태 파일을 남겨 다시 중지할 수 있게 함
      if (isAlive(info.pid)) return { status: 'error', state: 'running', pid: info.pid, reason: `Unity(pid ${info.pid})를 종료하지 못했습니다. 작업 관리자에서 종료하세요` };
    }
  }
  for (const file of [PROCESS_FILE, STOP_FILE, FRAME_FILE]) fs.rmSync(file, { force: true });
  return { status: 'ok', state: 'stopped', ...(info && { pid: info.pid }), forced };
}

// 미리보기: 보는 쪽이 있다고 표시하고(도우미는 최근 5초 안에 표시가 있을 때만 캡처) 최근 화면을 돌려줌. 없거나 오래됐으면 null
export function readBatchFrame() {
  try {
    fs.mkdirSync(BATCH_DIR, { recursive: true });
    fs.writeFileSync(VIEW_FILE, String(Date.now()));
    const stat = fs.statSync(FRAME_FILE);
    if (Date.now() - stat.mtimeMs > FRAME_FRESH_MS) return null;
    return fs.readFileSync(FRAME_FILE);
  } catch {
    return null;
  }
}
