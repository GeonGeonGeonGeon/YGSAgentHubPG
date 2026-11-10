import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BridgeError, callUnity } from './unity-bridge.js';

// 즉석 실행: AI 가 보낸 코루틴 본문 C# 을 도우미 코드(템플릿)와 함께 YulGangS 의 임시 파일 하나로 만들고
// 브리지 refresh → 컴파일·리로드 뒤 스크립트가 스스로 시작해 결과를 임시 폴더 파일에 씀 → 허브가 읽고 임시 파일을 지운 뒤 다시 refresh
export const UNITY_PROJECT_DIR = process.env.AGENTHUB_UNITY_PROJECT || 'C:\\Users\\Admin\\Documents\\YulGangS\\YulGangS';
const SCRATCH_DIR_REL = 'Assets/Editor/AgentScratch';
const SCRATCH_FILE = 'AgentScratch.cs';
const TEMPLATE_PATH = fileURLToPath(new URL('./unity-scratch/AgentScratch.template.cs', import.meta.url));
const RESULT_DIR = path.join(process.env.AGENTHUB_UNITY_TEMP || os.tmpdir(), 'agenthub-unity');
const START_TIMEOUT_MS = 240_000;
const CLEANUP_TIMEOUT_MS = 120_000;
const CLEANUP_FAILED_WAIT_MS = 30_000;
export const EDITOR_LOG = process.env.AGENTHUB_UNITY_EDITOR_LOG || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Unity', 'Editor', 'Editor.log');
const POLL_MS = 500;
const LOCK_PORT = Number(process.env.AGENTHUB_UNITY_LOCK_PORT) || 47391;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// MCP 도구 설명 (도우미 목록은 템플릿의 도우미 절과 맞출 것)
export const RUN_TOOL_DESCRIPTION = [
  '켜져 있는 YulGangS Unity 에디터에서 C# 을 즉석 컴파일·실행합니다. code 는 IEnumerator Run() 의 본문이며 끝나면 결과 하나를 돌려줍니다. 임시 스크립트는 실행 뒤 지워집니다.',
  '결과 result: pass · fail · invalid_setup · timeout · script_error · compile_error(errors 의 code:줄 은 당신 코드 줄) · infra_error. steps·values·notes·오류 로그 수 포함. 실행 중 예외 로그가 생기면 fail (AllowExceptions = true 로 끔).',
  '편집 모드에서만 시작하며(실행마다 만들 때·지울 때 두 번 컴파일되어 수십 초) 게임 확인은 코드 안에서 yield return EnterPlay() 로 플레이를 시작합니다(플레이 진입 리로드가 꺼져 있어 이어 실행). 확인할 단계를 한 번의 실행에 순서대로 묶으세요.',
  '대기: yield return 3(프레임) · yield return Until(() => 조건, "설명", timeoutFrames=300) · EnterPlay() · ExitPlay().',
  '게임 입력(Input System 장치에 실제 입력과 같은 경로, 대상이 가려졌거나 비활성이면 누르지 않고 fail): yield return ClickUI("UI 하이어라키 경로, 끝부분만 가능") · ClickWorld(GameObject)(게임과 같은 ObjectPicker 판정으로 대상이 골라지는 지점을 탭) · ClickScreen(x, y)(왼쪽 아래 원점 픽셀)',
  '· PressKey("Alpha1" 또는 "LeftCtrl+S") · PressBinding("BTN_MMO_SKILL1" 또는 "맵/액션", 바뀐 키 반영) · TypeText("글자").',
  '에디터 툴 입력(EditorWindow.SendEvent): yield return OpenWindow("타입", w, h) · ClickElement("타입", "요소이름 .클래스 [n]", offsetX, offsetY) · EditorKey("타입", "^s") · EditorType("타입", "글자", "질의").',
  '판정·보고: Expect(조건, "설명", 실제값) · Setup(조건, "설명") · Report("키", 값) · Note("글") · LogContains("글") · ErrorCount.',
  '찾기: Find("경로")(비활성 포함) · TextOf(오브젝트 또는 요소) · Window("타입") · Element("타입", "질의") · ListTargets("필터") · ListElements("타입", "필터")(values 에 최대 40개).',
  '기본 using: System·Collections·Generic·Linq·UnityEditor·UnityEngine. 하이어라키 덤프·스크린샷 대신 ListTargets 와 Expect·Report 로 필요한 값만 받으세요. 테스트가 실패할 수 있는지 행동을 뺀 대조 실행으로 한 번 확인하세요.',
].join(' ');

// 리로드 중 잠깐 끊기는 연결은 null 로 돌려 다시 시도
async function tryCall(action, params, timeoutMs = 5000) {
  try {
    return await callUnity(action, params, { timeoutMs });
  } catch (error) {
    if (error instanceof BridgeError) return null;
    throw error;
  }
}

// 템플릿을 채운 소스와 AI 코드가 시작하는 줄 (1부터)
export function buildScratchSource({ code, usings = [], runId, timeoutSeconds, resultPath }) {
  const lines = fs.readFileSync(TEMPLATE_PATH, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let codeStartLine = 0;
  const codeLines = code.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (line.trim() === '//__USINGS__') {
      for (const using of usings) out.push(`using ${String(using).replace(/^using\s+|;$/g, '').trim()};`);
    } else if (line.trim() === '//__CODE__') {
      codeStartLine = out.length + 1;
      out.push(...codeLines);
    } else {
      out.push(line.replace('__RUN_ID__', runId).replace('__TIMEOUT__', String(timeoutSeconds)).replace('__RESULT_PATH__', resultPath));
    }
  }
  return { source: out.join('\n'), codeStartLine, codeLineCount: codeLines.length };
}

// 스크래치 파일 줄 → AI 코드 줄. 범위 밖이면 도우미(템플릿) 줄
function mapLine(line, codeStartLine, codeLineCount) {
  const codeLine = line - codeStartLine + 1;
  return codeLine >= 1 && codeLine <= codeLineCount ? `code:${codeLine}` : `helper:${line}`;
}

// 로컬 git 에서만 임시 폴더를 무시 (저장소 .gitignore 는 건드리지 않음). 배치모드 도우미(unity-batch.js)도 씀
export function ensureGitExclude(projectDir, entries = [`/${SCRATCH_DIR_REL}/`]) {
  const exclude = path.join(projectDir, '.git', 'info', 'exclude');
  if (!fs.existsSync(path.dirname(exclude))) return;
  const current = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  const lines = current.split(/\r?\n/);
  const missing = entries.filter((entry) => !lines.includes(entry));
  if (missing.length) fs.appendFileSync(exclude, `${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
}

function readResult(resultPath) {
  try {
    return JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  } catch {
    return null;
  }
}

const logSize = () => {
  try {
    return fs.statSync(EDITOR_LOG).size;
  } catch {
    return 0;
  }
};

// 컴파일 오류는 "Assets\Editor\AgentScratch\AgentScratch.cs(줄,칸): error CS…" 로 남음.
// 콘솔에는 앞선 실행의 오류가 남아 있을 수 있어 Editor.log 에서 이번 실행 뒤에 쓰인 부분만 읽음
async function compileErrors(logStart, codeStartLine, codeLineCount) {
  let lines = [];
  try {
    const fd = fs.openSync(EDITOR_LOG, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      // 에디터를 다시 켜 로그가 새로 시작됐으면 처음부터
      const start = size < logStart ? 0 : logStart;
      const buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, size - start, start);
      lines = buffer.toString('utf8').split(/\r?\n/);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    lines = [];
  }
  // 로그를 못 읽었거나 오류 줄이 없으면 콘솔에서 (앞선 실행의 오류가 섞일 수 있음)
  if (!lines.some((line) => /error CS\d+/.test(line))) {
    lines = ((await tryCall('console_get', {}))?.entries ?? []).map((entry) => entry.message ?? '');
  }
  const ours = new Set();
  const others = new Set();
  for (const line of lines) {
    const match = /AgentScratch\.cs\((\d+),\d+\):\s*(error .*)/.exec(line);
    if (match) ours.add(`${mapLine(Number(match[1]), codeStartLine, codeLineCount)} ${match[2]}`);
    else if (/error CS\d+/.test(line)) others.add(line.trim());
  }
  const errors = [...(ours.size ? ours : others)].slice(0, 10);
  return errors.length ? errors : [`오류 내용을 찾지 못했습니다 (Editor.log: ${EDITOR_LOG}, 콘솔 조회도 비어 있음). Unity 콘솔에서 직접 확인하세요`];
}

// logStart: 임시 스크립트를 쓰기 전 Editor.log 크기 (자동 새로 고침이 먼저 컴파일해도 그 오류를 놓치지 않게)
async function execute({ resultPath, codeStartLine, codeLineCount, timeout, logStart }) {
  await callUnity('refresh', {});

  // 컴파일·리로드 뒤 스크립트가 시작 표시를 쓸 때까지
  const startDeadline = Date.now() + START_TIMEOUT_MS;
  while (!fs.existsSync(resultPath)) {
    if (Date.now() > startDeadline) return { status: 'error', result: 'infra_error', reason: `${START_TIMEOUT_MS / 1000}초 안에 컴파일·시작되지 않았습니다` };
    await sleep(POLL_MS);
    const unity = (await tryCall('status', {}))?.unity;
    if (unity && !unity.isCompiling && !unity.isUpdating && unity.compileFailed) {
      return { status: 'ok', result: 'compile_error', errors: await compileErrors(logStart, codeStartLine, codeLineCount) };
    }
  }

  const deadline = Date.now() + (timeout + 30) * 1000;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const result = readResult(resultPath);
    if (result?.state !== 'done') continue;
    const mapText = (text) => String(text).replace(/@scratch:(\d+)/g, (_, line) => `@${mapLine(Number(line), codeStartLine, codeLineCount)}`);
    return { status: 'ok', ...result, ...(result.reason && { reason: mapText(result.reason) }) };
  }
  return { status: 'ok', result: 'timeout', reason: '결과 대기 시간 초과 (허브)' };
}

// 임시 스크립트·.meta·폴더를 지우고 다시 컴파일. 끝나지 않았으면 이유 문구
async function removeScratch(projectDir) {
  const scratchDir = path.join(projectDir, ...SCRATCH_DIR_REL.split('/'));
  if (!fs.existsSync(scratchDir) && !fs.existsSync(`${scratchDir}.meta`)) return null;
  try {
    fs.rmSync(scratchDir, { recursive: true, force: true });
    fs.rmSync(`${scratchDir}.meta`, { force: true });
  } catch (error) {
    return `임시 스크립트를 지우지 못했습니다: ${error.message} (${scratchDir})`;
  }
  if (!(await tryCall('refresh', {}))) return '브리지에 연결하지 못해 삭제가 에디터에 반영되지 않았습니다 (에디터를 누르면 반영)';
  // refresh 는 다음 에디터 틱에 예약되므로 컴파일이 시작될 틈을 둠
  await sleep(1500);
  // 임시 스크립트 컴파일 오류로 남은 compileFailed 는 삭제 반영 컴파일이 끝나야 풀리므로, 멈춰 있어도 잠시 더 기다림
  const deadline = Date.now() + CLEANUP_TIMEOUT_MS;
  const failedDeadline = Date.now() + CLEANUP_FAILED_WAIT_MS;
  while (Date.now() < deadline) {
    const unity = (await tryCall('status', {}))?.unity;
    if (unity && !unity.isCompiling && !unity.isUpdating) {
      if (unity.isPlaying) return '플레이 중이라 삭제 반영 컴파일은 플레이 정지 뒤 진행됩니다';
      if (!unity.compileFailed) return null;
      if (Date.now() > failedDeadline) return '삭제 뒤에도 컴파일 오류가 남아 있습니다 (console_get 으로 확인)';
    }
    await sleep(POLL_MS);
  }
  return '삭제 뒤 컴파일이 끝나지 않았습니다';
}

// 임시 스크립트 경로가 하나라 MCP·CLI 등 여러 프로세스가 동시에 실행하지 않도록 로컬 포트를 잠금으로 씀.
// 같은 포트는 OS 가 한 프로세스에만 열어 주고, 프로세스가 죽으면 저절로 풀려 오래된 잠금 회수가 필요 없음
function acquireLock() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error) => (error.code === 'EADDRINUSE' ? resolve(null) : reject(error)));
    server.listen({ host: '127.0.0.1', port: LOCK_PORT, exclusive: true }, () => {
      server.unref();
      resolve(() => server.close());
    });
  });
}

// code: Run() 코루틴 본문. usings: 추가 using 이름 목록
export async function runScratch({ code, usings = [], timeoutSeconds = 120, projectDir = UNITY_PROJECT_DIR }) {
  if (typeof code !== 'string' || !code.trim()) return { status: 'error', reason: 'code 가 비어 있습니다' };
  if (!fs.existsSync(path.join(projectDir, 'Assets'))) return { status: 'error', reason: `Unity 프로젝트 폴더가 아닙니다: ${projectDir} (환경변수 AGENTHUB_UNITY_PROJECT)` };
  const timeout = Math.max(5, Math.min(Math.round(Number(timeoutSeconds)) || 120, 600));

  const unity = (await callUnity('status', {})).unity ?? {};
  if (unity.compileFailed === undefined) return { status: 'error', reason: 'Unity 브리지가 refresh 를 지원하지 않는 예전 버전입니다 (McpBridge 갱신 필요)' };
  // 플레이 중 컴파일은 도메인 리로드로 플레이 상태를 깨므로 편집 모드에서만 시작
  if (unity.isPlaying) return { status: 'error', reason: '플레이 중에는 실행할 수 없습니다. 플레이를 멈춘 뒤 실행하고, 게임 확인은 코드 안에서 yield return EnterPlay() 로 시작하세요' };
  if (unity.isCompiling || unity.isUpdating) return { status: 'error', reason: '에디터가 컴파일·임포트 중입니다. 잠시 뒤 다시 실행하세요' };
  if (unity.compileFailed) return { status: 'error', reason: '프로젝트에 이미 컴파일 오류가 있어 실행할 수 없습니다 (console_get 으로 확인)' };

  fs.mkdirSync(RESULT_DIR, { recursive: true });
  const releaseLock = await acquireLock();
  if (!releaseLock) return { status: 'error', reason: `다른 즉석 실행이 진행 중입니다 (잠금 포트 ${LOCK_PORT} 사용 중). 끝난 뒤 다시 실행하세요` };

  const runId = crypto.randomBytes(6).toString('hex');
  const resultPath = path.join(RESULT_DIR, `${runId}.json`);
  let result;
  let cleanup = null;
  try {
    const { source, codeStartLine, codeLineCount } = buildScratchSource({ code, usings, runId, timeoutSeconds: timeout, resultPath });
    const scratchDir = path.join(projectDir, ...SCRATCH_DIR_REL.split('/'));
    fs.mkdirSync(scratchDir, { recursive: true });
    ensureGitExclude(projectDir);
    const logStart = logSize();
    fs.writeFileSync(path.join(scratchDir, SCRATCH_FILE), source, 'utf8');
    result = await execute({ resultPath, codeStartLine, codeLineCount, timeout, logStart });
  } catch (error) {
    result = { status: 'error', result: 'infra_error', reason: error.message };
  } finally {
    try {
      cleanup = await removeScratch(projectDir);
      fs.rmSync(resultPath, { force: true });
      fs.rmSync(`${resultPath}.tmp`, { force: true });
    } catch (error) {
      cleanup = [cleanup, `정리 중 오류: ${error.message}`].filter(Boolean).join(' / ');
    } finally {
      releaseLock();
    }
  }
  return cleanup ? { ...result, cleanup } : result;
}
