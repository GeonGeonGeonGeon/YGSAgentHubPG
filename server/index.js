import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import * as claudeAdapter from './adapters/claude.js';
import * as codexAdapter from './adapters/codex.js';
import { codexModelChoices } from '../shared/codex-models.js';
import { inScope, normalizeScopePaths } from '../shared/scope-paths.js';
import { endsWithQuestion } from '../shared/questions.js';
import { canHold, isHeld } from '../shared/workflow.js';
import { lowConfidenceNote, parseFindings, reviewPassed } from '../shared/review-findings.js';
import * as changes from './changes.js';
import { compactEditSnippets } from './review-diff.js';
import { mapsGuide } from './maps.js';
import { auditShellCommands, isDangerTool } from '../shared/danger-commands.js';
import { reviewEffortFor } from './review-effort.js';
import { checkCitations, citationNote } from './citations.js';
import { docsGapFor, docsGapText, relativeTo, reportLimitOf, reportOverLimit, untestedLogic } from './task-checks.js';
import { detectStall } from './stall.js';
import { diagnoseFailure } from './failure-diagnosis.js';
import { checkClis } from './health.js';
import { checkUpdatesDaily } from './updates.js';
import { OFFICE_EXTENSIONS, extractOfficeFile } from './office-extract.js';
import { hasCodegraphIndex, hubCodeToolOptions, taskCodegraphOptions } from './codegraph.js';
import { createScheduler, runBlocker } from './scheduler.js';
import * as sessions from './sessions.js';
import { applyUserOps, checklistReviewRequest, describeChanges } from './checklist.js';
import { TITLE_MAX_CHARS, classifyCategory, fallbackTitle, needsSummary, summarizeTitle } from './title.js';
import { batchStatus, readBatchFrame, startBatch, stopBatch } from './unity-batch.js';
import { unityStatus } from './unity-bridge.js';
import * as usage from './usage.js';
import { createWorktree, git as runGit, mergeWorktree, removeWorktree } from './worktree.js';
import { cleanOrphans, findOrphans } from './orphans.js';
import { lightModelAgents } from './subagent-models.js';
import { activeChildrenOf, approveAllProposals, approveProposal, beginWorktreeClose, childrenOf, endWorktreeClose, inheritFromParent, isReadOnlyTask, isWorktreeClosing, rejectProposal, scopeOf, storeSubtaskProposals, validateParent, workspaceWorktreeOf } from './subtasks.js';
import { commitFiles, fileHunks, gitStates } from './commit.js';
import { SHELL_CHANGE_TOOL, filterDetected, pathKey, trackTurn } from './shell-changes.js';
import * as yulgang from './yulgang.js';
import { sanitizeNotify, sendNotification } from './notify.js';
import { LIMIT_RETRY_MAX, holdText, limitFailure, usageHold } from './usage-guard.js';
import { runTestCommand, touchesUnityScripts, unityCompileCheck } from './auto-checks.js';
import * as permissions from './permissions.js';
import { SNAPSHOTS_DIR, SNAPSHOT_HOOK, START_POINT, removeSnapshots, restoreTo, snapshotDirOf, snapshotState } from './snapshots.js';
import * as unityTests from './unity-tests.js';
import { UNITY_PROJECT_DIR, runScratch } from './unity-scratch.js';
import { lastRunDates, sanitizeSchedules, startScheduleLoop } from './schedules.js';
import { askClarifyingQuestions } from './clarify.js';
import { previewSplit } from './split-preview.js';
import { createNotesStore } from './notes.js';
import { DIAGNOSIS_PROMPT, buildDiagnostics, diagnosticsMarkdown, installErrorCapture, readLogTail } from './diagnostics.js';
import { buildWorkSignals, suggestionTask } from './work-signals.js';
import { blameFile, editsForFile } from './blame.js';
import { estimateModels } from './estimates.js';
import { DEFAULT_RECIPES, recipeContext, sanitizeRecipes, stepPrompt as recipeStepPrompt, stepTitle as recipeStepTitle } from './recipes.js';
import { AWAY_PROMPT, createAwayMode } from './away-mode.js';
import { createStepRunner } from './step-runner.js';
import { createPairReview } from './pair-review.js';
import { buildCodeMap } from './code-map.js';
import { createImproveLoop } from './improve-loop.js';
import { cleanupRuns } from './detached-run.js';

// 자기 진단용으로 콘솔 오류·경고를 메모리에 남김 (출력은 그대로)
installErrorCapture();

// AI 가 로컬 파일을 수정하므로 외부 노출 금지
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4317;
const WEB_DIST_DIR = fileURLToPath(new URL('../web/dist', import.meta.url));
const DATA_DIR = fileURLToPath(new URL('../data', import.meta.url));
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
// 첨부파일 보관 폴더. Claude 는 --add-dir 로 이 폴더를 읽을 수 있음
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
// 허브 관리 대화의 작업 폴더 (이 프로젝트 루트)
const HUB_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const UPLOAD_MAX_BYTES = 1024 * 1024 * 1024;
const MAX_CONCURRENT_LIMIT = 10;
const MAX_TIME_LIMIT_MINUTES = 24 * 60;
const PROMPT_TITLE_MAX_CHARS = 40;
// 허브 관리 대화에서 한 AI 가 상대 AI 에게 보낸 요청을 왕복 전달하는 최대 횟수 (사용자 메시지 1번당)
const HUB_RELAY_MAX_HOPS = 5;
// 그중 자동 검토 요청의 최대 횟수 (사용자 메시지 1번당): 결과물 감사 1회 + 반영 확인 1회
const HUB_REVIEW_MAX = 2;
// 역할 고정: Claude 가 메인 작업자, Codex 는 결과물 감사자 (사용자 요청 2026-10-21·10-22, 작업·허브 대화 공통, 화면에서 바꿀 수 없음)
const TASK_WORKER = claudeAdapter.id;
const TASK_REVIEWER = codexAdapter.id;
// 작업 하나당 Codex 검증 횟수: 결과물 감사 1회 + (지적이 있으면) 반영 확인 1회. 확인에도 남은 지적은 더 고치지 않고 사용자에게 넘김
const TASK_REVIEW_MAX = 2;
// 답변 끝의 ```peer ... ``` 블록이 상대 AI 에게 보내는 요청
const PEER_REQUEST_BLOCK = /```peer[^\n]*\n([\s\S]*?)```\s*$/;
// 주고받는 요청·답변 길이 상한. 넘으면 앞부분과 결론이 있는 끝부분을 남기고 가운데를 생략
const PEER_MESSAGE_MAX_CHARS = 6000;
const PEER_MESSAGE_HEAD_CHARS = 4000;
const clipPeerMessage = (text) => (text.length <= PEER_MESSAGE_MAX_CHARS ? text : [
  text.slice(0, PEER_MESSAGE_HEAD_CHARS),
  `...(가운데 ${text.length - PEER_MESSAGE_MAX_CHARS}자 생략. 필요하면 짧게 다시 물어보세요)...`,
  text.slice(-(PEER_MESSAGE_MAX_CHARS - PEER_MESSAGE_HEAD_CHARS)),
].join('\n\n'));
// 자동 검토 통과 판정(reviewPassed: 첫 줄이 정확히 "문제 없음")과 지적별 재현 방법(parseFindings)은 shared/review-findings.js
// 응답이 사용자에게 묻고 답을 기다리며 끝났는지(endsWithQuestion, shared/questions.js)
// 이런 응답은 결과물이 아니라 검증하지 않고, 그 응답의 수정은 답을 받은 뒤의 응답과 합쳐 검증 (turnStartIndex)

// 허브 관리 대화는 큰 작업 묶음마다 새로 시작하므로, 대화 사이 맥락은 README(목차)·docs/guide(장별 문서)로 이어감
// 같은 폴더에서 다른 AI 도 허브 대화를 하므로 협업 방법과 동시 수정 주의를 함께 안내
// withPeer=false: 작업 목록의 허브 관리 작업(상대 AI 와 주고받기를 하지 않음)은 협업 안내를 뺌
function hubInstructions(provider, { withPeer = true } = {}) {
  const self = adaptersById[provider];
  const peer = withPeer ? Object.values(adaptersById).find((adapter) => adapter.id !== provider) : null;
  return [
    '이 폴더는 AgentHubPG(Claude Code·Codex CLI 를 로컬 웹에서 실행·관리하는 대시보드) 프로젝트입니다.',
    '이전 대화 기록은 이어지지 않습니다. README.md 는 개요와 안내서 목차이고, 3장부터는 docs/guide/NN-*.md 장별 문서에 있습니다. README.md 를 먼저 읽고, 요청과 관련된 장 문서는 Grep 으로 줄 번호를 찾아 그 범위만 Read(offset·limit)한 뒤 필요한 소스 파일을 직접 확인하세요. 장 문서도 크니 통째로 읽지 마세요.',
    '기능·화면·동작을 바꾸면 해당 장 문서(docs/guide/)의 설명도 같은 작업 안에서 갱신하세요(해당 소제목만 찾아 Edit). README 와 docs/guide 는 다음 대화가 이어받는 유일한 인수인계 문서입니다.',
    '서버(server/)를 고치면 재시작해야 적용되고, 화면(web/src/)은 npm start 가 빌드합니다. 이 대화도 그 서버 위에서 실행 중이라 재시작하면 중단된다는 점을 사용자에게 알려주세요.',
    '',
    '## 토큰 절약',
    '이 대화는 매 호출마다 앞의 맥락 전체를 다시 처리하므로, 읽기·도구 호출·답변 길이를 줄이세요.',
    '- 파일은 검색으로 위치를 먼저 찾고 필요한 범위만 읽으세요. 큰 파일(data/sessions/*.json 등)을 통째로 읽지 마세요.',
    '- 이 대화에서 이미 읽은 파일은 바뀌었을 수 있을 때만 다시 읽으세요.',
    '- 서로 관계없는 읽기·검색은 한 번에 함께 호출하고, 같은 파일의 수정은 모아서 하세요.',
    // 화면이 도구 사이의 짧은 진행 멘트를 작업 과정에 접지만, 긴 중간 설명은 그대로 보여 읽을 양이 늘어남
    '- 도구 호출 사이의 진행 설명은 한 줄로 짧게 쓰거나 생략하세요. 판단 근거와 질문은 최종 답에 씁니다.',
    // 상대 AI 가 검증한 결과는 직접 확인한 내용과 섞지 않고 별도 항목으로 구분
    `- 사용자에게 하는 답변은 정해진 형식으로 짧게 씁니다. 첫 줄은 결론 한 문장, 그 아래 \`바꾼 점\`·\`확인한 내용\`${peer ? `·\`${peer.label} 검증\`` : ''}·\`남은 문제\` 순서로 항목마다 3줄 이내로 쓰고 해당 없는 항목은 뺍니다.${peer ? ` \`확인한 내용\` 에는 당신이 직접 확인한 것만 쓰고, ${peer.label} 가 실행·검토한 결과(실행한 명령과 결과, 지적과 그 반영·반박)는 \`${peer.label} 검증\` 에 따로 씁니다.` : ''} 아이디어·선택지는 추천 1~3개만 쓰세요. 서론·표·긴 요약은 쓰지 말고, 코드도 답변에 다시 옮겨 적지 마세요. 질문과 peer 블록은 이 형식 뒤 맨 끝에 둡니다.`,
    peer && [
      '',
      `## ${peer.label} 와 협업`,
      `당신은 ${self.label} 입니다. 같은 폴더에서 ${peer.label} 도 허브 관리 대화를 하고 있으며, 서로 요청·피드백을 주고받을 수 있습니다.`,
      '- 사용자가 당신에게 요청한 일의 구현(파일 수정)은 당신이 직접 합니다. 상대에게는 검증·피드백만 맡기세요.',
      '- 요구사항이나 기존 동작 중 헷갈리는 부분이 있으면 추측하지 말고 상대에게 질문해 답을 받은 뒤 진행하세요.',
      `${peer.label} 에게 질문·검토·검증(명령 실행 등)을 맡기려면 답변의 맨 마지막에 아래 블록을 쓰세요. 서버가 그대로 전달하고, ${peer.label} 의 답변을 다음 메시지로 돌려줍니다.`,
      '```peer',
      '요청 내용 (상대는 이 대화를 모르므로 배경·대상 파일·원하는 결과를 구체적으로)',
      '```',
      `- 블록은 답변당 하나, 맨 끝에만 씁니다. 꼭 필요할 때만 쓰고, 주고받기는 사용자 메시지 1번당 최대 ${HUB_RELAY_MAX_HOPS}회입니다.`,
      `- peer 요청과 상대에게 보내는 답은 핵심만 3000자 이내로 쓰세요. ${PEER_MESSAGE_MAX_CHARS}자를 넘으면 서버가 가운데를 잘라 전달합니다.`,
      '- 상대의 답을 받은 뒤 더 필요하면 다시 블록을 쓰고, 충분하면 블록 없이 사용자에게 최종 정리를 답하세요.',
      '- 상대에게서 온 요청([… 의 요청])에는 요청받은 일만 하고 결과를 답하세요. 그 답은 자동으로 요청한 쪽에 전달됩니다.',
      provider === TASK_WORKER
        ? `- 파일을 고치고 답변을 마치면 서버가 자동으로 ${peer.label} 에게 결과물 감사를 요청하고, 피드백을 다음 메시지로 돌려줍니다. 타당한 지적은 반영하고 동의하지 않는 지적은 이유를 적으세요. 반영하면 ${peer.label} 가 반영 여부만 한 번 확인하고 끝납니다. 피드백을 받은 뒤의 답변이 사용자에게 보이는 최종 답이므로, 지적 대응만 쓰지 말고 원래 요청에 대한 답을 다시 쓰세요. 결론과 \`바꾼 점\` 은 처음 작업과 지적 반영을 하나의 결과로 자연스럽게 합친 최종 상태로 쓰고(초안과 수정분을 나눠 쓰지 않음), 지적별 반영·반박은 \`${peer.label} 검증\` 에 적으세요. 그러니 답변에는 무엇을 왜 바꿨는지와 직접 확인한 내용을 분명히 적으세요.\n- 작업 중 사용자의 답이 필요해 멈출 때는 질문을 답변 맨 끝에 물음표로 끝나게 쓰세요. 그 응답은 감사하지 않고, 고친 내용은 답을 받은 뒤의 응답과 함께 감사합니다. 반대로 작업을 마친 보고는 물음표로 끝내지 마세요.`
        : `- 사용자가 따로 정하지 않으면 ${peer.label} 가 메인 작업자이고 당신은 그 결과물의 감사자입니다. 당신이 파일을 고쳐도 ${peer.label} 에게 자동 검토를 요청하지 않습니다.`,
      '- 작업 검토 요청([… 의 작업 검토 요청])을 받으면 파일을 직접 고치지 말고, 변경을 확인·검증한 뒤 피드백만 하세요.',
      provider === 'claude'
        ? `- 당신은 이 대화에서 셸 명령을 실행할 수 없습니다(시스템 지도 점검 \`node scripts/map-check.js\` 만 예외). 빌드·테스트 등 명령 실행이 필요하면 ${peer.label} 에게 요청하세요.`
        : `- ${peer.label} 는 이 대화에서 셸 명령을 실행할 수 없으니, 명령 실행이 필요한 요청은 당신이 맡습니다.`,
      `- 두 AI 가 같은 파일을 동시에 고치면 서로의 변경을 덮어쓸 수 있습니다. 상대에게 작업을 맡겼으면 그 파일은 답을 받을 때까지 고치지 말고, 파일을 고치기 전에 내용이 바뀌었을 수 있으니 다시 읽으세요.`,
    ].join('\n'),
  ].filter(Boolean).join('\n');
}

const adaptersById = { [claudeAdapter.id]: claudeAdapter, [codexAdapter.id]: codexAdapter };
// 세션 실행 중 수신한 사용량. 메모리 보관이라 서버 재시작 시 수동 갱신 캐시로 대체
const liveUsageByProvider = {};
// 실행 시간 한도 타이머. 실행이 끝나면 해제
const timeLimitTimers = new Map();
// 빌드 후 서버 재시작 진행 상태. 진행 중이면 대기 작업을 새로 시작하지 않음
let restartJob = null;

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
sessions.loadSessions();
sessions.setDefaultRunOptions({ addDirs: [UPLOADS_DIR] });
// 작업 메모 (server/notes.js): 작업 AI 의 <agenthub-note> 를 묶음·분야 메모로 저장하고, 다음 턴 요청에 못 본 메모를 붙임
const notesStore = createNotesStore();
sessions.setNoteHooks({
  sink: (session, blocks) => {
    const added = notesStore.addNotes(session, blocks);
    // 지금 처리 중인 응답 기록보다 뒤에 남도록 다음 차례에
    if (added.length) setImmediate(() => sessions.getSession(session.id) && sessions.appendEvent(session, { kind: 'stage', text: `작업 메모 ${added.length}개 남김 (같은 묶음·분야 작업에 전달): ${added.map((note) => note.text).join(' / ').slice(0, 300)}` }, handleSessionChange));
  },
  context: (session) => notesStore.contextFor(session),
});
// 분야별 체크리스트 점검 항목 (설정 categories[].checklistHints): 체크리스트 전문 안내에 붙여 분야 템플릿처럼 씀
sessions.setChecklistHintsHook((session) => (session.category
  ? yulgang.sanitizeCategories(readSettings().categories).find((category) => category.id === session.category)?.checklistHints ?? ''
  : ''));
// 셸·에디터로 바꾼 파일 (server/shell-changes.js): 턴 전후 git 상태를 비교해 파일 도구 기록이 없는 변경을 shell_change 기록으로 남김
// 이 턴 동안 어느 작업이든 파일 도구(Edit·Write·Codex file_change)로 고친 파일은 이미 잡혔거나 그 작업 몫이라 뺌
function loggedEditKeys(startedAt) {
  const keys = new Set();
  for (const summary of sessions.listSessions()) {
    if (String(summary.updatedAt ?? '') < startedAt) continue;
    const other = sessions.getSession(summary.id);
    // 성공 판정은 전체 기록으로 (tool_result 를 빼면 실패한 Edit 도 성공으로 보여 그 파일의 셸 변경이 빠짐)
    for (const event of changes.successfulToolEvents(other?.events)) {
      if (String(event.at ?? '') < startedAt || event.text.startsWith(`${SHELL_CHANGE_TOOL} `)) continue;
      for (const edit of changes.editsOfEvent(event)) keys.add(pathKey(edit.path, other.cwd));
    }
  }
  return keys;
}
sessions.setTurnScanHook((session, startedAt) => {
  const tracker = trackTurn(gitDirOf(session));
  // 남길 기록만 돌려줌. 기록 추가는 턴이 아직 현재인지 확인한 sessions.js 가 함
  return {
    finish: () => tracker.finish().then((found) => {
      if (!found.length || !sessions.getSession(session.id)) return null;
      const { files, omitted } = filterDetected(found, loggedEditKeys(startedAt));
      if (!files.length) return null;
      return { kind: 'tool', text: `${SHELL_CHANGE_TOOL} ${JSON.stringify({ files, ...(omitted && { omitted }) })}`, detected: true };
    }),
  };
});

const app = express();

const isDirectory = (directoryPath) => Boolean(directoryPath) && fs.existsSync(directoryPath) && fs.statSync(directoryPath).isDirectory();

// ── 첨부파일 업로드 ─────────────────────────────────────────────
// 전역 json 파서보다 먼저 등록. 본문은 파일 원본 그대로(?name=파일이름), 메모리에 모으지 않고 디스크로 바로 씀
app.post('/api/uploads', (req, res) => {
  const name = String(req.query.name ?? '');
  if (!name) return res.status(400).json({ error: '파일 이름 없음' });
  const tooLargeMessage = `파일이 너무 큼 (최대 ${UPLOAD_MAX_BYTES / 1024 / 1024 / 1024}GB)`;
  if (Number(req.headers['content-length']) > UPLOAD_MAX_BYTES) return res.status(413).json({ error: tooLargeMessage });
  // 경로 조작 방지: 파일 이름에서 폴더 구분자·특수문자 제거
  const safeName = path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120) || 'file';
  const directory = path.join(UPLOADS_DIR, randomUUID());
  fs.mkdirSync(directory, { recursive: true });
  const filePath = path.join(directory, safeName);
  const output = fs.createWriteStream(filePath);
  let size = 0;
  let done = false;
  // 쓰던 파일을 지우고, 남은 본문은 읽어 버리면서 오류 응답을 보낸 뒤 연결을 닫음 (도중에 끊으면 응답이 전달되지 않음)
  const fail = (status, message) => {
    if (done) return;
    done = true;
    req.unpipe(output);
    output.destroy();
    // Windows 는 열린 파일을 못 지워 닫힌 뒤 삭제
    const removeDirectory = () => fs.rm(directory, { recursive: true, force: true }, () => {});
    if (output.closed) removeDirectory();
    else output.once('close', removeDirectory);
    req.resume();
    if (!res.headersSent) res.set('Connection', 'close').status(status).json({ error: message });
  };
  // Content-Length 가 없는 전송도 실제 받은 양으로 다시 확인
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > UPLOAD_MAX_BYTES) fail(413, tooLargeMessage);
  });
  req.on('error', (error) => fail(500, error.message));
  req.on('aborted', () => fail(400, '업로드가 중단됨'));
  output.on('error', (error) => fail(500, error.message));
  output.on('finish', () => {
    if (done) return;
    done = true;
    // 오피스 문서는 파일이 닫힌 뒤 텍스트·그림으로 풀어 함께 알려 줌. 실패해도 업로드는 성공 (extractError)
    const respond = (extra) => res.status(201).json({ name: safeName, path: filePath, size, ...extra });
    if (!OFFICE_EXTENSIONS.includes(path.extname(safeName).toLowerCase())) return respond();
    const extract = () => extractOfficeFile(filePath)
      .then((extracted) => respond({ extracted }))
      .catch((error) => respond({ extractError: error.message }));
    if (output.closed) extract();
    else output.once('close', extract);
  });
  req.pipe(output);
});

app.use(express.json());

// ── 설정 ────────────────────────────────────────────────────────
// projects: 프로젝트 경로별 { defaultProvider, defaultMode, instructions, testCommand, protectedPaths }
// prompts: 내 프롬프트 [{ id, title, text }]
// hubAutoReview: 허브에서 Claude 가 파일을 고치면 Codex 에게 자동으로 결과물 감사 요청 (Codex 수정은 대상 아님)
// hubModels: 허브 대화에 쓸 AI 별 모델(Claude)·추론 강도(Codex) { claude: 'sonnet', codex: 'low' }. 없으면 CLI 기본값
// hubReviewModels: 허브 자동 검토(일회성 대화)에 쓸 AI 별 모델·강도. 비면 hubModels 를 씀
// hubReviewMinChars: 이번 응답이 바꾼 글자 수가 이 값 이하이고 파일이 하나면 자동 검토를 생략 (0 이면 항상 검토)
// autoTitle: 새 작업 제목을 haiku 로 요약 (끄면 첫 줄 사용, 호출 없음)
// codexModelIds: Codex 모델 선택지에 더할 모델 ID 목록 (예: 가벼운 모델). 비어 있으면 추론 강도만 고름
// categories: 작업 분야 [{ id, label, keywords, hint }] (server/yulgang.js). 세션에는 id 만 저장
// shortcuts: 명령 팔레트에서 바꾼 단축키 { 동작 id: 'Alt+Shift+X' 또는 'none' }, 없는 동작은 기본값 (web/src/customShortcuts.js)
// usageHoldPercent: Claude 5시간·주간 사용률이 이 값(%) 이상이면 리셋까지 대기 작업 시작 보류 (0 이면 끔, usage-guard.js)
// autoRetryOnLimit: 사용량 한도로 실패한 작업을 리셋 뒤 자동으로 다시 시도 (같은 지시 최대 LIMIT_RETRY_MAX 회)
// autoResume: 서버 재시작(또는 비정상 종료)으로 중단된 작업을 다시 켜질 때 대기열에 넣어 이어서 실행
// notify: 휴대폰 알림 웹훅 { url, completed, failed, waiting } (notify.js)
// autoCompileCheck: 작업이 Unity 프로젝트의 .cs 를 고치면 Codex 검증 전에 에디터 컴파일을 확인 (auto-checks.js)
// skipPermissions: 작업 Claude 가 모든 도구(Bash·작업 폴더 밖 편집 등)를 승인 없이 사용 (--permission-mode bypassPermissions). 켜면 permissionPrompts 는 쓰이지 않음
// dangerCommandGuard: skipPermissions 여도 rm -rf·git push --force·reset --hard 같은 명령은 실행 전에 화면에서 확인 (scripts/danger-hook.js)
// stallMinutes: 실행 중인 작업이 이 시간(분) 동안 파일 수정·체크리스트 진척이 없으면 헛돌기로 알림 (0 이면 시간 기준 끔, server/stall.js)
// permissionPrompts: 작업 Claude 가 사전 허용 안 된 도구(Bash 등)를 쓰려 하면 화면에서 승인받음 (permissions.js). 끄면 예전처럼 거부
// subtaskAutoReport: 하위 작업이 모두 끝나면 부모 작업에 결과를 모아 보내 종합 보고를 받음
// schedules: 예약·반복 작업 [{ id, title, cwd, prompt, time 'HH:MM', days [0=일..6], enabled }] (schedules.js)
// awayMode: 자리 비움 모드. 작업이 질문으로 끝나도 AI 가 안전한 쪽으로 정해 이어가고, 질문 없는 계획은 자동 승인 (away-mode.js)
// recipes: 레시피(다단계 흐름) [{ id, name, steps: [{ title, prompt }] }] (recipes.js)
// detachedRuns: 작업 Claude 를 분리된 중계 프로세스로 실행해 서버를 재시작해도 끊기지 않고 새 서버가 다시 붙음 (detached-run.js, 기본 꺼짐)
// rereadGuard: 이미 읽고 안 바뀐 파일 범위를 다시 Read 하면 "앞서 읽음" 안내로 바꿈 (scripts/reread-hook.js)
// reportLimit: 작업 목적별 최종 보고 글자 수 상한을 지시문에 알리고 넘으면 표시 (task-checks.js REPORT_LIMITS)
// investigateReadOnly: 목적이 조사·파악인 새 작업은 기본으로 읽기 전용 (새 작업 폼에서 작업마다 끌 수 있음)
// quickModel: 한 줄 질문 빠른 경로의 모델 (options.quick)
// lightExploreSubagents: 프로젝트·사용자 .claude/agents 의 읽기 전용·모델 미지정 서브에이전트를 haiku 로 실행 (subagent-models.js)
const QUICK_MODEL = 'haiku';
const DEFAULT_SETTINGS = { projectPaths: [], defaultProjectPath: null, projects: {}, maxConcurrent: 2, oneTaskPerProject: true, prompts: [], hubAutoReview: true, hubModels: { claude: 'sonnet' }, hubReviewModels: { claude: 'sonnet:low', codex: 'low' }, hubReviewMinChars: 200, autoTitle: true, codexModelIds: [], categories: yulgang.DEFAULT_CATEGORIES, shortcuts: {}, usageHoldPercent: 90, autoRetryOnLimit: true, autoResume: true, notify: sanitizeNotify({}), autoCompileCheck: true, skipPermissions: true, dangerCommandGuard: true, permissionPrompts: true, subtaskAutoReport: true, stallMinutes: 15, schedules: [], awayMode: false, recipes: DEFAULT_RECIPES, detachedRuns: false, rereadGuard: true, reportLimit: true, investigateReadOnly: true, quickModel: QUICK_MODEL, lightExploreSubagents: true };
const CODEX_MODEL_IDS_MAX = 8;
const SHORTCUTS_MAX = 100;
const SHORTCUT_COMBO = /^Alt\+(Shift\+)?[A-Z0-9]$/;

function readSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeSettings(settings) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

const text = (value, maxChars = 20_000) => (typeof value === 'string' ? value.slice(0, maxChars) : '');

function sanitizeProjects(projects) {
  return Object.fromEntries(Object.entries(projects ?? {}).map(([projectPath, project]) => [projectPath, {
    defaultProvider: adaptersById[project?.defaultProvider] ? project.defaultProvider : null,
    instructions: text(project?.instructions),
    testCommand: text(project?.testCommand, 500),
    // 작업 AI 가 파일을 고친 턴이 끝나면 허브가 테스트 명령을 직접 실행해 실패를 돌려줌 (auto-checks.js)
    autoTest: Boolean(project?.autoTest),
    protectedPaths: text(project?.protectedPaths, 2000),
    noMcp: Boolean(project?.noMcp),
    // Unity 에디터 연동(McpBridge 조회)을 새 작업의 기본값으로 켬
    unity: Boolean(project?.unity),
    // 작업 폴더가 저장소 루트가 아닐 때(저장소가 안쪽 폴더) 변경 파일 탭의 커밋이 쓸 git 저장소 경로
    ...(project?.gitPath && { gitPath: text(project.gitPath, 500) }),
  }]));
}

function sanitizePrompts(prompts) {
  return (Array.isArray(prompts) ? prompts : [])
    .filter((prompt) => prompt?.text?.trim())
    .map((prompt) => ({ id: text(prompt.id, 64) || randomUUID(), title: text(prompt.title, PROMPT_TITLE_MAX_CHARS) || prompt.text.trim().slice(0, PROMPT_TITLE_MAX_CHARS), text: text(prompt.text) }));
}

// Codex 기본 모델과 사용자 모델, 기존 저장 형식의 추론 강도 조합.
function modelChoices(provider, settings = readSettings()) {
  const base = adaptersById[provider]?.models ?? [];
  if (provider !== codexAdapter.id) return base;
  return codexModelChoices(settings.codexModelIds);
}

function sanitizeCodexModelIds(modelIds) {
  return [...new Set((Array.isArray(modelIds) ? modelIds : [])
    .map((modelId) => String(modelId).trim())
    .filter((modelId) => modelId && !modelId.includes(':') && codexAdapter.parseModel(modelId).modelId === modelId))]
    .slice(0, CODEX_MODEL_IDS_MAX);
}

// 팔레트에서 바꾼 단축키 { 동작 id: 'Alt+Shift+X' 또는 'none'(기본 키 없애기) }. 형식이 틀렸거나 이미 다른 동작이 쓰는 키는 뺌
function sanitizeShortcuts(shortcuts) {
  const used = new Set();
  const entries = [];
  for (const [actionId, combo] of Object.entries(shortcuts && typeof shortcuts === 'object' ? shortcuts : {})) {
    if (!actionId || actionId.length > 500) continue;
    if (combo !== 'none') {
      if (!SHORTCUT_COMBO.test(combo) || used.has(combo)) continue;
      used.add(combo);
    }
    entries.push([actionId, combo]);
  }
  return Object.fromEntries(entries.slice(0, SHORTCUTS_MAX));
}

// 고를 수 있는 모델 목록에 있는 값만 남김
function sanitizeHubModels(hubModels, settings = readSettings()) {
  return Object.fromEntries(Object.entries(hubModels ?? {})
    .filter(([provider, model]) => modelChoices(provider, settings).some((candidate) => candidate.id === model)));
}

const MAX_BUDGET_USD = 1000;
const sanitizeBudget = (value) => Math.min(MAX_BUDGET_USD, Math.max(0, Math.round(Number(value) * 100) / 100 || 0));

app.get('/api/settings', (req, res) => res.json(readSettings()));
// 예약 작업별 마지막 실행 날짜 { id: 'YYYY-MM-DD' } (설정 화면 표시용)
app.get('/api/schedules/state', (req, res) => res.json({ lastRun: lastRunDates() }));

// 화면은 불러온 설정 전체에 바꿀 부분만 덮어 보냄. 빠진 항목은 기존 값 유지
app.put('/api/settings', (req, res) => {
  const current = readSettings();
  const body = req.body ?? {};
  const projectPaths = [...new Set(body.projectPaths ?? current.projectPaths)];
  const defaultProjectPath = body.defaultProjectPath === undefined ? current.defaultProjectPath : body.defaultProjectPath;
  const missingPath = projectPaths.find((projectPath) => !isDirectory(projectPath));
  if (missingPath) return res.status(400).json({ error: `폴더 없음: ${missingPath}` });
  if (defaultProjectPath && !projectPaths.includes(defaultProjectPath)) {
    return res.status(400).json({ error: '기본 경로는 등록된 경로 중 하나여야 함' });
  }
  const maxConcurrent = Math.min(MAX_CONCURRENT_LIMIT, Math.max(1, Math.round(Number(body.maxConcurrent ?? current.maxConcurrent)) || 1));

  const settings = {
    projectPaths,
    defaultProjectPath,
    projects: sanitizeProjects(body.projects ?? current.projects),
    maxConcurrent,
    oneTaskPerProject: Boolean(body.oneTaskPerProject ?? current.oneTaskPerProject),
    hubAutoReview: Boolean(body.hubAutoReview ?? current.hubAutoReview),
    autoTitle: Boolean(body.autoTitle ?? current.autoTitle),
    codexModelIds: sanitizeCodexModelIds(body.codexModelIds ?? current.codexModelIds),
    prompts: sanitizePrompts(body.prompts ?? current.prompts),
    categories: yulgang.sanitizeCategories(body.categories ?? current.categories),
    shortcuts: sanitizeShortcuts(body.shortcuts ?? current.shortcuts),
  };
  // 허브 모델은 바뀐 codexModelIds 기준으로 검사 (지운 모델 ID 를 고른 값은 빠짐)
  settings.hubModels = sanitizeHubModels(body.hubModels ?? current.hubModels, settings);
  settings.hubReviewModels = sanitizeHubModels(body.hubReviewModels ?? current.hubReviewModels, settings);
  settings.hubReviewMinChars = Math.min(5000, Math.max(0, Math.round(Number(body.hubReviewMinChars ?? current.hubReviewMinChars)) || 0));
  settings.usageHoldPercent = Math.min(100, Math.max(0, Math.round(Number(body.usageHoldPercent ?? current.usageHoldPercent)) || 0));
  settings.autoRetryOnLimit = Boolean(body.autoRetryOnLimit ?? current.autoRetryOnLimit);
  settings.autoResume = Boolean(body.autoResume ?? current.autoResume);
  settings.notify = sanitizeNotify(body.notify ?? current.notify);
  settings.autoCompileCheck = Boolean(body.autoCompileCheck ?? current.autoCompileCheck);
  settings.skipPermissions = Boolean(body.skipPermissions ?? current.skipPermissions);
  settings.dangerCommandGuard = Boolean(body.dangerCommandGuard ?? current.dangerCommandGuard);
  settings.stallMinutes = Math.min(120, Math.max(0, Math.round(Number(body.stallMinutes ?? current.stallMinutes)) || 0));
  settings.permissionPrompts = Boolean(body.permissionPrompts ?? current.permissionPrompts);
  settings.subtaskAutoReport = Boolean(body.subtaskAutoReport ?? current.subtaskAutoReport);
  settings.schedules = sanitizeSchedules(body.schedules ?? current.schedules);
  const missingSchedulePath = settings.schedules.find((item) => !isDirectory(item.cwd));
  if (missingSchedulePath) return res.status(400).json({ error: `예약 작업 폴더 없음: ${missingSchedulePath.cwd}` });
  settings.awayMode = Boolean(body.awayMode ?? current.awayMode);
  settings.recipes = sanitizeRecipes(body.recipes ?? current.recipes);
  settings.detachedRuns = Boolean(body.detachedRuns ?? current.detachedRuns);
  for (const key of ['rereadGuard', 'reportLimit', 'investigateReadOnly', 'lightExploreSubagents']) settings[key] = Boolean(body[key] ?? current[key]);
  const quickModel = String(body.quickModel ?? current.quickModel ?? QUICK_MODEL).trim();
  settings.quickModel = /^[a-z0-9.\-]{1,40}(:[a-z]{1,10})?$/.test(quickModel) ? quickModel : QUICK_MODEL;
  writeSettings(settings);
  res.json(settings);
  // 자리 비움을 켜면 이미 질문·계획 승인을 기다리던 작업도 바로 이어감
  if (settings.awayMode && !current.awayMode) setImmediate(() => awayMode.sweep());
  // 동시 실행 한도를 올렸으면 대기 작업을 바로 시작
  scheduler.tick();
});

// 프로젝트 지침을 AI 시스템 지시문에 붙일 형태로 변환. 없으면 빈 문자열
function projectInstructions(projectPath) {
  const project = readSettings().projects?.[projectPath];
  if (!project) return '';
  const parts = [];
  if (project.instructions?.trim()) parts.push(`## 프로젝트 지침\n${project.instructions.trim()}`);
  if (project.testCommand?.trim()) parts.push(`## 테스트·검증 명령\n변경 후 확인할 때 이 명령을 사용하세요: ${project.testCommand.trim()}`);
  if (project.protectedPaths?.trim()) {
    const protectedList = project.protectedPaths.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => `- ${line}`).join('\n');
    parts.push(`## 수정 금지 경로\n아래 경로의 파일은 읽기만 하고 절대 수정·삭제하지 마세요.\n${protectedList}`);
  }
  return parts.join('\n\n');
}

// ── YulGangS 작업 분류·참고 작업·Unity ──────────────────────────
// options.category: 분야 id 또는 'auto'(createTaskSession 이 AI 로 고르고, 실패하면 여기서 요청 글의 추정 단어로), options.purpose: 작업 목적, options.unity: 없으면 프로젝트 기본값
const UNITY_EDITOR_WORDS = /unity|유니티|에디터|editor|씬|scene|프리팹|콘솔|스크린샷|플레이 ?모드|하이어라키|hierarchy/i;
function workGuide({ cwd, prompt, options, settings }) {
  const categories = yulgang.sanitizeCategories(settings.categories);
  const category = yulgang.resolveCategory(options.category, prompt, categories);
  const found = categories.find((candidate) => candidate.id === category);
  const { hint } = found;
  const label = found.group && !found.label.startsWith(found.group) ? `${found.group} / ${found.label}` : found.label;
  const similar = yulgang.similarTasks(sessions.listSessions(), { project: cwd, category, prompt });
  const purpose = yulgang.sanitizePurpose(options.purpose);
  // 프로젝트 기본값이 켜져 있어도, 코드만 읽는 조사·파악은 요청에 에디터 관련 말이 있을 때만 켬 (Unity 도구 정의가 맥락에 실리지 않게)
  const projectUnity = Boolean(settings.projects?.[cwd]?.unity)
    && (purpose !== 'investigate' || UNITY_EDITOR_WORDS.test(prompt));
  return {
    category,
    purpose,
    unity: options.unity === undefined ? projectUnity : Boolean(options.unity),
    categoryInfo: { label, hint },
    similarIds: similar.map((task) => task.id),
    similarText: yulgang.similarTasksText(similar, { getFull: sessions.getSession }),
  };
}

// 일반 작업의 실행 옵션 (프로젝트 지침 + 작업 안내 + 모델·MCP·서브에이전트 설정)
// codegraphDir: 코드그래프 색인을 붙일 작업 폴더 (색인 없음·독립 작업 공간이면 null, codegraphDirOf)
// readOnly: 'subtask'(읽기 전용 하위 작업) 또는 'investigate'(조사 작업 읽기 전용 기본) 안내를 붙임 (실제 차단은 workerTurnOptions 의 access 'read-only')
const READ_ONLY_TASK_GUIDE = '이 작업은 읽기 전용 하위 작업입니다. 파일 수정 도구와 Bash 가 막혀 있으니 파일을 고치지 말고, 코드·자료를 읽어 조사·분석한 결과를 최종 보고로 정리하세요. 같은 폴더에서 다른 작업이 동시에 파일을 고치고 있을 수 있습니다. Unity 에디터 연동이 있어도 씬·에셋을 바꾸는 명령은 쓰지 마세요.';
const INVESTIGATE_READ_ONLY_GUIDE = '이 작업은 조사·파악 작업이라 읽기 전용으로 실행됩니다. 파일 수정 도구와 Bash 가 막혀 있으니 파일을 고치지 말고, 코드·자료를 읽어 조사한 결과를 최종 보고로 정리하세요. 고쳐야 할 점을 찾았으면 고칠 위치와 방법을 ## 남은 문제 에 적으세요(사용자가 쓰기 허용으로 바꾸거나 새 작업으로 고칩니다). Unity 에디터 연동이 있어도 씬·에셋을 바꾸는 명령은 쓰지 마세요.';
// 한 줄 질문 빠른 경로 (options.quick) 지시문. 모델은 설정 quickModel (기본 QUICK_MODEL)
const QUICK_GUIDE = '짧은 질문에 바로 답하는 빠른 경로입니다. 도구 없이 아는 내용으로 핵심만 600자 이내로 답하세요. 파일·코드를 직접 확인해야 정확히 답할 수 있는 질문이면 추측하지 말고 그렇다고 한 줄로 말한 뒤, 일반 작업으로 다시 물어 달라고 안내하세요.';
// scopePaths: 하위 작업 수정 범위 안내 (같은 폴더의 다른 하위 작업이 범위 밖을 동시에 고치고 있을 수 있음)
const scopeGuide = (paths) => `이 하위 작업의 수정 범위(작업 폴더 기준): ${paths.join(', ')}. 범위가 겹치지 않는 다른 하위 작업이 같은 폴더에서 동시에 실행되므로 범위 밖 파일은 고치지 마세요(읽기는 괜찮음). 범위 밖을 꼭 고쳐야 하면 고치지 말고 최종 보고의 ## 남은 문제 에 적으세요.`;
// mapsText: 요청과 관련된 시스템 지도 본문 + 나머지 지도 이름 (server/maps.js mapsGuide)
function taskRunOptions({ instructions, guideOptions, models, provider, noMcp, noSubagents, codegraphDir, readOnly = false, scopePaths = [], mapsText = '' }) {
  const codegraph = provider === 'claude' ? taskCodegraphOptions(codegraphDir) : null;
  // Unity MCP 와 코드그래프 MCP 를 한 --mcp-config 로 합침 (프로젝트의 noMcp 와 무관하게 붙음)
  const mcpParts = [guideOptions.mcpConfig && guideOptions, codegraph].filter(Boolean);
  return {
    appendSystemPrompt: [instructions, guideOptions.text, codegraph?.text, mapsText, noSubagents && '이 작업에서는 서브에이전트(Task 도구·.claude/agents)를 쓰지 말고 직접 하세요.', readOnly && (readOnly === 'investigate' ? INVESTIGATE_READ_ONLY_GUIDE : READ_ONLY_TASK_GUIDE), scopePaths.length && scopeGuide(scopePaths)].filter(Boolean).join('\n\n') || undefined,
    ...(models[provider] && { model: models[provider] }), ...(noMcp && { noMcp }), ...(noSubagents && { noSubagents }),
    // Codex 웹 검색 도구는 코드 작업에 거의 쓰이지 않아 일반 작업에서는 끔 (허브 대화는 켜 둠)
    ...(provider === 'codex' && { webSearch: false, ...(noMcp && { codexNoMcp: true }) }),
    ...(guideOptions.agents && { agents: guideOptions.agents }),
    ...(mcpParts.length && {
      mcpConfig: { mcpServers: Object.assign({}, ...mcpParts.map((part) => part.mcpConfig.mcpServers)) },
      mcpTools: mcpParts.flatMap((part) => part.mcpTools ?? []),
    }),
  };
}

// 일반 작업에 코드그래프를 붙일 폴더. 독립 작업 공간은 원래 폴더 색인이 잡혀 원본 파일을 고치게 될 수 있어 제외
const codegraphDirOf = (dir, isolated) => (!isolated && hasCodegraphIndex(dir) ? dir : null);

// 작업 패널의 '같은 분야' 탭: 같은 프로젝트·분야의 다른 작업 (완료 처리 여부와 무관, 최근 20개)
app.get('/api/sessions/:id/similar', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const project = session.project ?? session.cwd;
  const category = session.category ?? yulgang.OTHER_CATEGORY;
  const referenced = new Set(session.guide?.similarIds ?? []);
  const tasks = sessions.listSessions()
    .filter((candidate) => candidate.kind === 'single' && candidate.id !== session.id
      && (candidate.project ?? candidate.cwd) === project && (candidate.category ?? yulgang.OTHER_CATEGORY) === category)
    .slice(0, 20)
    .map((candidate) => {
      const { result, files } = yulgang.taskDigest(sessions.getSession(candidate.id) ?? candidate);
      return {
        id: candidate.id, title: candidate.title, status: candidate.status, closed: candidate.closed, purpose: candidate.purpose ?? 'general',
        updatedAt: candidate.updatedAt, result: result.slice(0, 400), files: files.slice(0, 12), fileCount: files.length,
        referenced: referenced.has(candidate.id),
      };
    });
  res.json({ category, tasks });
});

// batch: 화면 없이 띄운 백그라운드 에디터(unity-batch.js) 상태. 켜져 있으면 브리지 연결도 그 에디터의 것
app.get('/api/unity/status', async (req, res) => {
  const status = await unityStatus();
  res.json({ ...status, batch: await batchStatus(status) });
});
app.post('/api/unity/batch/start', async (req, res) => {
  const result = await startBatch({ scene: typeof req.body?.scene === 'string' && req.body.scene.trim() ? req.body.scene.trim() : undefined });
  if (result.status === 'error') return res.status(409).json({ error: result.reason, ...result });
  res.json(result);
});
app.post('/api/unity/batch/stop', async (req, res) => {
  const result = await stopBatch();
  if (result.status === 'error') return res.status(409).json({ error: result.reason, ...result });
  res.json(result);
});
// Unity 회귀 테스트 모음 (unity-tests.js). 실행은 즉석 실행과 같아 컴파일·리로드 두 번(수십 초~분)이 걸리고 끝날 때까지 응답을 붙잡음
app.get('/api/unity/tests', (req, res) => res.json(unityTests.listTests()));
app.post('/api/unity/tests', (req, res) => {
  try {
    res.status(201).json(unityTests.saveTest(req.body ?? {}));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
app.delete('/api/unity/tests/:id', (req, res) => {
  if (!unityTests.deleteTest(req.params.id)) return res.status(400).json({ error: '잘못된 테스트 id' });
  res.json({ deleted: true });
});
app.post('/api/unity/tests/:id/run', async (req, res) => {
  const test = unityTests.getTest(req.params.id);
  if (!test) return res.status(404).json({ error: '테스트 없음' });
  const result = await runScratch({ code: test.code, usings: test.usings, timeoutSeconds: test.timeoutSeconds });
  res.json({ result, test: unityTests.recordRun(test.id, result) });
});

// 미리보기 화면 한 장. 화면이 없으면 204 (요청 자체가 "보는 중" 표시라 열어 둔 동안만 캡처됨)
app.get('/api/unity/batch/frame', (req, res) => {
  const frame = readBatchFrame();
  if (!frame) return res.status(204).end();
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=60' }).send(frame);
});

// ── 준비 상태·사용량 ────────────────────────────────────────────
// 첫 사용 안내용 준비 상태: CLI 설치 여부와 등록 경로 수
app.get('/api/health', async (req, res) => {
  const cliById = Object.fromEntries((await checkClis()).map((cli) => [cli.id, cli]));
  res.json({
    providers: Object.values(adaptersById).map(({ id, label }) => ({ id, label, ...(cliById[id] ?? { available: false, error: '점검 대상 아님' }) })),
    projectPathCount: readSettings().projectPaths.length,
  });
});

// CLI 최신 버전 확인 결과 (서버 시작 때 하루 한 번까지 조회, server/updates.js). 확인 전이면 null
let updateCheck = null;
app.get('/api/updates', (req, res) => res.json(updateCheck));

// 열려 있는 화면(탭) 수. start.bat 이 이미 열린 탭이 있으면 브라우저를 새로 열지 않는 데 사용
app.get('/api/clients', (req, res) => res.json({ count: webSocketServer.clients.size }));

app.get('/api/providers', (req, res) => {
  const settings = readSettings();
  res.json(Object.values(adaptersById).map(({ id, label }) => ({ id, label, models: modelChoices(id, settings) })));
});

const newerUsage = (...candidates) => candidates
  .filter(Boolean)
  .sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0] ?? null;

// hold: 사용량 한도로 대기 작업 시작을 보류 중이면 { provider, window, usedPercent, resetsAt } (홈 '확인 필요' 줄)
app.get('/api/usage', (req, res) => {
  res.json({
    claude: newerUsage(usage.readClaudeUsage(), liveUsageByProvider.claude),
    codex: newerUsage(usage.readCodexUsage(), liveUsageByProvider.codex),
    hold: currentUsageHold(),
  });
});

// 사용량 한도 보류: 리셋 시각이 지나면 다시 판단하도록 스케줄러를 깨우는 타이머 하나만 둠
let usageHoldTimer = null;
let usageHoldResetsAt = null;
function currentUsageHold() {
  const hold = usageHold(newerUsage(usage.readClaudeUsage(), liveUsageByProvider.claude), readSettings().usageHoldPercent);
  if (hold && hold.resetsAt !== usageHoldResetsAt) {
    clearTimeout(usageHoldTimer);
    usageHoldResetsAt = hold.resetsAt;
    // setTimeout 상한(약 24.8일)을 넘지 않게. 주간 한도는 길어도 7일
    usageHoldTimer = setTimeout(() => {
      usageHoldResetsAt = null;
      scheduler.tick();
    }, Math.min(2 ** 31 - 1, Math.max(0, Date.parse(hold.resetsAt) - Date.now()) + 5000));
  }
  return hold;
}

// 보류가 시작될 때 대기 작업마다 이유를 한 번 남김 (같은 보류 동안 반복하지 않음)
function isQueueHeld() {
  const hold = currentUsageHold();
  if (!hold) return false;
  for (const summary of sessions.listSessions()) {
    if (summary.status !== 'queued' || summary.startNow) continue;
    const session = sessions.getSession(summary.id);
    if (session.usageHoldNoted === hold.resetsAt) continue;
    session.usageHoldNoted = hold.resetsAt;
    sessions.appendEvent(session, { kind: 'stage', text: `${holdText(hold)}. 바로 시작하려면 '지금 실행'` }, handleSessionChange);
  }
  return true;
}

// 휴대폰 알림 시험 전송 (설정 화면). 본문의 notify 로 보냄 (저장 전에도 시험 가능)
app.post('/api/notify/test', async (req, res) => {
  const notify = sanitizeNotify(req.body?.notify ?? readSettings().notify);
  if (!notify.url) return res.status(400).json({ error: '알림 주소가 비어 있거나 http(s) 주소가 아님' });
  try {
    await sendNotification(notify, { title: 'YulGangProjectHub 알림 시험', body: '이 알림이 보이면 설정이 맞습니다.' });
    res.json({ sent: true });
  } catch (error) {
    res.status(502).json({ error: `전송 실패: ${error.message}` });
  }
});

// 실행 중 받은 값이 이 시간 안이면 다시 측정하지 않음 (측정은 Claude 호출 비용이 듦)
const USAGE_REFRESH_MIN_AGE_MS = 3 * 60_000;
app.post('/api/usage/claude/refresh', async (req, res) => {
  try {
    const latest = newerUsage(usage.readClaudeUsage(), liveUsageByProvider.claude);
    if (latest?.observedAt && Date.now() - Date.parse(latest.observedAt) < USAGE_REFRESH_MIN_AGE_MS) return res.json(latest);
    res.json(await usage.refreshClaudeUsage());
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

// ── 세션 조회·생성 ──────────────────────────────────────────────
app.get('/api/sessions', (req, res) => res.json(sessions.listSessions()));

// 작업 기준 blame (server/blame.js): 이 작업의 변경 파일(표시 경로, 작업 폴더 기준)의 줄마다 마지막으로 바꾼 허브 작업·요청 추정
// 어떤 작업도 고친 적 없는 파일은 404 (아무 파일이나 읽지 않게)
app.get('/api/sessions/:id/blame', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const shown = String(req.query.path ?? '').trim();
  if (!shown) return res.status(400).json({ error: '파일 경로 없음' });
  const result = blameFile(sessions.allSessions(), path.resolve(session.cwd, shown), { worktreeOf: workspaceWorktreeOf });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

// 모델 견적 (server/estimates.js): 프로젝트·분야·목적 기준 Claude 모델별 예상 비용·성공률과 추천
const estimateFor = ({ project, category, purpose }) => estimateModels(sessions.allSessions(), {
  project: project ? String(project) : '',
  category: category && category !== 'auto' ? String(category) : '',
  purpose: purpose ? String(purpose) : '',
});
app.get('/api/estimates', (req, res) => res.json(estimateFor(req.query)));

// 실행 전 되묻기·요청 쪼개기 미리보기가 haiku 에게 줄 요청·맥락 (본문 { prompt, cwd, category, purpose, completionCriteria })
function preflightInput(body) {
  const settings = readSettings();
  const cwd = typeof body.cwd === 'string' ? body.cwd : '';
  const categoryId = String(body.category ?? 'auto');
  return {
    prompt: String(body.prompt ?? '').trim(),
    project: cwd ? path.basename(cwd) : '',
    category: categoryId === 'auto' ? '자동 (작업 생성 때 AI 가 요청 내용으로 판단)' : yulgang.sanitizeCategories(settings.categories).find((item) => item.id === categoryId)?.label ?? categoryId,
    purpose: yulgang.PURPOSES.find((item) => item.id === body.purpose)?.label ?? '',
    criteria: String(body.completionCriteria ?? '').slice(0, 1000),
    instructions: cwd && isDirectory(cwd) ? projectInstructions(cwd) : '',
  };
}

// 실행 전 되묻기 (server/clarify.js): 새 작업 요청의 모호한 점을 객관식 질문으로. 실패해도 200 { questions: [], error }
app.post('/api/clarify', async (req, res) => {
  const input = preflightInput(req.body ?? {});
  if (!input.prompt) return res.status(400).json({ error: '작업 내용 비어 있음' });
  res.json(await askClarifyingQuestions(input));
});

// 실행 전 요청 쪼개기 미리보기 (server/split-preview.js): 요청을 작업 후보로. 실패해도 200 { tasks: [], error }
// 고른 후보를 작업으로 만드는 일은 화면이 POST /api/sessions 를 차례로 불러 함 (선행 후보 → dependsOn)
app.post('/api/split-preview', async (req, res) => {
  const input = preflightInput(req.body ?? {});
  if (!input.prompt) return res.status(400).json({ error: '작업 내용 비어 있음' });
  res.json(await previewSplit(input));
});

// 작업 메모 (server/notes.js): 이 작업의 묶음 메모·분야 노트, 메모 지우기
app.get('/api/sessions/:id/notes', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  res.json(notesStore.notesOf(session));
});
app.delete('/api/notes/:noteId', (req, res) => {
  if (!notesStore.removeNote(req.params.noteId)) return res.status(404).json({ error: '메모 없음' });
  res.json({ ok: true });
});

// 허브 자기 진단 (server/diagnostics.js): 최근 days 일(1~60) 집계 보고서
const SERVER_LOG_FILE = path.join(DATA_DIR, 'server.log');
const diagnosticsOf = (daysValue) => {
  const days = Math.min(60, Math.max(1, Math.round(Number(daysValue)) || 7));
  const report = buildDiagnostics(sessions.allSessions(), { days, logLines: readLogTail(SERVER_LOG_FILE) });
  return { ...report, markdown: diagnosticsMarkdown(report) };
};
app.get('/api/diagnostics', (req, res) => res.json(diagnosticsOf(req.query.days)));
// 고아 작업 공간 청소 (orphans.js): 세션 없는 스냅숏 폴더·쓰는 세션 없는 독립 작업 공간. 등록 프로젝트의 저장소도 살펴 기록이 모두 지워진 작업 공간까지 찾음
async function orphanContext() {
  const projectRoots = await Promise.all(readSettings().projectPaths.filter(isDirectory).map((projectPath) => runGit(projectPath, ['rev-parse', '--show-toplevel']).then((out) => out.trim()).catch(() => null)));
  return { sessions: sessions.allSessions(), projectRoots: projectRoots.filter(Boolean), snapshotsDir: SNAPSHOTS_DIR };
}
app.get('/api/orphans', async (req, res) => {
  try {
    res.json(await findOrphans(await orphanContext()));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
// 본문 { snapshots: [세션 id], worktrees: [폴더 경로] }. 지금도 고아인 것만 지움
app.post('/api/orphans/clean', async (req, res) => {
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
  try {
    res.json(await cleanOrphans({ ...(await orphanContext()), snapshotIds: list(req.body?.snapshots), worktreePaths: list(req.body?.worktrees) }));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
// 보고서를 받은 허브 관리 작업을 만들어 원인 분석·개선안(하위 작업 제안)을 받음. 파일은 고치지 않게 지시
app.post('/api/diagnostics/analyze', async (req, res) => {
  const report = diagnosticsOf(req.body?.days);
  const result = await createTaskSession({
    mode: 'hub',
    title: `허브 자기 진단 개선안 (최근 ${report.days}일)`,
    prompt: `${DIAGNOSIS_PROMPT}\n${report.markdown}`,
    options: { purpose: 'investigate', startNow: Boolean(req.body?.startNow) },
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json(sessions.summarize(result.session));
});

// 작업 신호 (server/work-signals.js): 코드그래프 활용도 · 반복 지적 · 지도 빈틈. 제안 작업은 그 프로젝트의 일반 작업으로 만듦
const workSignalsOf = (daysValue) => buildWorkSignals(sessions.allSessions(), { days: Math.min(60, Math.max(1, Math.round(Number(daysValue)) || 7)) });
app.get('/api/work-signals', (req, res) => res.json(workSignalsOf(req.query.days)));
// 통계 화면 '오늘 쓴 비용'·최근 N일 막대: 결과 이벤트 시각 기준 날짜별 지출 (sessions.dailySpend)
app.get('/api/daily-spend', (req, res) => res.json(sessions.dailySpend(Math.min(60, Math.max(1, Math.round(Number(req.query.days)) || 7)))));
app.post('/api/work-signals/task', async (req, res) => {
  const report = workSignalsOf(req.body?.days);
  const task = suggestionTask(report, req.body?.kind, req.body?.key);
  if (!task) return res.status(404).json({ error: '제안을 찾을 수 없음 (다시 불러오세요)' });
  const isHub = path.resolve(task.project).toLowerCase() === path.resolve(HUB_DIR).toLowerCase();
  const result = await createTaskSession({
    mode: isHub ? 'hub' : 'single',
    cwd: task.project,
    title: task.title,
    prompt: task.prompt,
    options: { purpose: 'feature' },
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json(sessions.summarize(result.session));
});

// 허브 자율 개선 루프 (server/improve-loop.js): 상태 조회, 한 바퀴 시작(루프 켬), 루프 멈춤
// 한 바퀴 = 진단 보고서 + 아이디어 백로그를 받은 허브 관리 작업(바로 구현). 사람이 결과 완료 처리를 하면 다음 바퀴 (/complete)
async function startImproveRound({ days = 7, startNow = false } = {}) {
  const report = diagnosticsOf(days);
  const state = improveLoop.read();
  const title = `허브 자율 개선 ${state.round + 1}회차`;
  const result = await createTaskSession({
    mode: 'hub',
    title,
    prompt: improveLoop.roundPrompt(state, report.markdown),
    options: { purpose: 'feature', startNow },
  });
  if (result.error) return result;
  const recorded = improveLoop.recordRound(result.session.id, title);
  result.session.improveRound = recorded.round;
  sessions.publish(result.session, handleSessionChange, { touch: false });
  return result;
}
app.get('/api/improve-loop', (req, res) => res.json(improveLoop.read()));
app.post('/api/improve-loop/start', async (req, res) => {
  const result = await startImproveRound({ days: req.body?.days, startNow: Boolean(req.body?.startNow) });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json(sessions.summarize(result.session));
});
app.post('/api/improve-loop/stop', (req, res) => res.json(improveLoop.setActive(false)));

// 레시피 실행 (server/recipes.js): 단계마다 작업을 만들고 앞 단계를 선행 작업으로 걸어 차례로 실행. 본문 { cwd, goal, mode, options }
// 단계 작업은 독립 작업 공간을 쓰지 않음 (단계마다 브랜치가 갈라지면 앞 단계 변경을 이어받지 못함)
app.post('/api/recipes/:id/run', async (req, res) => {
  const recipe = sanitizeRecipes(readSettings().recipes).find((candidate) => candidate.id === req.params.id);
  if (!recipe) return res.status(404).json({ error: '레시피 없음' });
  const goal = String(req.body?.goal ?? '').trim();
  if (!goal) return res.status(400).json({ error: '목표 비어 있음' });
  const { isolate, dependsOn, parentId, ...baseOptions } = req.body?.options ?? {};
  const created = [];
  let previousId = null;
  for (const [index, step] of recipe.steps.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const result = await createTaskSession({
      mode: req.body?.mode,
      cwd: req.body?.cwd,
      title: recipeStepTitle(recipe, index),
      prompt: recipeStepPrompt(step, goal),
      options: { ...baseOptions, dependsOn: previousId ?? (index === 0 ? dependsOn : undefined) },
      recipe: { id: recipe.id, name: recipe.name, step: index + 1, total: recipe.steps.length, goal: goal.slice(0, 500), previousId },
    });
    if (result.error) {
      // 앞 단계는 이미 대기열에 들어갔으므로 그대로 두고 어디서 멈췄는지 알림
      return res.status(created.length ? 207 : result.status).json({ error: `${index + 1}단계를 만들지 못했습니다: ${result.error}`, sessions: created.map((session) => sessions.summarize(session)) });
    }
    created.push(result.session);
    previousId = result.session.id;
  }
  res.status(201).json({ sessions: created.map((session) => sessions.summarize(session)) });
});

// 자리 비움 모드 (server/away-mode.js): 확인 안 한 대신 정한 결정 목록, 확인 처리 (decisionId 없으면 그 작업 전부)
app.get('/api/away/decisions', (req, res) => res.json(awayMode.pendingList()));
app.post('/api/away/decisions/:sessionId/ack', (req, res) => {
  const session = sessions.getSession(req.params.sessionId);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  awayMode.acknowledge(session, req.body?.decisionId);
  res.json(awayMode.pendingList());
  // 결정 한도에 걸려 질문에서 멈춰 있던 작업은 자리 비움이 켜져 있으면 다시 이어감
  setImmediate(() => awayMode.handleTurnEnd(session));
});

// 실시간 코드그래프 지도 (server/code-map.js): 이 작업이 읽은·고친 심볼과 고친 심볼의 호출자. scope=turn 이면 이번 지시만
app.get('/api/sessions/:id/code-map', async (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  try {
    const events = req.query.scope === 'turn' ? eventsOfLastTurn(session, { task: true }) : session.events;
    const map = await buildCodeMap(session, { events });
    if (map.error) return res.status(409).json(map);
    res.json(map);
  } catch (error) {
    res.status(502).json({ error: `코드그래프 조회 실패: ${error.message}` });
  }
});

app.get('/api/sessions/:id', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const { baseline, ...publicSession } = session;
  res.json(publicSession);
});

// 새 작업은 항상 대기열(queued)에 넣고 스케줄러가 한도·선행 작업 조건을 보고 시작
// options: { isolate, timeLimitMinutes, dependsOn, startNow, parentId }
app.post('/api/sessions', async (req, res) => {
  const result = await createTaskSession({ ...req.body, recipe: null });
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json(sessions.summarize(result.session));
});

// 새 작업 만들기 (POST /api/sessions 본문과 같은 입력). 성공하면 { session }, 실패하면 { status, error }
// options.parentId: 하위 작업. 부모의 작업 폴더(worktree 면 그 경로)·분야·목적·모델·Unity·MCP·서브에이전트 설정만 물려받고
// 부모가 hub 모드여도 일반 작업으로 만듦. 독립 작업 공간(isolate)은 만들지 않음 (병합·폐기는 부모 몫, subtasks.js)
// title: 주면 그 제목을 쓰고 자동 제목 요약을 하지 않음 (승인한 하위 작업 제안)
// recipe: 레시피 단계 정보 { id, name, step, total, goal, previousId } (서버 안에서만, /api/recipes/:id/run)
async function createTaskSession({ mode, prompt, title: requestTitle, options: requestOptions = {}, cwd: requestCwd, recipe = null }) {
  const fail = (status, error) => ({ status, error });
  let options = requestOptions;
  let parent = null;
  if (options.parentId !== undefined && options.parentId !== null) {
    const checked = validateParent(options.parentId);
    if (checked.error) return checked;
    parent = checked.parent;
  }
  const inherited = parent && inheritFromParent(parent);
  // readOnly: 읽기 전용 하위 작업 (하위 작업만). 파일을 고치지 않아 작업 공간 없이 형제·부모와 병렬 실행 (scheduler.js)
  const readOnly = Boolean(inherited && options.readOnly);
  if (inherited) {
    // isolate: 하위 작업도 자기 독립 작업 공간(부모 작업 폴더에서 만든 브랜치)을 가질 수 있음. 그러면 형제와 병렬로 돌고 병합은 부모 브랜치로
    options = { ...options, category: inherited.category, purpose: inherited.purpose, models: inherited.models, unity: inherited.unity, noSubagents: inherited.noSubagents, isolate: Boolean(options.isolate) && !readOnly };
  }
  // paths: 하위 작업이 부모 폴더에서 고칠 범위(작업 폴더 기준 하위 폴더·파일). 겹치지 않는 형제와 병렬 실행 (subtasks.js workspaceConflict)
  // 독립 작업 공간·읽기 전용이면 필요 없어 버림. 일반 작업은 무시
  const scope = inherited && !readOnly && !options.isolate ? normalizeScopePaths(options.paths) : { paths: [] };
  if (scope.error) return fail(400, `수정 범위 오류: ${scope.error}`);
  // 부모의 '하위 작업 계획은 동시에, 구현은 차례로'(기본 켬, 옛 부모도 켬): 부모 폴더를 함께 쓰는 하위 작업은 계획 턴 먼저(자동 승인)
  // 계획 턴은 읽기 전용이라 형제와 동시에 돌고(subtasks.js isPlanningTask), 승인된 구현만 작업 공간 잠금을 지켜 하나씩 실행
  const planInParallel = Boolean(parent) && !readOnly && !options.isolate && parent.options?.subtaskPlanParallel !== false;
  // 새 작업은 항상 Claude 가 작업하고 Codex 가 검증함 (요청에 AI 를 지정해도 무시)
  const provider = TASK_WORKER;
  // 허브 관리 작업: 프로젝트 폴더는 허브 폴더로 고정
  const isHubTask = mode === 'hub' && !parent;
  // project: 설정·지침·참고 작업을 찾는 프로젝트 폴더, workDir: 실제로 작업할 폴더 (하위 작업은 부모와 같은 폴더)
  const project = inherited ? inherited.project : isHubTask ? HUB_DIR : requestCwd;
  const workDir = inherited ? inherited.cwd : project;
  const cwd = project;
  const adapter = adaptersById[provider];
  if (!adapter) return fail(400, `지원하지 않는 AI: ${provider}`);
  if (!prompt?.trim()) return fail(400, '작업 내용 비어 있음');
  const givenTitle = typeof requestTitle === 'string' ? requestTitle.trim().slice(0, TITLE_MAX_CHARS) : '';
  if (!isDirectory(workDir)) return fail(400, `프로젝트 폴더 없음: ${workDir}`);
  if (options.dependsOn && !sessions.getSession(options.dependsOn)) return fail(400, '선행 작업을 찾을 수 없음');
  // 실행한 경로는 다음에 바로 고를 수 있게 자동 등록
  const settings = readSettings();
  if (!settings.projectPaths.includes(cwd)) writeSettings({ ...settings, projectPaths: [...settings.projectPaths, cwd] });

  const instructions = projectInstructions(cwd);
  // models: AI 별 모델·Codex 추론 강도
  const models = sanitizeHubModels(options.models);
  const noMcp = inherited ? inherited.noMcp : Boolean(settings.projects?.[cwd]?.noMcp);
  const noSubagents = Boolean(options.noSubagents);
  // 한 줄 질문 빠른 경로(options.quick): 가벼운 모델·도구 없음·Codex 검증 없음으로 바로 답 (하위 작업은 제외)
  const quick = Boolean(options.quick) && !parent;
  // 분야 '자동'(고르지 않음): haiku 가 요청 내용을 보고 분야를 고름. 실패하면 workGuide 가 추정 단어로 고름 (빠른 답·하위 작업은 호출 안 함)
  const categoryChoices = yulgang.sanitizeCategories(settings.categories);
  const autoCategory = !inherited && !quick && categoryChoices.length > 1 && !categoryChoices.some((candidate) => candidate.id === options.category);
  const aiCategory = autoCategory ? await classifyCategory(prompt, categoryChoices) : null;
  if (aiCategory) options = { ...options, category: aiCategory };
  // 작업 분야·목적·Unity 연동과 같은 분야 참고 작업 → 작업 안내(guide). 시작 때 만든 값을 이후 실행에도 그대로 씀
  const guide = workGuide({ cwd, prompt, options, settings });
  // 조사 작업 읽기 전용 기본: 목적이 조사·파악인 작업은 모든 턴을 수정 도구·Bash 없이 실행 (폼의 options.writable 또는 설정 investigateReadOnly 로 끔)
  const investigateReadOnly = !parent && !quick && guide.purpose === 'investigate' && !options.writable && settings.investigateReadOnly !== false;
  const readOnlyRun = readOnly || investigateReadOnly;
  // 모델 견적 자동 배정(options.modelAuction): 작업 모델을 고르지 않은 일반 작업이면 지난 기록으로 추천한 모델을 씀 (server/estimates.js)
  // 하위 작업은 부모 모델을 물려받아 하지 않음. 추천이 없으면(표본 부족) 아래 기본 effort
  const auction = options.modelAuction && !models[TASK_WORKER] && !isHubTask && !parent && !quick
    ? estimateFor({ project: cwd, category: guide.category, purpose: guide.purpose })
    : null;
  if (auction?.recommended?.value) models[TASK_WORKER] = auction.recommended.value;
  // 빠른 답은 폼에 저장된 작업 모델과 무관하게 설정의 빠른 답 모델을 씀
  if (quick) models[TASK_WORKER] = settings.quickModel || QUICK_MODEL;
  // 모델·effort 를 고르지 않았으면 작업 목적별 기본 effort (조사는 low, 그 외 medium). 작업 AI·검증 AI 모두
  const chosenWorkerModel = models[TASK_WORKER];
  // 변경 위험도별 검증 effort: Codex 검증 강도를 고르지 않았으면 검증 때마다 변경 위험도로 정함 (review-effort.js). 하위 작업은 부모를 따름
  const reviewEffortAuto = inherited ? Boolean(parent.options?.reviewEffortAuto) : !codexAdapter.parseModel(models[TASK_REVIEWER]).effort;
  for (const providerId of [TASK_WORKER, TASK_REVIEWER]) {
    if (!models[providerId]) models[providerId] = yulgang.defaultEffortForPurpose(guide.purpose);
  }
  const codegraphDir = codegraphDirOf(cwd, (Boolean(options.isolate) && !isHubTask) || Boolean(inherited?.isolated));
  const guideOptions = yulgang.guideRunOptions(guide, provider, { noSubagents, codegraph: Boolean(codegraphDir) });
  // 프로젝트에 시스템 지도(docs/maps)가 있으면 요청·분야·목적과 맞는 지도만 내용째, 나머지는 이름만 (고른 이름은 guide.mapNames 로 남김)
  const categoryInfo = yulgang.sanitizeCategories(settings.categories).find((candidate) => candidate.id === guide.category);
  const maps = mapsGuide(cwd, { text: [prompt, guide.purpose, categoryInfo?.group, categoryInfo?.label, categoryInfo?.keywords].filter(Boolean).join('\n') });
  if (maps) guide.mapNames = maps.names;
  const session = sessions.createSession({
    provider,
    cwd: workDir,
    title: givenTitle || fallbackTitle(prompt),
    // 독립 작업 공간을 만드는 동안 스케줄러가 원래 폴더에서 먼저 시작하지 않도록 준비 상태로 생성
    status: 'preparing',
    // 프로젝트 지침·작업 안내를 시스템 지시문으로
    // 빠른 경로는 지침·지도·MCP·서브에이전트 없이 도구도 싣지 않음 (CLI 가 스스로 읽는 CLAUDE.md 만 남음)
    runOptions: quick
      ? { model: models[TASK_WORKER], noMcp: true, noTools: true, noSubagents: true, appendSystemPrompt: QUICK_GUIDE }
      : isHubTask
      ? { ...hubRunOptions({ provider, runOptions: {} }), ...(chosenWorkerModel && { model: chosenWorkerModel }), appendSystemPrompt: [hubInstructions(provider, { withPeer: false }), maps?.text, noSubagents && '이 작업에서는 서브에이전트(Task 도구·.claude/agents)를 쓰지 말고 직접 하세요.', investigateReadOnly && INVESTIGATE_READ_ONLY_GUIDE].filter(Boolean).join('\n\n'), ...(noSubagents && { noSubagents }) }
      : taskRunOptions({ instructions, guideOptions, models, provider, noMcp, noSubagents, codegraphDir, readOnly: readOnly ? 'subtask' : investigateReadOnly && 'investigate', scopePaths: scope.paths, mapsText: maps?.text }),
  });
  session.project = cwd;
  if (parent) session.parentId = parent.id;
  // 동시 실행 한도·같은 폴더 하나씩 규칙에서 제외하고 바로 시작 (scheduler.js)
  if (isHubTask) session.hubTask = true;
  session.category = guide.category;
  session.purpose = guide.purpose;
  session.completionCriteria = typeof options.completionCriteria === 'string' ? options.completionCriteria.trim().slice(0, 4000) : '';
  // 최종 보고 길이 상한(목적별 글자 수, task-checks.js REPORT_LIMITS): 작업 지시문에 알리고 넘으면 턴 끝에 표시 (설정 reportLimit 로 끔)
  if (!quick && settings.reportLimit !== false) session.reportLimit = reportLimitOf(guide.purpose);
  // guide: 참고한 작업 표시(similarIds)용
  session.guide = guide;
  if (autoCategory) sessions.appendEvent(session, { kind: 'stage', text: `분야 자동 분류: ${guide.categoryInfo.label} (${aiCategory ? 'AI 판단' : 'AI 판단 실패, 추정 단어로 고름'})` }, () => {});
  session.launch = { prompt };
  session.dependsOn = options.dependsOn || null;
  session.startNow = Boolean(options.startNow);
  session.options = {
    timeLimitMinutes: Math.min(MAX_TIME_LIMIT_MINUTES, Math.max(0, Math.round(Number(options.timeLimitMinutes)) || 0)),
    isolate: Boolean(options.isolate) && !isHubTask,
    models,
    // 작업 AI(Claude)가 끝내면 Codex 가 검증 (models.claude·models.codex 가 각각의 모델·강도). 빠른 경로는 검증 없음
    codexReview: !quick,
    ...(quick && { quick: true }),
    ...(reviewEffortAuto && !quick && { reviewEffortAuto: true }),
    noMcp,
    noSubagents,
    unity: guide.unity,
    // 비용 한도(USD, 0 이면 없음)
    budgetUsd: sanitizeBudget(options.budgetUsd) || undefined,
    // 작업 AI 의 하위 작업 제안을 사용자 승인 없이 바로 대기열 자식으로 만듦 (하위 작업 자신은 제안할 수 없어 끔)
    autoSubtasks: Boolean(options.autoSubtasks) && !parent,
    // 계획 턴 먼저: 읽기 전용 턴으로 계획(체크리스트)만 세운 뒤 질문이 없으면 자동 승인해 구현 (runPlanTurn)
    // 사용자가 고르는 '계획 먼저 → 승인 후 구현' 옵션은 2026-10-23 제거 (options.planFirst 무시). 하위 작업 병렬 계획·단계 실행기만 씀
    planFirst: !quick && (planInParallel || (Boolean(options.stepRunner) && !readOnlyRun)),
    // 체크리스트 단계 실행기: 계획(자동 승인) 뒤 체크리스트 항목마다 턴을 나눠 실행하고 항목별 자동 확인을 통과해야 다음으로 (step-runner.js)
    stepRunner: Boolean(options.stepRunner) && !readOnlyRun && !quick,
    // 동시 페어 리뷰: 작업 중 파일 수정이 쌓이면 Codex 가 바뀐 조각을 바로 리뷰해 실행 중인 턴에 코멘트를 넣음 (pair-review.js)
    pairReview: Boolean(options.pairReview) && !readOnlyRun && !quick,
    // 이 작업의 AI 제안으로 만드는 하위 작업을 각자 독립 작업 공간에서 실행 (subtasks.js approveProposal)
    subtaskIsolate: Boolean(options.subtaskIsolate) && !parent,
    // 이 작업의 하위 작업(부모 폴더 공유)은 계획을 동시에 세우고 구현만 차례로 (planInParallel). 끌 때만 false
    subtaskPlanParallel: !parent && options.subtaskPlanParallel !== false,
    // 읽기 전용: 모든 턴을 수정 도구·Bash 없이 실행 (workerTurnOptions). 하위 작업이면 같은 작업 공간 잠금 없이 병렬 실행 (scheduler.js, isReadOnlyTask)
    // 일반 작업은 조사 목적의 기본값(investigateReadOnly)이며 PATCH readOnly:false 로 풀 수 있음
    readOnly: readOnlyRun,
    // 하위 작업 수정 범위 (있을 때만). 범위 밖 수정은 턴이 끝난 뒤 안내 (warnOutOfScope)
    ...(scope.paths.length && { paths: scope.paths }),
  };
  if (session.options.planFirst) session.planPending = true;
  // 레시피로 만든 단계 작업: 시작할 때 앞 단계 작업의 보고를 요청 앞에 붙임 (startQueuedSession, recipes.js)
  if (recipe) session.recipe = recipe;
  if (auction) {
    session.modelAuction = auction.recommended ? { value: auction.recommended.value, label: auction.recommended.label, reason: auction.recommended.reason } : { value: null, reason: `표본이 부족해 추천하지 못함 (${auction.scope.label} ${auction.samples}건)` };
    sessions.appendEvent(session, { kind: 'stage', text: auction.recommended ? `모델 견적 자동 배정: ${auction.recommended.label} (${auction.recommended.reason})` : `모델 견적 자동 배정: ${session.modelAuction.reason} · 목적별 기본 effort 로 실행` }, () => {});
  }

  if (options.isolate && !isHubTask) {
    try {
      // 하위 작업은 부모가 실제로 작업하는 폴더(부모 worktree 면 그 폴더·브랜치)에서 만듦
      session.worktree = await createWorktree(workDir, session.id);
      session.cwd = session.worktree.cwd;
    } catch (error) {
      sessions.deleteSession(session.id);
      return fail(400, error.message);
    }
  }

  session.status = 'queued';
  sessions.publish(session, handleSessionChange);
  if (!givenTitle && settings.autoTitle !== false && needsSummary(prompt)) applySummarizedTitle(session, prompt);
  scheduler.tick();
  return { session };
}

// 스케줄러가 시작 조건을 만족한 대기 작업을 실행
// launch.resume: 서버 재시작으로 중단돼 다시 넣은 작업 (체크리스트를 지우지 않고 이어서 진행, resumeInterruptedTasks)
// launch.followUp: 이미 시작했던 작업의 추가 지시·재시도·계획 승인이 막혀 기다린 것 (queueIfCannotRun). 같은 대화에 이어 보내고 시간 한도는 다시 걸지 않음
function startQueuedSession(session) {
  const { prompt, resume, displayText, keepChecklist, followUp, approvePlan } = session.launch ?? {};
  delete session.launch;
  delete session.startNow;
  session.status = 'running';
  if (!prompt) {
    session.status = 'failed';
    sessions.appendEvent(session, { kind: 'error', text: '실행할 요청 내용이 없음' }, handleSessionChange);
    sessions.publish(session, handleSessionChange);
    return;
  }
  if (followUp) {
    if (approvePlan) {
      delete session.planPending;
      delete session.planReady;
      // 계획 턴이 끝나며 풀린 시간 한도를 구현에도 다시 검
      startTimeLimit(session);
    }
    return runTaskTurn(session, prompt, { displayText, keepChecklist });
  }
  startTimeLimit(session);
  // 레시피 단계 작업은 첫 시작 때 앞 단계 작업의 보고를 요청 앞에 붙임 (recipes.js)
  const context = !resume && session.recipe ? recipeContext(session, sessions.getSession) : '';
  runTaskTurn(session, context ? `${context}\n\n${prompt}` : prompt, resume ? { keepChecklist: true, displayText } : {});
}

// 일반 작업의 한 턴. 새 작업(options.codexReview)은 Claude 가 끝낸 뒤 허브 자동 확인(컴파일·테스트) → Codex 검증, 지적이 있으면 Claude 가 반영해 다시 검증받음
// 이 과정이 끝날 때까지 작업은 running 으로 유지되어, 완료 알림·대기 작업 시작은 검증까지 마친 뒤에 일어남
// 계획 먼저(session.planPending)인 작업은 계획만 세우고 승인을 기다림 (runPlanTurn)
// autoRetryAttempt: 사용량 한도 실패 뒤 자동 재시도한 횟수 (scheduleLimitRetry)
function runTaskTurn(session, prompt, { displayText = prompt, keepChecklist = false, autoRetryAttempt = 0 } = {}) {
  cancelAutoRetry(session);
  // 지난 실행의 헛돌기 경고·실패 진단·비용 상한 표시는 새 지시를 실행하면 내림 (null: 화면이 요약을 이전 값 위에 합치므로)
  for (const key of ['stall', 'failureDiagnosis', 'budgetHit']) if (session[key]) session[key] = null;
  const adapter = adaptersById[session.provider];
  const turnStart = session.events.length;
  const rereadBefore = rereadReplacedCount(session.id);
  const finish = (result, { autoApproved = false } = {}) => {
    scheduleLimitRetry(session, { prompt, displayText, keepChecklist, turnStart, attempt: autoRetryAttempt });
    warnOutOfScope(session);
    runTaskEndChecks(session, { turnStart, rereadBefore });
    const proposals = collectSubtaskProposals(session, result);
    // 자리 비움 모드: 질문으로 끝났거나 계획 승인을 기다리면 AI 가 정해 이어감 (away-mode.js). 이번 호출이 끝난 뒤에
    setImmediate(() => awayMode.handleTurnEnd(session, { prompt, autoApproved }));
    return proposals;
  };
  if (session.planPending) {
    return runPlanTurn(session, prompt, { displayText, keepChecklist }).then((result) => {
      const done = finish(result, { autoApproved: Boolean(result.autoApprove) });
      // 계획 자동 승인(질문 없이 끝난 계획): 사용자가 승인한 것처럼 구현으로 넘김. 막히면 대기열에서 차례를 기다림
      if (result.autoApprove && session.status === 'completed' && session.planPending && session.planReady) approvePlan(session);
      return done;
    });
  }
  const chainFailed = (error) => {
    console.error(`Codex 검증 처리 실패: ${error.message}`);
    sessions.appendEvent(session, { kind: 'error', text: `Codex 검증 중 오류가 나 검증을 마치지 못했습니다: ${error.message}` }, handleSessionChange);
    sessions.settleTurn(session, handleSessionChange);
  };
  const reviewed = session.options?.codexReview && session.provider === TASK_WORKER && session.kind === 'single';
  // 체크리스트 단계 실행기: 계획 승인 지시를 항목별 턴으로 나눠 실행 (남은 항목이 없으면 평소 구현 턴)
  if (reviewed && session.options?.stepRunner && prompt === PLAN_APPROVED_PROMPT) {
    const steps = stepRunner.run(session);
    if (steps) return steps.catch(chainFailed).then(finish);
  }
  const runOptions = workerTurnOptions(session);
  if (!reviewed) {
    return sessions.runTurn(session, adapter, prompt, handleSessionChange, displayText, {}, { keepChecklist, runOptions }).then(finish);
  }
  return sessions.runTurn(session, adapter, prompt, handleSessionChange, displayText, {}, { holdOpen: true, keepChecklist, runOptions })
    .then((work) => runAutoChecks(session, work))
    .then((work) => verifyWithCodex(session, work))
    .catch(chainFailed)
    .then(finish);
}

// 수정 범위가 있는 하위 작업이 이번 지시에서 범위 밖 파일을 고쳤으면 안내 (막지는 못함. 겹치는 형제와 동시에 고쳤을 수 있음)
function warnOutOfScope(session) {
  const scope = scopeOf(session);
  if (!scope.length || !sessions.getSession(session.id)) return;
  const outside = changedFilesInLastTurn(session, { task: true }).filter((filePath) => outsideScope(session, scope, filePath));
  if (!outside.length) return;
  sessions.appendEvent(session, { kind: 'stage', text: `수정 범위(${scope.join(', ')}) 밖 파일을 고쳤습니다: ${outside.slice(0, 10).join(', ')}${outside.length > 10 ? ` 외 ${outside.length - 10}개` : ''}. 같은 폴더에서 동시에 실행된 다른 하위 작업과 겹쳤을 수 있으니 변경을 확인하세요` }, handleSessionChange);
}

// 지시가 끝난 뒤 기록만으로 하는 점검 (server/task-checks.js). 결과는 요약 필드로 화면 결과 탭 점검·목록 배지에 보임
// 지운 값은 null 로 둠 (화면이 요약을 이전 값 위에 합치므로). 질문으로 끝났으면 답한 뒤의 보고와 함께 판단하도록 건너뜀
function runTaskEndChecks(session, { turnStart, rereadBefore }) {
  if (!sessions.getSession(session.id) || session.kind !== 'single') return;
  const stage = (text) => sessions.appendEvent(session, { kind: 'stage', text }, handleSessionChange);
  const replaced = rereadReplacedCount(session.id) - rereadBefore;
  if (replaced > 0) stage(`같은 범위 재읽기 ${replaced}번을 '앞서 읽음' 안내로 바꿨습니다`);
  const workerResults = session.events.slice(turnStart).filter((event) => event.kind === 'result' && !event.source && typeof event.text === 'string');
  const last = workerResults.at(-1);
  // 계획 턴(승인 대기)은 최종 보고가 아니고 파일도 고치지 않음
  if (!last || endsWithQuestion(last.text) || session.options?.quick || session.planPending) return;
  // 최종 보고 길이 상한: 이번 지시의 작업 보고(지적 반영 보고 포함) 중 가장 긴 것
  if (session.reportLimit) {
    const longest = Math.max(...workerResults.map((event) => event.text.trim().length));
    const over = reportOverLimit(longest, session.reportLimit);
    session.reportLength = over ? { chars: longest, limit: session.reportLimit } : null;
    if (over) stage(`최종 보고가 ${longest}자로 이 목적의 상한 ${session.reportLimit}자를 넘었습니다`);
  }
  const changed = changedFilesInLastTurn(session, { task: true }).map((filePath) => relativeTo(session.cwd, filePath));
  // 안내서·지도 갱신 누락: 허브 폴더 작업만
  if (path.resolve(session.project ?? session.cwd) === HUB_DIR) {
    const gap = changed.length ? docsGapFor(session.cwd, changed) : null;
    session.docsGap = gap;
    if (gap) stage(`${docsGapText(gap)}. 기능·화면·동작이 바뀌었으면 해당 문서를 갱신하세요`);
  }
  // 테스트 없는 로직 변경: 읽기 전용은 고친 파일이 없음
  const untested = changed.length ? untestedLogic(changed, eventsOfLastTurn(session, { task: true }), session.autoChecks ?? []) : null;
  session.untestedLogic = untested;
  if (untested) stage(`테스트·확인 근거 없이 로직 파일 ${untested.count}개가 바뀌었습니다 (테스트 파일 변경·테스트/빌드 실행·허브 자동 확인 통과 없음): ${untested.files.slice(0, 5).join(', ')}${untested.count > 5 ? ' 외' : ''}`);
  sessions.publish(session, handleSessionChange, { touch: false });
}

// 작업 AI(Claude) 의 모든 턴(작업·자동 확인 반영·Codex 지적 반영)에 붙일 실행 옵션
// access 'full': 설정 skipPermissions 면 모든 도구를 승인 없이 사용 (계획 턴은 뒤에서 read-only 로 덮어씀)
// permissionPrompt: 사전 허용 안 된 도구(Bash 등)를 바로 거부하지 않고 화면에서 승인받음 (permissions.js)
// snapshotDir: 파일을 처음 고치기 직전 원본을 보관해 작업 단위 되돌리기 (snapshots.js)
// 읽기 전용 하위 작업은 설정과 무관하게 모든 턴을 read-only (병렬 실행의 전제라 승인으로도 풀지 않음)
function workerTurnOptions(session) {
  const options = workerAccessOptions(session);
  // 분리 실행(설정 detachedRuns): 작업 Claude 를 중계 밑에서 실행해 서버 재시작에도 끊기지 않게 (detached-run.js, reattachDetachedTurns)
  return session.provider === TASK_WORKER && readSettings().detachedRuns ? { ...options, detached: true } : options;
}
// 읽기 전용은 조사 작업 기본값(options.readOnly, 일반 작업)도 포함. rereadGuard: 이미 읽고 안 바뀐 범위를 다시 Read 하면 "앞서 읽음" 안내로 바꿈
// (scripts/reread-hook.js, 설정 rereadGuard 로 끔). 한 줄 질문 빠른 경로(options.quick)는 도구가 없어 아무것도 붙이지 않음
function workerAccessOptions(session) {
  if (session.provider !== TASK_WORKER || session.kind !== 'single' || session.options?.quick) return {};
  const settings = readSettings();
  const common = { ...(settings.rereadGuard !== false && { rereadGuard: rereadGuardOptions(session) }), ...lightAgentOptions(session, settings) };
  if (session.options?.readOnly) return { access: 'read-only', ...common };
  if (settings.skipPermissions !== false) {
    // 승인 없이 모두 사용해도 되돌리기 어려운 명령은 화면에서 확인 (scripts/danger-hook.js). 승인 방식일 때는 Bash 자체를 승인받으므로 불필요
    return { access: 'full', snapshot: snapshotOptions(session), ...(settings.dangerCommandGuard !== false && { dangerGuard: dangerGuardOptions(session) }), ...common };
  }
  return {
    ...(settings.permissionPrompts !== false && { permissionPrompt: permissionPromptOptions(session) }),
    snapshot: snapshotOptions(session),
    ...common,
  };
}

// 탐색 서브에이전트 가벼운 모델 고정 (설정 lightExploreSubagents, subagent-models.js): 작업 폴더·사용자 .claude/agents 의 읽기 전용·모델 미지정
// 정의를 haiku 로 같은 이름에 덮어씀. 매 턴 파일을 다시 읽어 설정·정의 변경이 다음 턴부터 반영. 허브 목적별 서브에이전트(runOptions.agents)는 그대로 함께 넘김
function lightAgentOptions(session, settings) {
  if (settings.lightExploreSubagents === false || session.runOptions?.noSubagents) return {};
  const own = session.runOptions?.agents ?? {};
  const light = lightModelAgents(session.cwd, { exclude: Object.keys(own) });
  return Object.keys(light).length ? { agents: { ...light, ...own } } : {};
}

function permissionPromptOptions(session) {
  return {
    name: permissions.PERMISSION_MCP_NAME,
    tool: permissions.PERMISSION_TOOL,
    server: {
      command: process.execPath,
      args: [permissions.PERMISSION_MCP_PATH],
      env: { AGENTHUB_PERMISSION_URL: `http://${HOST}:${PORT}`, AGENTHUB_PERMISSION_TOKEN: permissions.PERMISSION_TOKEN, AGENTHUB_SESSION_ID: session.id },
    },
  };
}

const snapshotOptions = (session) => ({ dir: snapshotDirOf(session.id), hook: SNAPSHOT_HOOK });
const DANGER_HOOK = fileURLToPath(new URL('../scripts/danger-hook.js', import.meta.url));
const dangerGuardOptions = (session) => ({ hook: DANGER_HOOK, url: `http://${HOST}:${PORT}`, token: permissions.PERMISSION_TOKEN, sessionId: session.id });
// 같은 범위 재읽기 대체: 세션마다 상태 파일 하나 (CLI 대화가 바뀌면 훅이 기록을 새로 시작, shared/reread.js)
const REREAD_HOOK = fileURLToPath(new URL('../scripts/reread-hook.js', import.meta.url));
const REREAD_DIR = path.join(DATA_DIR, 'reread');
const rereadGuardOptions = (session) => ({ hook: REREAD_HOOK, stateFile: path.join(REREAD_DIR, `${session.id}.json`) });
// 지금까지 "앞서 읽음" 으로 바꾼 횟수 (턴 끝 안내용)
function rereadReplacedCount(sessionId) {
  try {
    return Number(JSON.parse(fs.readFileSync(path.join(REREAD_DIR, `${sessionId}.json`), 'utf8')).replaced) || 0;
  } catch {
    return 0;
  }
}

// ── 도구 사용 승인 (permission-mcp.js ↔ 화면) ───────────────────
// 대기 중인 요청은 session.pendingPermissions 로 화면에 보임. '이 작업에서 계속 허용' 한 도구는 session.permissionAllow 에 남아 바로 허용
const syncPendingPermissions = (session) => {
  session.pendingPermissions = permissions.pendingFor(session.id).map(permissions.publicView);
  sessions.publish(session, handleSessionChange, { touch: false });
};
const checkPermissionToken = (req, res) => {
  if (req.get('X-AgentHub-Permission-Token') === permissions.PERMISSION_TOKEN) return true;
  res.status(403).json({ error: '권한 요청 토큰 불일치' });
  return false;
};

app.post('/api/permissions/request', (req, res) => {
  if (!checkPermissionToken(req, res)) return;
  const session = sessions.getSession(String(req.body?.sessionId ?? ''));
  const toolName = String(req.body?.toolName ?? '').slice(0, 200);
  const request = permissions.createRequest({ sessionId: session?.id ?? '', toolName, input: req.body?.input });
  if (!session || session.status !== 'running') {
    permissions.decide(request.id, 'deny', '실행 중인 작업이 아니라 거부했습니다');
  } else if (!isDangerTool(toolName) && (session.permissionAllow ?? []).includes(toolName)) {
    permissions.decide(request.id, 'allow');
    sessions.appendEvent(session, { kind: 'stage', text: `도구 사용 자동 허용 (이 작업에서 계속 허용): ${toolName} ${permissions.publicView(request).summary}`.trim() }, handleSessionChange);
  } else {
    sessions.appendEvent(session, { kind: 'stage', text: `도구 사용 승인 요청: ${toolName} ${permissions.publicView(request).summary}`.trim(), permissionRequest: request.id }, handleSessionChange);
    syncPendingPermissions(session);
    const { notify } = readSettings();
    if (notify?.url && notify.waiting) {
      sendNotification(notify, { title: `[승인 요청] ${session.title}`, body: `${toolName} ${permissions.publicView(request).summary}`.trim() }).catch(() => {});
    }
  }
  res.json({ id: request.id });
});

app.post('/api/permissions/:id/wait', async (req, res) => {
  if (!checkPermissionToken(req, res)) return;
  res.json(await permissions.waitDecision(req.params.id));
  // 시간이 지나 거부된 요청이 있으면 화면 목록도 정리
  const request = permissions.getRequest(req.params.id);
  const session = request && sessions.getSession(request.sessionId);
  if (session && request.decision && (session.pendingPermissions ?? []).some((item) => item.id === request.id)) syncPendingPermissions(session);
});

// 화면의 허용·거부. decision: allow | always(이 작업에서 이 도구 계속 허용) | deny, message: 거부 이유(Claude 에게 전달)
app.post('/api/sessions/:id/permissions/:requestId', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const request = permissions.getRequest(req.params.requestId);
  if (!request || request.sessionId !== session.id) return res.status(404).json({ error: '승인 요청 없음 (이미 처리됐거나 시간이 지남)' });
  const { decision } = req.body ?? {};
  if (!['allow', 'always', 'deny'].includes(decision)) return res.status(400).json({ error: '알 수 없는 결정' });
  if (decision === 'always' && isDangerTool(request.toolName)) return res.status(400).json({ error: '위험 명령은 계속 허용할 수 없음. 한 번씩 허용하세요' });
  const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 1000) : '';
  if (!permissions.decide(request.id, decision === 'deny' ? 'deny' : 'allow', decision === 'deny' ? (message || '사용자가 거부했습니다') : '')) {
    return res.status(409).json({ error: '이미 처리된 요청' });
  }
  if (decision === 'always') session.permissionAllow = [...new Set([...(session.permissionAllow ?? []), request.toolName])];
  const label = { allow: '허용', always: '허용 (이 작업에서 계속)', deny: '거부' }[decision];
  sessions.appendEvent(session, { kind: 'stage', text: `사용자: ${label} · ${request.toolName} ${permissions.publicView(request).summary}${decision === 'deny' && message ? ` — ${message}` : ''}`.trim() }, handleSessionChange);
  syncPendingPermissions(session);
  res.json(sessions.summarize(session));
});

// ── 턴 단위 저장점·작업 전으로 되돌리기 (snapshots.js) ───────────
// 저장점 이름: 턴이면 그 턴 사용자 지시(자동 확인·Codex 지적 반영 등 구분), 되돌림이면 그 stage 기록
function snapshotPointLabel(session, point) {
  const event = session.events[point.seq];
  const text = String(event?.text ?? '').replace(/\s+/g, ' ').trim();
  const short = text.length > 80 ? `${text.slice(0, 80)}…` : text;
  if (point.kind === 'legacy') return '턴 구분 전 변경 (2026-10-23 이전 기록)';
  if (point.kind === 'revert') return short || '되돌리기';
  const kind = event?.relayKind === 'check' ? '자동 확인 반영'
    : event?.relayKind === 'review' ? 'Codex 지적 반영'
      : event?.relayKind === 'step' ? '단계 실행' : '지시';
  return event?.relay && kind !== '지시' ? kind : `${kind}: ${short}`;
}
const snapshotView = (session) => {
  const { files, points } = snapshotState(session.id, session.cwd);
  return { files, points: points.map((point) => ({ ...point, label: snapshotPointLabel(session, point) })) };
};

app.get('/api/sessions/:id/snapshots', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  res.json(snapshotView(session));
});

// point: 'start'(작업 전, 기본) 또는 저장점 id(그 턴·되돌림이 끝난 상태로). keys: 되돌릴 파일 (생략하면 전부)
// 되돌리기 직전 내용도 보관해 이 되돌리기 자체가 새 저장점이 됨 (되돌리기 취소 = 그 앞 저장점으로)
app.post('/api/sessions/:id/snapshots/restore', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.status === 'running') return res.status(409).json({ error: '실행 중에는 되돌릴 수 없음. 먼저 중단하세요' });
  const keys = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : undefined;
  const point = typeof req.body?.point === 'string' && req.body.point ? req.body.point : START_POINT;
  const target = point === START_POINT ? null : snapshotView(session).points.find((candidate) => candidate.id === point);
  if (point !== START_POINT && !target) return res.status(404).json({ error: '저장점 없음' });
  // 되돌림 구간 이름 = 아래 stage 이벤트 순번 (같은 동기 흐름이라 그 사이 다른 이벤트가 끼지 않음)
  const seq = session.events.length;
  const result = restoreTo(session.id, { point, keys, seq });
  const count = result.restored.length + result.removed.length;
  if (count || result.failed.length) {
    const where = target ? `저장점 "${target.label}" 끝 상태로` : '작업 전으로';
    sessions.appendEvent(session, { kind: 'stage', text: `${where} 되돌리기: 파일 ${count}개 (복원 ${result.restored.length} · 삭제 ${result.removed.length}${result.failed.length ? ` · 실패 ${result.failed.length}` : ''})` }, handleSessionChange);
    sessions.publish(session, handleSessionChange, { touch: false });
  }
  res.json({ ...result, ...snapshotView(session) });
});

// ── 계획 턴 먼저 (options.planFirst, 자동 승인) ───────────────────────────────
// 하위 작업 병렬 계획·단계 실행기만 씀: 첫 지시(와 승인 전 답)는 파일을 고칠 수 없는 읽기 전용 턴으로 계획만 세우고,
// 질문 없이 끝나면 자동 승인해 구현. 질문으로 끝난 계획·옛 작업(사용자 승인형)만 '계획 승인' 을 기다림
const PLAN_GUIDE = '(계획 단계입니다. 이번 응답에서는 파일을 고치지 마세요(수정 도구가 막혀 있습니다). 필요한 코드만 읽고 진행 체크리스트로 작업 항목(대상 파일·완료 조건 포함)을 보고한 뒤, 최종 보고에 수정 방향·대상 파일·위험 요소·확인 방법을 정리하세요. 이 응답이 끝나면 이어서 구현합니다. 꼭 답이 필요할 때만 마지막 줄을 물음표로 끝내세요.)';
const PLAN_APPROVED_PROMPT = '계획을 승인합니다. 세운 계획과 체크리스트대로 구현하고 평소 형식으로 최종 보고하세요.';
function runPlanTurn(session, prompt, { displayText, keepChecklist }) {
  const adapter = adaptersById[session.provider];
  const runOptions = { ...workerTurnOptions(session), access: 'read-only' };
  return sessions.runTurn(session, adapter, `${prompt}\n\n${PLAN_GUIDE}`, handleSessionChange, displayText, {}, { holdOpen: true, keepChecklist, runOptions })
    .then((work) => {
      if (!work.held) return work;
      session.planReady = true;
      // 질문으로 끝나면 사용자 답을 기다림 (답을 보내면 계획을 다시 세우고 다시 자동 승인)
      const autoApprove = !endsWithQuestion(work.resultText);
      const text = autoApprove
        ? '계획을 세웠습니다. 자동 승인해 구현을 시작합니다 (같은 작업 공간에서 다른 구현이 진행 중이면 끝난 뒤 차례로)'
        : '계획이 질문으로 끝나 자동 승인하지 않았습니다. 답을 보내면 계획을 다시 세우고, 그대로 진행하려면 `계획 승인` 을 누르세요';
      sessions.appendEvent(session, { kind: 'stage', text, planReady: true }, handleSessionChange);
      sessions.settleTurn(session, handleSessionChange);
      return { status: session.status, resultText: work.resultText, autoApprove };
    });
}

// 계획 승인 → 구현 턴. 같은 작업 공간의 구현 등에 막히면 대기열에 넣어 차례를 기다림 (res 없으면 자동 승인)
const PLAN_APPROVED_TURN = { keepChecklist: true, displayText: '계획 승인: 이 계획대로 구현' };
function approvePlan(session, res) {
  if (queueIfCannotRun(session, res, PLAN_APPROVED_PROMPT, { ...PLAN_APPROVED_TURN, approvePlan: true })) return;
  delete session.planPending;
  delete session.planReady;
  runTaskTurn(session, PLAN_APPROVED_PROMPT, PLAN_APPROVED_TURN);
  // 시간 한도는 계획 턴이 끝날 때 풀리므로 구현에 다시 검 (startTimeLimit 은 실행 중일 때만 중단)
  startTimeLimit(session);
  res?.json(sessions.summarize(session));
}

app.post('/api/sessions/:id/plan/approve', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (!session.planPending) return res.status(409).json({ error: '승인할 계획이 없음' });
  if (session.status === 'running' || session.status === 'queued' || session.status === 'blocked') return res.status(409).json({ error: '계획을 세우는 중이거나 아직 시작 전' });
  approvePlan(session, res);
});

// ── 허브 자동 확인 (Codex 검증 전, auto-checks.js) ──────────────
// 이번 지시에서 고친 파일이 있으면 Unity 컴파일(.cs, 설정 autoCompileCheck)·테스트 명령(프로젝트 autoTest)을 허브가 직접 돌림
// 실패하면 결과를 Claude 에게 돌려 고치게 하고(최대 AUTO_CHECK_FIX_MAX 회) 다시 확인. 결과는 session.autoChecks 와 Codex 검증 요청에 실림
const AUTO_CHECK_FIX_MAX = 2;
async function autoCheckResults(session) {
  const changed = changedFilesInLastTurn(session, { task: true });
  if (!changed.length) return [];
  const settings = readSettings();
  const project = projectOfSession(session);
  const results = [];
  if (settings.autoCompileCheck !== false && touchesUnityScripts(session.cwd, changed)) results.push(await unityCompileCheck());
  if (project?.autoTest && project.testCommand?.trim()) results.push(await runTestCommand(session.cwd, project.testCommand.trim()));
  return results;
}

async function runAutoChecks(session, work) {
  if (!work.held || endsWithQuestion(work.resultText)) return work;
  const stage = (text) => sessions.appendEvent(session, { kind: 'stage', text }, handleSessionChange);
  // 지난 지시의 확인 결과가 이번 검증 요청에 섞이지 않게
  delete session.autoChecks;
  let current = work;
  const fixReports = [];
  for (let attempt = 0; ; attempt += 1) {
    const results = await autoCheckResults(session);
    if (session.status !== 'running') return { ...current, held: false };
    if (!results.length) break;
    session.autoChecks = results.map(({ name, ok, skipped, summary }) => ({ name, ok: Boolean(ok), skipped: Boolean(skipped), summary }));
    sessions.publish(session, handleSessionChange, { touch: false });
    stage(`자동 확인: ${results.map((result) => `${result.name} ${result.summary}`).join(' · ')}`);
    const failures = results.filter((result) => !result.ok && !result.skipped);
    if (!failures.length) break;
    if (attempt >= AUTO_CHECK_FIX_MAX) {
      stage(`자동 확인 실패가 ${AUTO_CHECK_FIX_MAX}번 고친 뒤에도 남아 Codex 검증으로 넘깁니다`);
      break;
    }
    const feedback = `[허브 자동 확인 실패]\n${failures.map((failure) => `### ${failure.name}: ${failure.summary}\n${failure.text ?? ''}`).join('\n\n')}`;
    const guide = '(허브가 작업 뒤 직접 돌린 확인이 실패했습니다. 원인을 찾아 고치고, 지적별로 무엇을 고쳤는지 짧게 보고하세요. 같은 형식(## 변경 사항·## 검증 결과·## 남은 문제)으로 쓰되 ## 남은 문제 는 작업 전체 기준으로 쓰세요. 고친 뒤 허브가 다시 확인합니다.)';
    current = await sessions.runTurn(session, adaptersById[session.provider], `${clipPeerMessage(feedback)}\n\n${guide}`, handleSessionChange, feedback,
      { relay: 'answer', relayKind: 'check', relayFrom: 'agenthub' }, { holdOpen: true, keepChecklist: true, runOptions: workerTurnOptions(session) });
    if (!current.held || endsWithQuestion(current.resultText)) return current;
    fixReports.push(current.resultText);
  }
  // Codex 감사는 처음 작업 보고를 기준으로 하고, 자동 확인 반영 보고는 뒤에 덧붙임
  return fixReports.length
    ? { ...current, resultText: [work.resultText, ...fixReports.map((text, index) => `(자동 확인 실패 반영 보고 ${index + 1})\n${text}`)].join('\n\n') }
    : current;
}

// ── 사용량 한도 실패 자동 재시도 (usage-guard.js) ───────────────
// 실패 턴이 한도 때문이면 리셋 시각에 같은 지시를 다시 보냄. 그 사이 사용자가 다시 실행하면 취소 (runTaskTurn 시작 때)
const autoRetryTimers = new Map();
function cancelAutoRetry(session) {
  clearTimeout(autoRetryTimers.get(session.id));
  autoRetryTimers.delete(session.id);
  if (session.autoRetry) delete session.autoRetry;
}

function scheduleLimitRetry(session, { prompt, displayText, keepChecklist, turnStart, attempt }) {
  if (session.status !== 'failed' || session.kind !== 'single' || !sessions.getSession(session.id)) return;
  if (readSettings().autoRetryOnLimit === false) return;
  const failure = limitFailure(session.events.slice(turnStart), newerUsage(usage.readClaudeUsage(), liveUsageByProvider.claude));
  if (!failure) return;
  if (attempt >= LIMIT_RETRY_MAX) {
    sessions.appendEvent(session, { kind: 'stage', text: `사용량 한도로 ${LIMIT_RETRY_MAX}번 다시 시도해도 실패해 자동 재시도를 멈췄습니다` }, handleSessionChange);
    return;
  }
  session.autoRetry = { at: failure.resetsAt, prompt, displayText, keepChecklist, attempt: attempt + 1, reason: failure.reason };
  sessions.appendEvent(session, { kind: 'stage', text: `사용량 한도로 실패했습니다. ${new Date(failure.resetsAt).toLocaleString('ko-KR', { hour12: false })} 에 자동으로 다시 시도합니다 (${attempt + 1}/${LIMIT_RETRY_MAX}). 다시 실행하거나 지시를 보내면 취소됩니다` }, handleSessionChange);
  sessions.publish(session, handleSessionChange, { touch: false });
  armAutoRetry(session);
}

function armAutoRetry(session) {
  clearTimeout(autoRetryTimers.get(session.id));
  const delay = Math.min(2 ** 31 - 1, Math.max(0, Date.parse(session.autoRetry.at) - Date.now()));
  autoRetryTimers.set(session.id, setTimeout(() => fireAutoRetry(session.id), delay));
}

const AUTO_RETRY_BUSY_DELAY_MS = 5 * 60_000;
function fireAutoRetry(sessionId) {
  autoRetryTimers.delete(sessionId);
  const session = sessions.getSession(sessionId);
  if (!session?.autoRetry) return;
  if (session.status !== 'failed') {
    delete session.autoRetry;
    return sessions.publish(session, handleSessionChange, { touch: false });
  }
  // 한도가 아직 안 풀렸거나(보류 중) 같은 프로젝트 작업이 실행 중이면 조금 뒤 다시
  const blocker = currentUsageHold() ? '사용량 한도 보류 중' : runBlocker(session, readSettings());
  if (blocker) {
    session.autoRetry.at = new Date(Date.now() + AUTO_RETRY_BUSY_DELAY_MS).toISOString();
    sessions.publish(session, handleSessionChange, { touch: false });
    return armAutoRetry(session);
  }
  const { prompt, displayText, keepChecklist, attempt } = session.autoRetry;
  sessions.appendEvent(session, { kind: 'stage', text: `사용량 한도 리셋 뒤 자동으로 다시 시도합니다 (${attempt}/${LIMIT_RETRY_MAX})` }, handleSessionChange);
  runTaskTurn(session, prompt, { displayText, keepChecklist, autoRetryAttempt: attempt });
}

// ── 서버 재시작 후 자동 이어하기 ─────────────────────────────────
// 재시작·비정상 종료로 중단된 작업(resumeAfterRestart)을 대기열에 다시 넣음. 오래된 중단(RESUME_MAX_AGE_MS 초과)은 이어하지 않음
const RESUME_MAX_AGE_MS = 6 * 60 * 60_000;
const RESUME_PROMPT = '서버 재시작으로 직전 실행이 중간에 끊겼습니다. 지금까지 한 작업(파일 상태)을 확인하고 남은 부분을 이어서 마친 뒤 평소 형식으로 최종 보고하세요. 이미 끝났다면 확인한 내용으로 최종 보고만 하세요.';
function resumeInterruptedTasks() {
  const enabled = readSettings().autoResume !== false;
  for (const summary of sessions.listSessions()) {
    const session = sessions.getSession(summary.id);
    if (!session.resumeAfterRestart) continue;
    delete session.resumeAfterRestart;
    const tooOld = Date.now() - Date.parse(session.updatedAt) > RESUME_MAX_AGE_MS;
    if (!enabled || session.kind !== 'single' || session.status !== 'stopped' || tooOld) {
      sessions.publish(session, handleSessionChange, { touch: false });
      continue;
    }
    // 대화 id 가 있으면 이어서, 없으면(시작 직후 끊김) 마지막 지시를 처음부터 다시
    const lastPrompt = session.events.findLast((event) => event.kind === 'user' && event.relay !== 'request' && !event.injected)?.text;
    session.launch = session.providerSessionId
      ? { prompt: RESUME_PROMPT, resume: true, displayText: '(서버 재시작으로 중단된 작업 이어하기)' }
      : { prompt: lastPrompt, resume: false };
    if (!session.launch.prompt) {
      delete session.launch;
      continue;
    }
    session.status = 'queued';
    sessions.appendEvent(session, { kind: 'stage', text: '서버 재시작으로 중단된 작업이라 대기열에 다시 넣었습니다 (자동 이어하기, 🛠 설정에서 끌 수 있음)' }, handleSessionChange);
    sessions.publish(session, handleSessionChange, { touch: false });
  }
}

// ── 실행 중 작업 살린 채 재시작 (설정 detachedRuns, server/detached-run.js) ──
// 재시작 전에 분리 실행하던 턴(session.detachedTurn)에 다시 붙어 출력을 이어 받음. 그 턴이 끝나면 원래 흐름 중 이어갈 수 있는 것만 함:
// 허브 대화 → afterHubTurn(주고받기·자동 검토), 계획 턴 → 계획 승인 대기(자동 승인 작업은 승인), 검증이 이어질 작업 턴(held) → 자동 확인 → Codex 검증
// 이전 서버 메모리에 있던 흐름(Codex 지적 반영 중이던 회차, 단계 실행의 남은 단계)은 잃으므로 검증은 처음 회차부터, 남은 단계는 이어 실행하지 않음
function reattachDetachedTurns() {
  const active = [];
  for (const summary of sessions.listSessions()) {
    const session = sessions.getSession(summary.id);
    const info = session?.detachedTurn;
    if (!info || session.status !== 'running') continue;
    const turn = sessions.reattachTurn(session, adaptersById[info.provider], handleSessionChange);
    if (!turn) {
      delete session.detachedTurn;
      session.status = 'stopped';
      if (session.kind === 'single') session.resumeAfterRestart = true;
      sessions.publish(session, handleSessionChange, { touch: false });
      continue;
    }
    active.push(info.dir);
    sessions.appendEvent(session, { kind: 'stage', text: '서버가 다시 켜져 실행 중이던 응답에 다시 붙었습니다 (분리 실행)' }, handleSessionChange);
    turn.then((result) => continueAfterReattach(session, info, result)).catch((error) => {
      console.error(`다시 붙은 실행 처리 실패: ${error.message}`);
      sessions.settleTurn(session, handleSessionChange);
    });
  }
  cleanupRuns(active);
}

async function continueAfterReattach(session, info, result) {
  if (session.kind === 'hub') return afterHubTurn(session, result);
  const stage = (text, extra) => sessions.appendEvent(session, { kind: 'stage', text, ...extra }, handleSessionChange);
  if (result.held && session.planPending) {
    session.planReady = true;
    const autoApprove = !endsWithQuestion(result.resultText);
    stage(autoApprove ? '계획을 세웠습니다. 자동 승인해 구현을 시작합니다' : '계획이 질문으로 끝나 자동 승인하지 않았습니다. 답을 보내거나 `계획 승인` 을 누르세요', { planReady: true });
    sessions.settleTurn(session, handleSessionChange);
    if (autoApprove) approvePlan(session);
  } else if (result.held && !info.review) {
    const steps = session.stepRun?.currentId;
    if (steps) session.stepRun = { ...session.stepRun, currentId: null };
    stage(`재시작 뒤 다시 붙은 응답이 끝나 자동 확인·Codex 검증을 이어서 합니다${steps ? ' (단계 실행의 남은 단계는 이어 실행하지 않으니 필요하면 지시를 보내세요)' : ''}`);
    try {
      await verifyWithCodex(session, await runAutoChecks(session, result));
    } catch (error) {
      console.error(`Codex 검증 처리 실패: ${error.message}`);
      sessions.settleTurn(session, handleSessionChange);
    }
  } else if (result.held) {
    sessions.settleTurn(session, handleSessionChange);
  }
  warnOutOfScope(session);
  // 턴 끝 기록 점검도 이어서 (재시작 전 시작 위치·재읽기 횟수는 몰라 이번 지시 시작부터 보고 재읽기 안내는 생략)
  runTaskEndChecks(session, { turnStart: Math.max(0, turnStartIndex(session, { task: true })), rereadBefore: rereadReplacedCount(session.id) });
  collectSubtaskProposals(session, result);
  setImmediate(() => awayMode.handleTurnEnd(session));
}

// 서버가 켜질 때 남아 있던 자동 재시도 예약을 다시 걺
function restoreAutoRetries() {
  for (const summary of sessions.listSessions()) {
    const session = sessions.getSession(summary.id);
    if (session.autoRetry && session.status === 'failed') armAutoRetry(session);
    else if (session.autoRetry) delete session.autoRetry;
  }
}

// 작업·수정 턴에서 받은 <agenthub-subtasks> 태그(마지막 것)를 검증 루프가 끝난 뒤 한 번 파싱해 부모 제안 목록에 저장
// Codex 검증 응답은 대상이 아님(sessions.js 가 작업 턴에서만 모음). 중단된 작업이면 버림
function collectSubtaskProposals(session, result) {
  const raw = sessions.takeSubtaskDraft(session.id);
  if (!raw || session.status === 'stopped' || !sessions.getSession(session.id)) return result;
  const stored = storeSubtaskProposals(session, raw);
  const text = stored.error
    ? `하위 작업 제안을 저장하지 못했습니다: ${stored.error}`
    : stored.added
      ? `하위 작업 제안 ${stored.added}개 저장 (승인 대기${stored.skipped ? `, 이미 받은 ${stored.skipped}개 건너뜀` : ''})`
      : `하위 작업 제안 ${stored.skipped}개가 모두 이미 받은 항목이라 건너뜀`;
  sessions.appendEvent(session, { kind: 'stage', text }, handleSessionChange);
  sessions.publish(session, handleSessionChange, { touch: false });
  if (stored.added && session.options?.autoSubtasks) {
    autoApproveSubtasks(session).catch((error) => console.error(`하위 작업 자동 승인 실패: ${error.message}`));
  }
  return result;
}

// 하위 작업 자동 승인 옵션(options.autoSubtasks): 저장한 제안을 선행 순서대로 모두 승인하고 결과를 stage 이벤트로 남김
async function autoApproveSubtasks(session) {
  const result = await approveAllProposals(session, createTaskSession);
  if (!sessions.getSession(session.id)) return;
  const failedText = result.failed?.length ? ` · 승인 못 함 ${result.failed.map((item) => `${item.title}(${item.error})`).join(', ')}` : '';
  const text = result.error ? `하위 작업 자동 승인 실패: ${result.error}` : `하위 작업 ${result.approved.length}개 자동 승인 (대기열 추가)${failedText}`;
  sessions.appendEvent(session, { kind: 'stage', text }, handleSessionChange);
  sessions.publish(session, handleSessionChange, { touch: false });
}

// 하위 작업 종합 보고 (설정 subtaskAutoReport): 부모의 하위 작업이 모두 끝나면(승인 대기 제안도 없을 때) 결과를 모아 부모에게 보내 종합 보고를 받음
// 이미 보고한 하위 작업(parent.subtaskReported)은 다시 보내지 않음. 부모를 사용자가 중단·완료 처리·보관했으면 보내지 않음
const TERMINAL_STATUSES = ['completed', 'failed', 'stopped', 'blocked'];
const SUBTASK_STATUS_LABELS = { completed: '완료', failed: '실패', stopped: '중단', blocked: '선행 실패' };
const SUBTASK_REPORT_RETRY_MS = 60_000;
function maybeReportSubtasks(parentId) {
  if (readSettings().subtaskAutoReport === false) return;
  const parent = sessions.getSession(parentId);
  if (!parent || parent.kind !== 'single' || parent.closed || parent.archived) return;
  if (!['completed', 'failed'].includes(parent.status)) return;
  const children = childrenOf(parentId).map((summary) => sessions.getSession(summary.id)).filter(Boolean);
  // 계획만 세우고 승인·답을 기다리는 자식(완료 + planPending)은 아직 끝나지 않음
  if (!children.length || children.some((child) => !TERMINAL_STATUSES.includes(child.status) || (child.status === 'completed' && child.planPending))) return;
  if ((parent.subtaskProposals ?? []).some((proposal) => proposal.status === 'pending')) return;
  const reported = new Set(parent.subtaskReported ?? []);
  const fresh = children.filter((child) => !reported.has(child.id));
  if (!fresh.length) return;
  // 동시 실행 한도 등으로 지금 못 돌리면 잠시 뒤 다시
  if (runBlocker(parent, readSettings()) || currentUsageHold()) {
    setTimeout(() => maybeReportSubtasks(parentId), SUBTASK_REPORT_RETRY_MS);
    return;
  }
  parent.subtaskReported = [...reported, ...fresh.map((child) => child.id)];
  const sections = fresh.map((child) => {
    const { result, files } = yulgang.taskDigest(child);
    const verdict = child.codexReview?.verdict === 'issues' ? ' · Codex 지적 남음' : '';
    return [`### ${child.title} — ${SUBTASK_STATUS_LABELS[child.status] ?? child.status}${verdict}`, clipText(result || '(보고 없음)', 800), files.length && `고친 파일: ${files.slice(0, 12).join(', ')}`].filter(Boolean).join('\n');
  });
  const prompt = `[하위 작업 결과]\n${sections.join('\n\n')}\n\n(하위 작업이 모두 끝났습니다. 결과를 확인해 처음 요청 기준으로 종합하세요. 빠졌거나 실패한 부분은 직접 마무리하거나 남은 문제로 적고, 평소 형식으로 최종 보고하세요.)`;
  sessions.appendEvent(parent, { kind: 'stage', text: `하위 작업 ${fresh.length}개가 모두 끝나 결과를 모아 종합 보고를 요청합니다 (🛠 설정에서 끌 수 있음)` }, handleSessionChange);
  // 보낸 것으로 먼저 기록해 중복 전송을 막음. 실패해도 이 지시가 마지막 지시라 '다시 시도'(한도 실패면 자동 재시도)가 같은 결과를 다시 보냄
  // (실패 때 기록을 되돌리면 부모의 실패 상태 변화가 곧바로 다시 보내기를 불러 실패가 반복될 수 있음)
  runTaskTurn(parent, prompt, { displayText: `[하위 작업 결과] ${fresh.map((child) => child.title).join(', ')}`, keepChecklist: true })
    .then(() => {
      if (sessions.getSession(parent.id) && parent.status === 'failed') {
        sessions.appendEvent(parent, { kind: 'stage', text: '하위 작업 종합 보고가 실패했습니다. `다시 시도` 를 누르면 같은 하위 작업 결과를 다시 보냅니다 (다른 지시를 먼저 보내면 자동으로 다시 보내지 않음)' }, handleSessionChange);
      }
    })
    .catch((error) => console.error(`하위 작업 종합 보고 실패: ${error.message}`));
}

// work: Claude 작업 턴의 결과. 정상 종료해 이어갈 때만 { held: true } (실패·중단이면 이미 최종 상태라 검증하지 않음)
async function verifyWithCodex(session, work) {
  if (!work.held) return work;
  const stage = (text, extra) => sessions.appendEvent(session, { kind: 'stage', text, ...extra }, handleSessionChange);
  const record = (round, verdict, text) => {
    session.codexReview = { round, maxRounds: TASK_REVIEW_MAX, verdict, text: clipPeerMessage(text ?? ''), at: new Date().toISOString() };
    sessions.publish(session, handleSessionChange, { touch: false });
  };
  if (!work.resultText?.trim()) {
    stage('작업 보고가 비어 있어 Codex 검증을 생략했습니다');
    return sessions.settleTurn(session, handleSessionChange);
  }
  if (endsWithQuestion(work.resultText)) {
    stage('사용자에게 질문하고 끝난 응답이라 Codex 검증을 미뤘습니다. 답한 뒤 응답의 수정과 함께 검증합니다', { reviewDeferred: true });
    return sessions.settleTurn(session, handleSessionChange);
  }
  // 1회차: 최종 보고·작업물 감사. 지적이 있으면 Claude 가 반영·반박한 뒤 2회차: 반영 여부만 확인하고 끝냄
  let current = work;
  let previousReview = null;
  for (let round = 1; round <= TASK_REVIEW_MAX; round += 1) {
    const confirming = previousReview !== null;
    const step = confirming ? 'Codex 반영 확인' : 'Codex 감사';
    const effort = reviewEffortOf(session, confirming);
    // 미뤘던 수정까지 이번 검증에 포함했다는 표시 (다음 턴이 더 거슬러 올라가지 않게)
    stage(`${step} 시작 (${round}/${TASK_REVIEW_MAX})${effort ? ` · 검증 강도 ${effort.effort} (${effort.reason})` : ''}`, round === 1 && { reviewDeferred: false });
    const request = confirming
      ? `${confirmRequest(session, previousReview, current.resultText)}\n\n${confirmGuide(adaptersById[session.provider].label)}`
      : `${taskReviewRequest(session, current.resultText)}\n\n${auditGuide(adaptersById[session.provider].label)}`;
    const review = await sessions.runTurn(session, codexAdapter, request, handleSessionChange, request,
      { relay: 'request', relayKind: 'review', relayFrom: session.provider },
      { review: true, holdOpen: true, runOptions: taskReviewRunOptions(session, effort?.effort) });
    // 사용자가 멈췄으면 그대로 끝냄 (검증 실패와 구분)
    if (!['running', 'completed'].includes(session.status)) return review;
    if (review.reviewFailed) {
      record(round, 'failed', review.resultText || 'Codex 검증을 실행하지 못했습니다');
      stage('Codex 검증을 실행하지 못했습니다 (작업 결과는 그대로입니다). Codex 로그인·설치를 확인하세요');
      break;
    }
    if (reviewPassed(review.resultText)) {
      record(round, 'pass', review.resultText);
      stage(`${step} 통과 (${round}/${TASK_REVIEW_MAX})`);
      break;
    }
    record(round, 'issues', review.resultText);
    // 지적마다 재현 방법을 받게 하고(auditGuide), 없는 지적은 낮은 신뢰로 표시해 작업 AI 가 먼저 사실 확인하게 함
    const findings = parseFindings(review.resultText);
    if (findings.findings.length) stage(`${step} 지적 ${findings.findings.length}개 · 재현 방법 ${findings.withRepro}개${findings.withoutRepro ? ` · 재현 방법 없음 ${findings.withoutRepro}개(낮은 신뢰)` : ''}`);
    // 검증 인용 확인: 지적이 가리킨 파일·줄·심볼이 실제로 있는지 허브가 확인 (server/citations.js). 화면 칩·작업 AI 안내에 씀
    const citations = checkCitations(review.resultText, [session.cwd, session.project, session.options?.unity && UNITY_PROJECT_DIR]);
    session.citationCheck = citations ? { round, ...citations, at: new Date().toISOString() } : null;
    sessions.publish(session, handleSessionChange, { touch: false });
    if (citations?.suspects.length) stage(`검증 인용 확인: 지적 ${citations.findings}개 중 ${citations.suspects.length}개가 없는 파일·줄·심볼을 가리킵니다 (헛지적 의심)`);
    if (confirming || round >= TASK_REVIEW_MAX) {
      stage('Codex 반영 확인에서 지적이 남았습니다. 검증을 마쳐 더 고치지 않았으니 남은 지적을 확인하세요');
      break;
    }
    const feedback = `[Codex 의 검토 피드백]\n${clipPeerMessage(review.resultText || '(답변 내용 없음)')}`;
    const guide = '(Codex 가 작업 결과물을 감사한 피드백입니다. 타당한 지적은 반영해 수정하고, 동의하지 않는 지적은 이유를 보고에 적으세요. 같은 형식(## 변경 사항·## 검증 결과·## 남은 문제)으로 보고하되, 처음 작업 보고는 결과 요약 본문에 그대로 남으니 이번 보고에는 지적별 반영·반박 내용을 적고 ## 남은 문제 는 작업 전체 기준으로 적으세요. Codex 는 이어서 반영 여부만 한 번 확인하고 검증을 마칩니다.)';
    const lowConfidence = lowConfidenceNote(findings);
    current = await sessions.runTurn(session, adaptersById[session.provider], [feedback, lowConfidence, citationNote(citations), guide].filter(Boolean).join('\n\n'), handleSessionChange, feedback,
      { relay: 'answer', relayKind: 'review', relayFrom: TASK_REVIEWER }, { holdOpen: true, keepChecklist: true, runOptions: workerTurnOptions(session) });
    if (!current.held) return current;
    // 지적 반영 중 사용자에게 묻고 멈췄으면 반영 확인 대신 미뤄, 답한 뒤의 보고와 함께 검증
    if (endsWithQuestion(current.resultText)) {
      stage('사용자에게 질문하고 끝난 응답이라 Codex 반영 확인을 미뤘습니다. 답한 뒤 응답의 수정과 함께 검증합니다', { reviewDeferred: true });
      break;
    }
    previousReview = review.resultText ?? '';
  }
  sessions.settleTurn(session, handleSessionChange);
}

// Codex 검증자에게 줄 요청: 사용자 요청 · 완료 조건 · Claude 의 작업 보고 · 변경 파일 · 변경 조각
const clipText = (text, maxChars) => (text.length > maxChars ? `${text.slice(0, maxChars)}\n...(이하 생략)` : text);
// 마지막 사용자 지시 + 그 실행 중 끼워 넣은 추가 지시 (검토자가 추가 지시로 바뀐 동작을 어긋남으로 보지 않게)
// 질문으로 검증을 미뤘으면 그 앞 지시부터 (답만으로는 원래 요청을 알 수 없으므로)
function lastUserRequest(session) {
  const start = turnStartIndex(session, { task: true });
  return session.events.slice(Math.max(start, 0)).filter((event) => event.kind === 'user' && !event.relay)
    .map((event) => (event.injected ? `(실행 중 추가 지시) ${event.text}` : event.text)).filter(Boolean).join('\n\n');
}
// 안내서·지도 갱신 누락 검사 (허브 폴더 작업·허브 대화 자동 검토): 빠졌으면 검토자에게 알려 필요한 갱신인지 판단하게 함 (task-checks.js)
function hubDocsNote(session, changedFiles) {
  if (!changedFiles.length || path.resolve(session.project ?? session.cwd) !== HUB_DIR) return '';
  const gap = docsGapFor(session.cwd, changedFiles.map((filePath) => relativeTo(session.cwd, filePath)));
  return gap ? `안내서·지도 점검 (허브가 확인): ${docsGapText(gap)}. 기능·화면·동작·구조가 바뀐 변경이면 문서 갱신 누락을 지적하세요.` : '';
}
function taskReviewRequest(session, resultText) {
  const userRequest = lastUserRequest(session);
  const changedFiles = changedFilesInLastTurn(session, { task: true });
  return [
    `사용자 요청:\n${clipText(userRequest, 1500)}`,
    session.completionCriteria && `완료 조건:\n${clipText(session.completionCriteria, 800)}`,
    `Claude 의 작업 보고:\n${clipText(resultText || '(보고 없음)', 3000)}`,
    changedFiles.length ? `변경한 파일:\n${changedFiles.map((filePath) => `- ${filePath}`).join('\n')}` : '변경한 파일: 없음 (파일을 고치지 않은 작업)',
    // 허브가 이미 돌린 확인은 다시 돌리지 않아도 되게 결과를 알려 줌
    changedFiles.length && session.autoChecks?.length && `허브 자동 확인 결과 (다시 실행하지 않아도 됨):\n${session.autoChecks.map((check) => `- ${check.name}: ${check.summary}`).join('\n')}`,
    hubDocsNote(session, changedFiles),
    // 이번 요청의 체크리스트 항목: Codex 가 항목별로 판정하면 화면의 항목에 확인 결과로 붙음 (sessions.js readChecklistReview)
    session.kind === 'single' && checklistReviewRequest((session.checklist ?? []).filter((item) => item.round === undefined || item.round === session.checklistRound)),
    editSnippets(session, REVIEW_SNIPPETS_MAX_CHARS, { task: true }),
  ].filter(Boolean).join('\n\n');
}

// Codex 감사 지침 (작업 검증·허브 자동 검토 공통, 사용자 요청 2026-10-22)
// 같은 요청을 다시 수행하지 않고, 작업자의 최종 보고·작업물에 적힌 주장과 근거만 감사
function auditGuide(workerLabel) {
  return `(${workerLabel} 의 최종 보고와 작업물을 감사하세요. 요청을 처음부터 다시 수행하거나 원본(첨부·기획서·코드 전체)을 다시 분석해 전수 대조하지 마세요. 보고의 핵심 주장과 근거(파일:위치·인용)를 골라 실제와 맞는지 확인하고, 코드 변경은 변경 조각과 그 주변에서 버그·회귀를 찾으세요(필요하면 빌드·테스트 실행). 누락은 확인하다 눈에 띈 명백한 것만 지적하세요. 직접 수정하지 말고 피드백만 하세요. 고칠 점이 없으면 첫 줄에는 "문제 없음" 네 글자만 쓰고 확인한 근거는 다음 줄부터 짧게 쓰세요. 고칠 점이 있으면 첫 줄에 "문제 없음" 을 쓰지 말고 ${REPRO_GUIDE} 답은 ${workerLabel} 에게 그대로 전달됩니다.)`;
}
// 지적에 재현 방법 의무화 (shared/review-findings.js parseFindings 가 읽는 형식). 재현 방법이 없는 지적은 화면·작업 AI 에게 낮은 신뢰로 표시
const REPRO_GUIDE = '지적마다 맨 앞에서 "- " 로 시작하는 목록 한 항목으로 파일:위치와 근거를 쓰고, 그 아래 줄에 "재현:" 으로 시작해 지적을 직접 확인할 방법(실행할 명령, 넣을 입력과 기대·실제 결과, 열어 볼 파일:줄 중 하나 이상)을 쓰세요. 재현 방법을 댈 수 없는 지적은 "재현: 없음" 으로 쓰세요(낮은 신뢰로 표시됩니다).';

// 반영 확인 지침: 새 감사 없이 지난 지적의 반영·반박만 판정하고 끝냄
function confirmGuide(workerLabel) {
  return `(지난 감사 지적을 ${workerLabel} 가 반영했는지 확인하는 마지막 단계입니다. 새로 감사하지 말고, 지난 지적 항목마다 반영됐는지(변경 조각과 파일의 해당 위치만 확인) 또는 반박이 타당한지만 판정하세요. 모두 해결됐으면 첫 줄에는 "문제 없음" 네 글자만 쓰세요. 남은 항목이 있으면 첫 줄에 "문제 없음" 을 쓰지 말고 남은 항목만 "- " 목록으로 짧게 쓰되, 항목마다 "재현:" 줄(지난 지적의 재현 방법 또는 "재현: 없음")을 남기세요. 이 답으로 검증을 마치고 사용자에게 넘깁니다.)`;
}

// 반영 확인 요청 본문: 지난 지적 · 반영 보고 · 이번 반영 턴의 변경 파일·조각 (마지막 입력이 피드백이라 그 뒤 기록만 봄)
// 재검증은 지난 검증 이후 바뀐 부분만: 처음 작업의 변경은 이미 감사했으므로 보내지 않고 다시 읽지 말라고 알림
function confirmRequest(session, previousReview, resultText) {
  const changedFiles = changedFilesInLastTurn(session);
  return [
    `지난 감사 지적:\n${clipText(previousReview || '(내용 없음)', 3000)}`,
    `${adaptersById[session.provider].label} 의 반영 보고:\n${clipText(resultText || '(보고 없음)', 3000)}`,
    changedFiles.length ? `지난 검증 이후 바꾼 파일:\n${changedFiles.map((filePath) => `- ${filePath}`).join('\n')}` : '지난 검증 이후 바꾼 파일: 없음 (보고로만 반영·반박)',
    editSnippets(session, REVIEW_SNIPPETS_MAX_CHARS, undefined, '지난 검증 이후 바뀐 부분'),
    '(위 파일·조각 밖의 변경은 지난 감사에서 이미 확인했습니다. 지적 항목과 관련된 위치만 확인하고 다른 파일·범위를 처음부터 다시 읽지 마세요.)',
  ].filter(Boolean).join('\n\n');
}

// 변경 위험도별 검증 effort (review-effort.js): 검증 강도를 고르지 않은 작업만. 이번 턴(1회차는 질문으로 미룬 턴 포함) 변경·자동 확인·위험 명령 기준
function reviewEffortOf(session, confirming) {
  if (!session.options?.reviewEffortAuto) return null;
  const turnEvents = eventsOfLastTurn(session, confirming ? undefined : { task: true });
  const sources = [{ label: session.provider, events: turnEvents }];
  const { files } = changes.addReviewPoints(changes.listEdits(sources, session.cwd).files, {
    sources,
    checklist: [],
    protectedPaths: projectOfSession(session)?.protectedPaths,
    cwd: session.cwd,
  });
  const dangerCommands = auditShellCommands(turnEvents).filter((item) => item.danger && !item.failed && !item.source).length;
  return reviewEffortFor({ files, autoChecks: session.autoChecks ?? [], dangerCommands, purpose: session.purpose, confirming });
}

// Codex 는 작업 AI 의 실행 옵션을 물려받지 않으므로 검증용 지시문·모델을 여기서 만듦
// 읽기 전용 하위 작업은 잠금 없이 병렬로 돌므로 검증도 read-only 샌드박스 (기본 workspace-write 면 검증자가 파일을 고칠 수 있음)
// effort: 변경 위험도로 정한 검증 강도(reviewEffortOf). 고른 Codex 모델 ID 는 그대로 두고 강도만 바꿈
function taskReviewRunOptions(session, effort = null) {
  const chosen = session.options?.models?.[TASK_REVIEWER];
  const { modelId } = codexAdapter.parseModel(chosen);
  const model = effort ? (modelId ? `${modelId}:${effort}` : effort) : chosen;
  return {
    ...(session.options?.readOnly && { access: 'read-only' }),
    appendSystemPrompt: [taskReviewInstructions(), projectInstructions(session.project ?? session.cwd)].filter(Boolean).join('\n\n'),
    ...(model && { model }),
    webSearch: false,
    ...(session.options?.noMcp && { codexNoMcp: true }),
  };
}

function taskReviewInstructions() {
  return [
    '당신은 다른 AI(Claude)가 끝낸 작업의 최종 보고와 작업물을 감사하는 일회성 감사자입니다. 이전 대화 맥락은 없습니다.',
    '같은 작업을 다시 하지 마세요. 요청에 담긴 사용자 요청·완료 조건·작업 보고·변경 조각을 바탕으로, 보고의 주장과 근거를 확인하는 데 필요한 파일·범위만 읽고 틀린 주장·버그·회귀를 찾으세요.',
    '파일을 직접 고치지 말고 피드백만 하세요. 답은 짧게, 문제는 파일:위치와 근거를 함께 쓰세요. 확인하지 못한 것(Unity 에디터 실행 등)은 "확인 못 함" 으로 구분해 적으세요.',
  ].join('\n');
}

function blockQueuedSession(session) {
  session.status = 'blocked';
  sessions.appendEvent(session, { kind: 'error', text: '선행 작업이 실패하거나 중단되어 시작하지 않았습니다. `지금 실행` 으로 무시하고 시작하거나 취소하세요.' }, handleSessionChange);
  sessions.publish(session, handleSessionChange);
}

const scheduler = createScheduler({ readSettings, start: startQueuedSession, block: blockQueuedSession, isPaused: () => Boolean(restartJob), isHeld: isQueueHeld });

// ── 자리 비움 · 단계 실행 · 페어 리뷰 · 자율 개선 루프 (away-mode.js, step-runner.js, pair-review.js, improve-loop.js) ──
const awayMode = createAwayMode({
  readSettings,
  listSessions: () => sessions.allSessions(),
  approvePlan: (session) => approvePlan(session),
  // 질문에 대한 자동 답은 체크리스트를 이어 쓰는 추가 지시. 막히면 대기열에서 차례를 기다림
  sendPrompt: (session, prompt, displayText) => {
    if (queueIfCannotRun(session, null, prompt, { displayText, keepChecklist: true })) return;
    runTaskTurn(session, prompt, { displayText, keepChecklist: true });
  },
  publish: (session) => sessions.publish(session, handleSessionChange, { touch: false }),
  stage: (session, text) => sessions.appendEvent(session, { kind: 'stage', text }, handleSessionChange),
});
const stepRunner = createStepRunner({
  sessions,
  adapterOf: (session) => adaptersById[session.provider],
  workerTurnOptions,
  runAutoChecks,
  verifyWithCodex,
  onChange: handleSessionChange,
});
const pairReview = createPairReview({
  codexAdapter,
  getSession: (id) => sessions.getSession(id),
  appendEvent: (session, event) => sessions.appendEvent(session, event, handleSessionChange),
  publish: (session) => sessions.publish(session, handleSessionChange, { touch: false }),
  injectMessage: (sessionId, text, extra) => sessions.injectMessage(sessionId, text, handleSessionChange, extra),
  requestOf: (session) => lastUserRequest(session),
  // 짧은 리뷰라 작업에 고른 Codex 모델을 쓰되 추론 강도는 low
  runOptionsOf: (session) => {
    const { modelId } = codexAdapter.parseModel(session.options?.models?.[TASK_REVIEWER]);
    return { model: modelId ? `${modelId}:low` : 'low', ...(session.options?.noMcp && { codexNoMcp: true }) };
  },
});
const improveLoop = createImproveLoop({ dataDir: DATA_DIR, hubDir: HUB_DIR });

// 실행 시간 한도: 처음 시작한 실행에만 적용. 넘기면 중단
function startTimeLimit(session) {
  const minutes = session.options?.timeLimitMinutes;
  if (!minutes) return;
  clearTimeout(timeLimitTimers.get(session.id));
  timeLimitTimers.set(session.id, setTimeout(() => {
    timeLimitTimers.delete(session.id);
    if (session.status !== 'running') return;
    sessions.appendEvent(session, { kind: 'error', text: `실행 시간 한도(${minutes}분)를 넘겨 중단했습니다.` }, handleSessionChange);
    sessions.stopSession(session.id, handleSessionChange);
  }, minutes * 60_000));
}

// 요약 제목이 오면 임시 제목 교체
async function applySummarizedTitle(session, prompt) {
  const temporaryTitle = session.title;
  const summarizedTitle = await summarizeTitle(prompt);
  // 요약을 기다리는 사이 사용자가 직접 바꾼 제목은 유지
  if (!summarizedTitle || session.title !== temporaryTitle) return;
  session.title = summarizedTitle;
  sessions.publish(session, handleSessionChange, { touch: false });
}

// ── 세션 관리 ───────────────────────────────────────────────────
// 제목 수정·고정·보관. 목록 순서가 바뀌지 않도록 updatedAt 은 유지
app.patch('/api/sessions/:id', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const { title, pinned, archived, category, purpose, completionCriteria, nextAction, unity } = req.body;
  for (const value of [completionCriteria, nextAction]) if (value !== undefined && (typeof value !== 'string' || value.length > 4000)) return res.status(400).json({ error: '작업 메모는 4000자 이내 문자열' });
  if (title !== undefined) {
    if (!title.trim()) return res.status(400).json({ error: '제목 비어 있음' });
    session.title = title.trim().slice(0, TITLE_MAX_CHARS);
  }
  // 분류만 바꿈. 이미 시작한 작업의 지시문·서브에이전트는 시작 때 값 그대로
  if (category !== undefined) {
    if (!yulgang.sanitizeCategories(readSettings().categories).some((candidate) => candidate.id === category)) return res.status(400).json({ error: '없는 분야' });
    session.category = category;
  }
  if (purpose !== undefined) session.purpose = yulgang.sanitizePurpose(purpose);
  // Unity 연동 켜기·끄기: 다음 실행부터 적용되도록 작업 안내·MCP 설정을 다시 만듦
  if (unity !== undefined && Boolean(unity) !== Boolean(session.options?.unity)) {
    if (session.hubTask || session.kind !== 'single') return res.status(400).json({ error: '일반 작업에서만 Unity 연동을 바꿀 수 있음' });
    if (session.status === 'running') return res.status(409).json({ error: '실행 중에는 바꿀 수 없음. 끝난 뒤 바꾸세요' });
    const guide = { ...session.guide, unity: Boolean(unity) };
    const noSubagents = Boolean(session.options?.noSubagents);
    const models = session.options?.models ?? {};
    const noMcp = Boolean(session.options?.noMcp);
    session.guide = guide;
    session.options = { ...session.options, unity: guide.unity };
    // 하위 작업은 worktree 를 소유하지 않아도 부모의 worktree 폴더에서 작업할 수 있어 원래 프로젝트 폴더와 다른지도 봄
    const codegraphDir = codegraphDirOf(session.cwd, Boolean(session.worktree) || Boolean(session.project && session.cwd !== session.project));
    session.runOptions = taskRunOptions({
      instructions: projectInstructions(session.project ?? session.cwd), guideOptions: yulgang.guideRunOptions({ ...guide, purpose: session.purpose ?? guide.purpose }, session.provider, { noSubagents, codegraph: Boolean(codegraphDir) }),
      models, provider: session.provider, noMcp, noSubagents, codegraphDir, readOnly: isReadOnlyTask(session) ? 'subtask' : Boolean(session.options?.readOnly) && 'investigate', scopePaths: scopeOf(session),
      mapsText: guide.mapNames ? mapsGuide(session.project ?? session.cwd, { names: guide.mapNames })?.text : '',
    });
  }
  // 조사 작업 읽기 전용 풀기: 일반 작업만, 다음 실행부터 수정 도구·Bash 사용 (읽기 전용 하위 작업은 병렬 실행의 전제라 풀 수 없음)
  if (req.body.readOnly === false && session.options?.readOnly) {
    if (session.parentId) return res.status(400).json({ error: '읽기 전용 하위 작업은 풀 수 없음' });
    if (session.status === 'running') return res.status(409).json({ error: '실행 중에는 바꿀 수 없음. 끝난 뒤 바꾸세요' });
    session.options = { ...session.options, readOnly: false };
    const prompt = session.runOptions?.appendSystemPrompt ?? '';
    session.runOptions = { ...session.runOptions, appendSystemPrompt: prompt.replace(INVESTIGATE_READ_ONLY_GUIDE, '이 작업은 읽기 전용 조사로 시작했지만 사용자가 쓰기를 허용해 이제 파일을 고칠 수 있습니다.') };
  }
  if (completionCriteria !== undefined) session.completionCriteria = completionCriteria.trim();
  if (nextAction !== undefined) session.nextAction = nextAction.trim();
  if (pinned !== undefined) session.pinned = Boolean(pinned);
  if (archived !== undefined) {
    if (archived && ['running', 'waiting', 'queued'].includes(session.status)) {
      return res.status(409).json({ error: '진행 중·확인 대기·대기 중인 작업은 보관할 수 없음' });
    }
    session.archived = Boolean(archived);
  }
  sessions.publish(session, handleSessionChange, { touch: false });
  res.json(sessions.summarize(session));
});

// 기록만 삭제. 독립 작업 공간(worktree)이 남아 있으면 폴더·브랜치는 지우지 않음
app.delete('/api/sessions/:id', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.status === 'running') return res.status(409).json({ error: '실행 중인 작업은 삭제할 수 없음. 먼저 중단' });
  const children = childrenOf(session.id);
  if (children.length) return res.status(409).json({ error: `하위 작업 ${children.length}개가 있어 삭제할 수 없음. 하위 작업을 먼저 삭제하세요` });
  for (const sessionId of sessions.deleteSession(session.id)) {
    removeSnapshots(sessionId);
    broadcast({ type: 'sessionDeleted', sessionId });
  }
  scheduler.tick();
  res.json({ deleted: true });
});

// 작업 AI 가 제안한 하위 작업(session.subtaskProposals) 승인: 대기열 자식 작업 생성 / 거절
app.post('/api/sessions/:id/subtasks/:key/approve', async (req, res) => {
  const parent = sessions.getSession(req.params.id);
  if (!parent) return res.status(404).json({ error: '세션 없음' });
  const result = await approveProposal(parent, req.params.key, createTaskSession);
  if (result.error) return res.status(result.status).json({ error: result.error });
  if (sessions.getSession(parent.id)) sessions.publish(parent, handleSessionChange, { touch: false });
  res.status(201).json({ child: sessions.summarize(result.child), parent: sessions.summarize(parent) });
});

// 대기 제안 모두 승인 (선행 순서대로). 일부가 막혀도 200 으로 { approved, failed, parent }
app.post('/api/sessions/:id/subtasks/approve-all', async (req, res) => {
  const parent = sessions.getSession(req.params.id);
  if (!parent) return res.status(404).json({ error: '세션 없음' });
  const result = await approveAllProposals(parent, createTaskSession);
  if (result.error) return res.status(result.status).json({ error: result.error });
  if (sessions.getSession(parent.id)) sessions.publish(parent, handleSessionChange, { touch: false });
  res.json({ approved: result.approved.map((child) => sessions.summarize(child)), failed: result.failed, parent: sessions.summarize(parent) });
});

app.post('/api/sessions/:id/subtasks/:key/reject', (req, res) => {
  const parent = sessions.getSession(req.params.id);
  if (!parent) return res.status(404).json({ error: '세션 없음' });
  const result = rejectProposal(parent, req.params.key);
  if (result.error) return res.status(result.status).json({ error: result.error });
  sessions.publish(parent, handleSessionChange, { touch: false });
  res.json(sessions.summarize(parent));
});

// 대기 중·선행 작업 실패로 멈춘 작업을 한도·선행 조건 무시하고 바로 시작
app.post('/api/sessions/:id/start-now', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.status !== 'queued' && session.status !== 'blocked') return res.status(409).json({ error: '대기 중인 작업이 아님' });
  session.status = 'queued';
  session.startNow = true;
  session.ignoreDependency = true;
  sessions.publish(session, handleSessionChange, { touch: false });
  scheduler.tick();
  res.json(sessions.summarize(session));
});

// 이미 만들어진 작업을 다시 실행하기 전에 동시 실행 한도·같은 프로젝트·같은 작업 공간 실행 여부 확인
// 막히면 지시를 launch(followUp)로 담아 대기열에 넣고 응답한 뒤 true. 조건이 풀리면 스케줄러가 startQueuedSession 으로 보냄
// 대기 취소하면 지시만 버리고 이전 상태로 돌아감 (sessions.stopSession). 작업 공간 정리 중이면 정리 뒤 실행할 폴더가 없을 수 있어 409
// res 없음: 서버가 스스로 보내는 지시(계획 자동 승인). 응답 대신 막힌 사유를 작업 기록에 남김
// approvePlan: 계획 승인으로 구현을 시작하므로 계획 단계(잠금 없음)가 아니라 구현으로 검사
function queueIfCannotRun(session, res, prompt, { displayText = prompt, keepChecklist = false, approvePlan = false } = {}) {
  const reason = runBlocker(session, readSettings(), { implementing: approvePlan });
  if (!reason) return false;
  if (isWorktreeClosing(session)) {
    if (res) res.status(409).json({ error: reason });
    else sessions.appendEvent(session, { kind: 'stage', text: `구현을 자동으로 시작하지 못했습니다: ${reason}` }, handleSessionChange);
    return true;
  }
  session.launch = { prompt, displayText, keepChecklist, approvePlan, followUp: true, previousStatus: session.status };
  session.status = 'queued';
  sessions.appendEvent(session, { kind: 'stage', text: `지금은 바로 실행할 수 없어 지시를 대기열에 넣었습니다. 막은 조건이 풀리면 자동으로 보냅니다 (${reason.split('. ')[0]})` }, handleSessionChange);
  sessions.publish(session, handleSessionChange);
  scheduler.tick();
  res?.json(sessions.summarize(session));
  return true;
}

// 실패·중단된 작업 재시도: 마지막 지시를 다시 보냄
app.post('/api/sessions/:id/retry', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (!['failed', 'stopped'].includes(session.status)) return res.status(409).json({ error: '재시도할 수 없는 상태' });
  // 시작도 못 하고 취소된 작업은 원래 요청으로 대기열에 다시 넣음. 한도·같은 프로젝트 조건은 스케줄러가 지킴
  // (한도를 무시하려면 대기 화면의 '지금 실행' 사용)
  if (session.launch) {
    session.status = 'queued';
    sessions.publish(session, handleSessionChange);
    scheduler.tick();
    return res.json(sessions.summarize(session));
  }
  // Codex 에게 보낸 검증 요청(relay: request)·실행 중 끼워 넣은 메시지(injected)는 다시 보낼 지시가 아님
  const lastPrompt = session.events.findLast((event) => event.kind === 'user' && event.relay !== 'request' && !event.injected)?.text;
  if (!lastPrompt) return res.status(400).json({ error: '다시 보낼 지시가 없음' });
  if (queueIfCannotRun(session, res, lastPrompt)) return;
  runTaskTurn(session, lastPrompt);
  res.json(sessions.summarize(session));
});

// 실패 원클릭 진단: haiku 가 마지막 지시 이후 기록을 읽고 원인 한 줄 + 다음 행동(retry|narrow|clarify) + 고쳐 보낼 지시를 제안 (server/failure-diagnosis.js)
// 결과는 session.failureDiagnosis 로 남기고, 다음 지시를 실행하면 runTaskTurn 이 지움
const diagnosingIds = new Set();
app.post('/api/sessions/:id/diagnose-failure', async (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (!['failed', 'stopped'].includes(session.status)) return res.status(409).json({ error: '실패·중단된 작업만 진단할 수 있음' });
  if (diagnosingIds.has(session.id)) return res.status(409).json({ error: '이미 진단 중' });
  diagnosingIds.add(session.id);
  // 진단하는 동안 다시 시도·새 지시로 다음 턴이 시작됐으면 결과가 지난 실패의 것이라 저장하지 않음
  const lastUserIndex = () => session.events.findLastIndex((event) => event.kind === 'user');
  const diagnosedTurn = lastUserIndex();
  try {
    const result = await diagnoseFailure({ title: session.title, status: session.status, events: session.events });
    if (result.error) return res.status(502).json({ error: `진단 실패: ${result.error}` });
    if (sessions.getSession(session.id) !== session || !['failed', 'stopped'].includes(session.status) || lastUserIndex() !== diagnosedTurn) {
      return res.status(409).json({ error: '진단하는 동안 작업이 다시 실행되어 결과를 버렸습니다' });
    }
    session.failureDiagnosis = { ...result.diagnosis, at: new Date().toISOString() };
    sessions.publish(session, handleSessionChange, { touch: false });
    res.json(sessions.summarize(session));
  } finally {
    diagnosingIds.delete(session.id);
  }
});

// 비용 상한에 걸린 작업: 상한을 바꾸고(0 이면 없앰) resume 이면 이어서 실행
// 시작도 못 하고 막힌 지시(budgetHit.refused)는 그 지시를 다시, 실행 중에 멈춘 경우는 이어하기 지시를 보냄
const BUDGET_RESUME_PROMPT = '비용 상한에 걸려 직전 실행이 중간에 멈췄습니다. 상한을 올렸으니 지금까지 한 작업(파일 상태)을 확인하고 남은 부분을 이어서 마친 뒤 평소 형식으로 최종 보고하세요.';
app.post('/api/sessions/:id/budget', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.kind !== 'single') return res.status(400).json({ error: '일반 작업만 비용 상한을 바꿀 수 있음' });
  if (['running', 'queued', 'preparing'].includes(session.status)) return res.status(409).json({ error: '실행·대기 중에는 바꿀 수 없음' });
  const budgetUsd = sanitizeBudget(req.body?.budgetUsd);
  if (budgetUsd > 0 && budgetUsd <= (session.totalCostUsd ?? 0)) return res.status(400).json({ error: `지금까지 쓴 $${(session.totalCostUsd ?? 0).toFixed(2)} 보다 큰 값이어야 함` });
  const hit = session.budgetHit;
  session.options = { ...session.options, budgetUsd: budgetUsd || undefined };
  session.budgetHit = null;
  sessions.appendEvent(session, { kind: 'stage', text: budgetUsd ? `사용자: 비용 상한을 $${budgetUsd} 로 바꿨습니다` : '사용자: 비용 상한을 없앴습니다' }, handleSessionChange);
  sessions.publish(session, handleSessionChange, { touch: false });
  if (!req.body?.resume) return res.json(sessions.summarize(session));
  const lastPrompt = session.events.findLast((event) => event.kind === 'user' && event.relay !== 'request' && !event.injected)?.text;
  const [prompt, displayText, keepChecklist] = hit?.refused || !session.providerSessionId
    ? [lastPrompt, lastPrompt, false]
    : [BUDGET_RESUME_PROMPT, '(비용 상한을 올리고 이어하기)', true];
  if (!prompt) return res.status(400).json({ error: '다시 보낼 지시가 없음' });
  if (queueIfCannotRun(session, res, prompt, { displayText, keepChecklist })) return;
  runTaskTurn(session, prompt, { displayText, keepChecklist });
  res.json(sessions.summarize(session));
});

// 결과를 확인한 작업을 완료 처리 → 목록의 '과거 기록'으로 이동 (closed)
// 끝난 단일 작업(완료·실패·중단·선행 실패)은 상태를 그대로 둠
const CLOSABLE_STATUSES = ['completed', 'failed', 'stopped', 'blocked'];
app.post('/api/sessions/:id/complete', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.kind !== 'single' || !CLOSABLE_STATUSES.includes(session.status)) {
    return res.status(409).json({ error: '실행이 끝난 작업만 완료 처리 가능' });
  }
  session.closed = true;
  if (session.held) session.held = null;
  sessions.publish(session, handleSessionChange, { touch: false });
  res.json(sessions.summarize(session));
  // 자율 개선 루프: 지금 바퀴의 결과를 사람이 완료 처리(승인)하면 루프가 켜져 있는 동안 다음 바퀴를 만듦
  const loop = improveLoop.read();
  if (loop.active && loop.sessionId === session.id && session.status === 'completed') {
    startImproveRound().catch((error) => console.error(`자율 개선 다음 바퀴를 만들지 못했습니다: ${error.message}`));
  }
});

// 체크리스트 직접 편집 (작업 패널·작업 화면): body.ops = [{ op: add|edit|status|move|remove, id?, parentId?, label?, acceptance?, detail?, status?, reason?, delta? }]
// 실행 중에도 가능. 고친 항목은 owner 'user' 로 남고, 다음 턴 안내의 '바뀐 항목'으로 작업 AI 에게 전달됨 (checklistSent 비교)
app.post('/api/sessions/:id/checklist', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.kind !== 'single' || session.options?.quick) return res.status(400).json({ error: '체크리스트를 쓰는 일반 작업만 편집 가능' });
  const previous = session.checklist ?? [];
  let next;
  try {
    next = applyUserOps(previous, req.body?.ops, { round: session.checklistRound });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  session.checklist = next;
  sessions.logChecklist(session, 'user', describeChanges(previous, next));
  sessions.publish(session, handleSessionChange, { touch: false });
  res.json(sessions.summarize(session));
});

// 완료 처리 취소: 과거 기록에서 '완료' 목록으로 되돌림
app.post('/api/sessions/:id/reopen', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  session.closed = false;
  sessions.publish(session, handleSessionChange, { touch: false });
  res.json(sessions.summarize(session));
});

// 보류 처리: 끝난 작업(응답 대기 포함)을 검토 목록에서 빼 두고 나중에 보류한 순서대로 이어서 함 (held = 보류 시각, 순서 기준)
// body.swapWith: 보류한 두 작업의 순서(보류 시각)를 맞바꿈. 다시 실행·완료 처리하면 보류가 풀림
app.post('/api/sessions/:id/hold', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const swapWith = req.body?.swapWith;
  if (swapWith) {
    const other = sessions.getSession(swapWith);
    if (!isHeld(session) || !other || !isHeld(other)) return res.status(409).json({ error: '보류한 작업끼리만 순서를 바꿀 수 있음' });
    [session.held, other.held] = [other.held, session.held];
    sessions.publish(other, handleSessionChange, { touch: false });
  } else {
    if (!canHold(session)) return res.status(409).json({ error: '실행이 끝난 작업만 보류 가능 (완료 처리·보관한 작업 제외)' });
    session.held = new Date().toISOString();
  }
  sessions.publish(session, handleSessionChange, { touch: false });
  res.json(sessions.summarize(session));
});

// 보류 해제: 다시 검토 목록으로 (null 로 보내야 화면 상태에서 지워짐)
app.post('/api/sessions/:id/unhold', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  session.held = null;
  sessions.publish(session, handleSessionChange, { touch: false });
  res.json(sessions.summarize(session));
});

// 독립 작업 공간 정리: merge(원래 브랜치에 병합) | discard(버리기)
app.post('/api/sessions/:id/worktree', async (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.worktree?.state !== 'active') return res.status(409).json({ error: '정리할 독립 작업 공간이 없음' });
  if (session.status === 'running') return res.status(409).json({ error: '실행 중에는 정리할 수 없음' });
  // 하위 작업은 부모의 작업 공간 폴더를 그대로 쓰므로, 대기·실행 중인 하위 작업이 있으면 폴더를 없애지 않음
  const activeChildren = activeChildrenOf(session.id);
  if (activeChildren.length) return res.status(409).json({ error: `대기·실행 중인 하위 작업 ${activeChildren.length}개가 이 작업 공간을 쓰고 있어 정리할 수 없음. 끝나거나 중단한 뒤 정리하세요` });
  // 이 작업 공간에서 갈라진 하위 작업 작업 공간이 남아 있으면 먼저 정리 (부모 폴더가 없어지면 자식을 병합할 곳이 사라짐)
  const branchedChildren = childrenOf(session.id).filter((child) => child.worktree?.state === 'active');
  if (branchedChildren.length) return res.status(409).json({ error: `하위 작업 ${branchedChildren.length}개의 독립 작업 공간이 남아 있음 ("${branchedChildren[0].title}" 등). 하위 작업 쪽에서 먼저 병합하거나 버리세요` });
  const { action } = req.body;
  if (!['merge', 'discard'].includes(action)) return res.status(400).json({ error: `알 수 없는 동작: ${action}` });
  // 병합·폐기를 기다리는 동안 새 하위 작업 생성·이 묶음의 실행·같은 정리 요청을 막음 (subtasks.js)
  if (!beginWorktreeClose(session.id)) return res.status(409).json({ error: '이미 작업 공간을 정리하는 중' });
  try {
    if (action === 'merge') {
      await mergeWorktree(session.worktree, session.title);
      session.worktree = { ...session.worktree, state: 'merged' };
      sessions.appendEvent(session, { kind: 'stage', text: `작업 공간을 ${session.worktree.baseBranch} 에 병합하고 정리했습니다` }, handleSessionChange);
    } else if (action === 'discard') {
      await removeWorktree(session.worktree);
      session.worktree = { ...session.worktree, state: 'discarded' };
      sessions.appendEvent(session, { kind: 'stage', text: '작업 공간의 변경을 버리고 정리했습니다' }, handleSessionChange);
    }
  } catch (error) {
    return res.status(409).json({ error: error.message });
  } finally {
    endWorktreeClose(session.id);
    // 정리 중이라 미뤄진 대기 작업(실패 시 같은 묶음)을 다시 살핌
    scheduler.tick();
  }
  sessions.publish(session, handleSessionChange);
  res.json(sessions.summarize(session));
});

// 프로젝트 설정은 원래 폴더 기준(독립 작업 공간이면 원래 저장소의 같은 하위 폴더. 부모 worktree 에서 일하는 하위 작업 포함)
function projectOfSession(session) {
  const owner = workspaceWorktreeOf(session);
  const projectCwd = owner ? path.join(owner.root, path.relative(owner.path, owner.cwd)) : session.cwd;
  const projects = readSettings().projects ?? {};
  const projectKey = Object.keys(projects).find((key) => path.resolve(key).toLowerCase() === path.resolve(projectCwd).toLowerCase());
  return projectKey ? projects[projectKey] : null;
}

// 커밋할 git 저장소 위치: 프로젝트의 'Git 커밋 경로'(상대 경로는 작업 폴더 기준). 없거나 독립 작업 공간이면 작업 폴더
function gitDirOf(session) {
  const gitPath = workspaceWorktreeOf(session) ? '' : projectOfSession(session)?.gitPath?.trim();
  return gitPath ? path.resolve(session.cwd, gitPath) : session.cwd;
}

// 결과 검토용: 이 작업에서 AI 가 고친 파일과 수정 내용 (작업 기록 기준, git 사용 안 함)
function sessionChanges(session) {
  const sources = [{ label: session.provider, events: session.events }];
  const { files } = changes.listEdits(sources, session.cwd);
  const project = projectOfSession(session);
  const result = changes.addReviewPoints(files, {
    sources,
    checklist: session.checklist,
    protectedPaths: project?.protectedPaths,
    testCommand: project?.testCommand,
    cwd: session.cwd,
  });
  // 범위 밖 수정 경고: 하위 작업의 수정 범위(options.paths) 밖 파일은 outOfScope (체크리스트 계획 밖은 addReviewPoints 의 unplanned)
  const scope = scopeOf(session);
  if (scope.length) {
    for (const file of result.files) if (outsideScope(session, scope, file.path)) file.flags.push('outOfScope');
  }
  result.review.scope = scope;
  return result;
}

// 작업 폴더 기준 상대 경로가 수정 범위 밖인지 ('..cache' 같은 이름은 부모 폴더가 아님)
function outsideScope(session, scope, filePath) {
  const relative = path.relative(session.cwd, path.resolve(session.cwd, filePath)).replace(/\\/g, '/');
  return relative === '..' || relative.startsWith('../') || path.isAbsolute(relative) || !inScope(scope, relative);
}

// git 상태(저장소·브랜치, 파일별 gitState)와 이 작업의 커밋 기록을 붙임. 실행 중에는 파일이 계속 바뀌므로 git 은 보지 않음
app.get('/api/sessions/:id/changes', async (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const result = sessionChanges(session);
  let git = null;
  if (session.status !== 'running') {
    try {
      const states = await gitStates(session.cwd, result.files, gitDirOf(session));
      if (states) {
        git = { branch: states.branch, root: states.root, subjects: states.subjects };
        result.files = result.files.map((file, index) => ({ ...file, gitState: states.files[index] }));
      }
    } catch {
      git = null;
    }
  }
  res.json({ ...result, git, commits: session.commits ?? [] });
});

// 줄 고르기의 '이 작업' 추정: 추가 줄은 작업 기준 blame 에서 이 작업이 주인인 줄, 지운 줄은 이 작업 수정 전(before)에만 있던 줄과 같은 글
function mineMatcher(session, shownPath) {
  const absolute = path.resolve(session.cwd, shownPath);
  const options = { worktreeOf: workspaceWorktreeOf };
  const blame = blameFile(sessions.allSessions(), absolute, options);
  const owned = new Set();
  if (!blame.error) blame.lineOwners.forEach((owner, line) => { if (owner >= 0 && blame.owners[owner].sessionId === session.id) owned.add(line); });
  const removed = new Set();
  for (const edit of editsForFile([session], absolute, options)) {
    const kept = new Set(edit.after.split('\n').map((line) => line.trim()));
    for (const line of edit.before.split('\n')) if (line.trim() && !kept.has(line.trim())) removed.add(line.trim());
  }
  return (line) => (line.sign === '+' ? owned.has(line.new - 1) : removed.has(line.text.trim()));
}

// 줄 고르기 (server/commit.js fileHunks): 이 작업의 변경 파일 하나의 git diff 조각과 줄마다 이 작업 것으로 보이는지(mine)
app.get('/api/sessions/:id/hunks', async (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.kind === 'hub') return res.status(409).json({ error: '허브 대화는 커밋할 수 없음' });
  if (session.status === 'running') return res.status(409).json({ error: '실행 중에는 줄을 고를 수 없음' });
  const shown = String(req.query.path ?? '').trim().toLowerCase();
  const file = sessionChanges(session).files.find((entry) => entry.path.toLowerCase() === shown);
  if (!file) return res.status(404).json({ error: '이 작업의 변경 파일이 아님' });
  try {
    res.json({ path: file.path, hunks: await fileHunks(session.cwd, file.path, gitDirOf(session), { isMine: mineMatcher(session, file.path) }) });
  } catch (error) {
    res.status(409).json({ error: error.message });
  }
});

// 변경 파일 탭의 선택 커밋: 이 작업이 고친 파일(files, 생략하면 전부)만 커밋. 목록에 없는 경로는 받지 않음
app.post('/api/sessions/:id/commit', async (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.kind === 'hub') return res.status(409).json({ error: '허브 대화는 커밋할 수 없음' });
  if (session.status === 'running') return res.status(409).json({ error: '실행 중에는 커밋할 수 없음' });
  const message = String(req.body.message ?? '').trim();
  if (!message) return res.status(400).json({ error: '커밋 메시지가 비어 있음' });
  const all = sessionChanges(session).files;
  const wanted = Array.isArray(req.body.files) ? new Set(req.body.files.map((file) => String(file).toLowerCase())) : null;
  const selected = wanted ? all.filter((file) => wanted.has(file.path.toLowerCase())) : all;
  if (!selected.length) return res.status(400).json({ error: '커밋할 파일이 없음' });
  // parts: { 표시 경로: [{ id: 조각 id, lines: [조각 안 줄 번호] }] } → 그 파일은 고른 줄만 커밋 (GET /hunks 로 받은 조각 기준)
  const parts = {};
  for (const [key, picks] of Object.entries(req.body.parts && typeof req.body.parts === 'object' ? req.body.parts : {})) {
    if (!Array.isArray(picks)) continue;
    parts[key.toLowerCase()] = picks.map((pick) => ({ id: String(pick?.id ?? ''), lines: Array.isArray(pick?.lines) ? pick.lines.map(Number).filter(Number.isInteger) : [] }));
  }
  try {
    const result = await commitFiles(session.cwd, selected, message, gitDirOf(session), parts);
    session.commits = [...(session.commits ?? []), { hash: result.hash, branch: result.branch, message, files: result.files, partialFiles: result.partialFiles, metaFiles: result.metaFiles, at: new Date().toISOString() }];
    const partialNote = result.partialFiles.length ? ` (줄 골라 ${result.partialFiles.length}개)` : '';
    sessions.appendEvent(session, { kind: 'stage', text: `커밋 ${result.hash} (${result.branch}): 파일 ${result.files.length}개${partialNote} · ${message.split('\n')[0]}` }, handleSessionChange);
    sessions.publish(session, handleSessionChange, { touch: false });
    res.json(result);
  } catch (error) {
    res.status(409).json({ error: error.message });
  }
});

app.post('/api/sessions/:id/messages', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.status === 'running') return res.status(409).json({ error: '실행 중인 세션' });
  if (session.status === 'queued' || session.status === 'blocked') return res.status(409).json({ error: '아직 시작하지 않은 작업. 시작 후 보내주세요' });
  const prompt = req.body.prompt?.trim();
  if (!prompt) return res.status(400).json({ error: '내용 비어 있음' });
  // 허브 대화는 프로젝트 작업이 아니라 한도에서 제외. 그 외 추가 지시는 실행 전에 한도·같은 프로젝트 확인, 막히면 대기열로
  if (session.kind !== 'hub' && queueIfCannotRun(session, res, prompt)) return;

  if (session.kind === 'hub') {
    if (relayBySessionId.has(session.id)) return res.status(409).json({ error: '다른 AI 와 주고받는 중. 끝난 뒤 보내거나 멈추세요' });
    titleHubSession(session, prompt);
    runHubTurn(session, withPeerStatus(session, prompt), prompt);
  } else {
    runTaskTurn(session, prompt);
  }
  res.json(sessions.summarize(session));
});

// 실행 중인 턴에 메시지를 바로 끼워 넣음 (대기열 대신). 지원하지 않거나 응답이 이미 끝나 가면 409 → 화면이 대기열로 돌림
app.post('/api/sessions/:id/inject', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  const prompt = req.body.prompt?.trim();
  if (!prompt) return res.status(400).json({ error: '내용 비어 있음' });
  if (!sessions.injectMessage(session.id, prompt, handleSessionChange)) return res.status(409).json({ error: '지금 실행에는 바로 반영할 수 없음' });
  // 찌르기·추가 지시를 보냈으면 헛돌기 경고는 내림 (같은 원인으로 다시 띄우지 않음, checkStalls)
  if (session.stall) {
    session.stall = null;
    sessions.publish(session, handleSessionChange, { touch: false });
  }
  res.json(sessions.summarize(session));
});

// ── 헛돌기 감지 (server/stall.js) ───────────────────────────────
// 실행 중인 일반 작업을 주기적으로 점검해 같은 도구 호출·같은 오류 반복, 설정 stallMinutes 동안 진척 없음을 찾음
// 찾으면 session.stall { kind, text, at } (화면 배너: 찌르기·중단) + 단계 기록 + 휴대폰 알림(대기 알림을 켰을 때). 같은 원인은 한 번만
// 진척: 이번 턴의 파일 수정, 체크리스트 변화, 실행 중 끼워 넣은 메시지(찌르기). 지운 값은 null 로 둠 (화면은 요약을 이전 값 위에 덮어 합침)
const STALL_CHECK_MS = 30_000;
const stallStates = new Map();
function checkStalls() {
  const settings = readSettings();
  const idleMs = (settings.stallMinutes ?? 15) * 60_000;
  const now = Date.now();
  for (const summary of sessions.listSessions()) {
    const session = sessions.getSession(summary.id);
    if (!session) continue;
    if (session.status !== 'running' || session.kind !== 'single') {
      stallStates.delete(session.id);
      if (session.stall) {
        session.stall = null;
        sessions.publish(session, handleSessionChange, { touch: false });
      }
      continue;
    }
    const start = session.events.findLastIndex((event) => event.kind === 'user' && !event.injected);
    const turnStart = session.events[start];
    const turnEvents = session.events.slice(start + 1);
    const checklistSig = JSON.stringify((session.checklist ?? []).map((item) => [item.id, item.status, (item.steps ?? []).map((step) => step.status)]));
    let state = stallStates.get(session.id);
    if (!state || state.turnStart !== start) state = { turnStart: start, checklistSig, checklistAt: now, flagged: null };
    else if (state.checklistSig !== checklistSig) Object.assign(state, { checklistSig, checklistAt: now });
    stallStates.set(session.id, state);
    const lastEdit = turnEvents.findLast((event) => event.kind === 'tool' && !event.source && changes.editsOfEvent(event).length > 0);
    const lastPoke = turnEvents.findLast((event) => event.kind === 'user' && event.injected);
    const progressAt = Math.max(Date.parse(turnStart?.at ?? '') || now, Date.parse(lastEdit?.at ?? '') || 0, Date.parse(lastPoke?.at ?? '') || 0, state.checklistAt);
    // Codex 검증 턴은 파일을 고치지 않는 게 정상이라 시간 기준을 쓰지 않음 (검증 기록은 source 가 있어 반복 판정에서도 빠짐)
    const stall = detectStall(turnEvents, { now, progressAt, idleMs: turnStart?.relay === 'request' ? 0 : idleMs });
    if (!stall || state.flagged === stall.signature) {
      if (!stall && session.stall) {
        session.stall = null;
        sessions.publish(session, handleSessionChange, { touch: false });
      }
      continue;
    }
    state.flagged = stall.signature;
    session.stall = { kind: stall.kind, text: stall.text, at: new Date(now).toISOString() };
    sessions.appendEvent(session, { kind: 'stage', text: `헛돌기 감지: ${stall.text}. 찌르기로 방향을 바꾸거나 중단하세요` }, handleSessionChange);
    sessions.publish(session, handleSessionChange, { touch: false });
    if (settings.notify?.url && settings.notify.waiting) {
      sendNotification(settings.notify, { title: `[헛돌기] ${session.title}`, body: stall.text }).catch(() => {});
    }
  }
}

// 허브 AI 끼리 주고받는 중이면 대기 중인 쪽에서 멈춰도 상대 실행까지 함께 중단
app.post('/api/sessions/:id/stop', (req, res) => {
  const relay = relayBySessionId.get(req.params.id);
  let stopped = sessions.stopSession(req.params.id, handleSessionChange);
  pairReview.cancel(req.params.id);
  if (relay) {
    for (const sessionId of [relay.requesterId, relay.responderId]) {
      if (sessionId) stopped = sessions.stopSession(sessionId, handleSessionChange) || stopped;
    }
    endRelay(relay, '사용자가 주고받기를 멈췄습니다');
    stopped = true;
  }
  res.json({ stopped });
});

// 보정 후보로 표시된 예전 기록의 비용을 누적값 기준으로 다시 계산. 사용자가 직접 눌렀을 때만
app.post('/api/sessions/:id/recalculate-cost', (req, res) => {
  const session = sessions.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: '세션 없음' });
  if (session.costRecalcCandidate && session.status !== 'running') {
    sessions.recalculateCumulativeCost(session);
    sessions.publish(session, handleSessionChange, { touch: false });
  }
  res.json(sessions.summarize(session));
});

// ── 허브 관리 대화 ──────────────────────────────────────────────
// AI 별로 허브 폴더에서 이어가는 현재 대화 하나씩. 새 대화를 시작하면 이전 대화는 retired 로 남김
const findHubSession = (provider) => sessions.listSessions().find((session) => session.kind === 'hub' && session.provider === provider && !session.retired);

// 현재 대화를 지난 대화로 돌리고, 빈 새 대화를 바로 만들어 대화 화면에서 이어 보낼 수 있게 함
// 두 AI 가 서로 맥락을 주고받으므로 한쪽만 새로 시작하지 않고 Claude·Codex 를 함께 새 대화로 돌림
// 아직 메시지가 없는 현재 대화는 보관하지 않고 그대로 씀 (빈 지난 대화가 쌓이지 않게)
app.post('/api/hub/:provider/reset', (req, res) => {
  if (!adaptersById[req.params.provider]) return res.status(400).json({ error: `지원하지 않는 AI: ${req.params.provider}` });
  // 응답·주고받기 중인 대화도 지난 대화로 돌릴 뿐 멈추지 않음: 세션 id 기준으로 계속 실행돼 새 대화와 병렬로 진행됨
  const currents = Object.keys(adaptersById).map(findHubSession).filter(Boolean);
  const hasUserMessage = (session) => session.events.some((event) => event.kind === 'user');
  const targets = currents.map((current) => sessions.getSession(current.id)).filter(hasUserMessage);
  resetHubSessions(targets);
  res.json({ reset: true });
});

// 메시지가 있던 현재 대화를 지난 대화로 돌리고 빈 새 대화를 만듦
function resetHubSessions(targets) {
  const previousConversationId = targets.find((session) => session.hubConversationId)?.hubConversationId ?? randomUUID();
  for (const session of targets) {
    session.hubConversationId = previousConversationId;
    session.retired = true;
    sessions.publish(session, handleSessionChange, { touch: false });
  }
  const hubConversationId = randomUUID();
  for (const provider of Object.keys(adaptersById)) {
    const existing = findHubSession(provider);
    const session = existing ? sessions.getSession(existing.id) : createHubSession(provider, { status: 'completed' });
    session.hubConversationId = hubConversationId;
    sessions.publish(session, handleSessionChange);
  }
}

app.get('/api/hub', (req, res) => {
  res.json(Object.fromEntries(Object.keys(adaptersById).map((provider) => [provider, findHubSession(provider) ?? null])));
});

// 첫 메시지 때 세션 생성. 이후 메시지는 /api/sessions/:id/messages 경유
app.post('/api/hub/:provider', (req, res) => {
  const adapter = adaptersById[req.params.provider];
  if (!adapter) return res.status(400).json({ error: `지원하지 않는 AI: ${req.params.provider}` });
  const prompt = req.body.prompt?.trim();
  if (!prompt) return res.status(400).json({ error: '내용 비어 있음' });
  if (findHubSession(adapter.id)) return res.status(409).json({ error: '이미 대화가 있음' });

  const session = createHubSession(adapter.id);
  titleHubSession(session, prompt);
  runHubTurn(session, withPeerStatus(session, prompt), prompt);
  res.status(201).json(sessions.summarize(session));
});

// status: 'completed' 면 메시지 없이 만들어 두는 빈 대화 (새 대화 버튼). 첫 메시지는 /api/sessions/:id/messages 로 보냄
// conversationId: 이미 지난 대화가 된 상대의 묶음에 붙는 지난 대화로 만들 때 (현재 대화·묶음은 건드리지 않음)
function createHubSession(provider, { status, conversationId } = {}) {
  const peerSummary = conversationId ? null : sessions.listSessions().find((session) => session.kind === 'hub' && !session.retired && session.provider !== provider);
  const hubConversationId = conversationId ?? peerSummary?.hubConversationId ?? randomUUID();
  if (peerSummary && !peerSummary.hubConversationId) {
    const peer = sessions.getSession(peerSummary.id);
    peer.hubConversationId = hubConversationId;
    sessions.publish(peer, handleSessionChange, { touch: false });
  }
  const session = sessions.createSession({
    kind: 'hub',
    provider,
    cwd: HUB_DIR,
    title: `허브 관리 대화 · ${adaptersById[provider].label}`,
    runOptions: { appendSystemPrompt: hubInstructions(provider) },
    status,
  });
  session.hubConversationId = hubConversationId;
  if (conversationId) session.retired = true;
  return session;
}

// 첫 메시지를 지난 대화 목록에 보일 한 문장 제목으로 (기본 제목일 때만, 요약은 뒤늦게 교체)
function titleHubSession(session, prompt) {
  if (session.title !== `허브 관리 대화 · ${adaptersById[session.provider].label}`) return;
  session.title = fallbackTitle(prompt);
  if (readSettings().autoTitle !== false && needsSummary(prompt)) applySummarizedTitle(session, prompt);
}

const peerProviderOf =(provider) => Object.keys(adaptersById).find((candidate) => candidate !== provider);

// 사용자 메시지에 상대 AI 의 현재 상태를 덧붙여, 상대가 작업 중일 때 같은 파일을 동시에 고치지 않게 함
function withPeerStatus(session, prompt) {
  // 지난 대화로 넘어가 계속 실행 중인 상대 대화도 포함
  const peerProvider = peerProviderOf(session.provider);
  const peer = sessions.listSessions().find((candidate) => candidate.kind === 'hub' && candidate.provider === peerProvider && candidate.status === 'running');
  if (!peer) return prompt;
  return `${prompt}\n\n(참고: 지금 ${adaptersById[peer.provider].label} 도 이 폴더에서 다른 요청을 처리하는 중입니다. 같은 파일을 고쳐야 하면 먼저 다시 읽고, 겹칠 것 같으면 peer 블록으로 조율하세요.)`;
}

// ── 허브 AI 간 주고받기 ─────────────────────────────────────────
// 요청한 쪽(requester)의 답변 끝에 peer 블록이 있으면 상대(responder)에게 전달하고,
// 상대의 답은 무조건 요청한 쪽으로 돌려줌. 요청한 쪽이 블록 없이 답하면 끝
// relay: { requesterId, responderId, hops } 를 두 세션 id 모두로 찾을 수 있게 보관
const relayBySessionId = new Map();

function setRelayState(relay) {
  for (const sessionId of [relay.requesterId, relay.responderId]) {
    const session = sessionId && sessions.getSession(sessionId);
    if (!session) continue;
    relayBySessionId.set(sessionId, relay);
    session.relay = { hops: relay.hops, maxHops: HUB_RELAY_MAX_HOPS, waitingFor: relay.responderId === sessionId ? null : sessions.getSession(relay.responderId)?.provider ?? null };
    sessions.publish(session, handleSessionChange, { touch: false });
  }
}

function endRelay(relay, note) {
  for (const sessionId of new Set([relay.requesterId, relay.responderId, ...(relay.participants ?? [])])) {
    if (!sessionId || relayBySessionId.get(sessionId) !== relay) continue;
    relayBySessionId.delete(sessionId);
    const session = sessions.getSession(sessionId);
    if (!session) continue;
    delete session.relay;
    sessions.publish(session, handleSessionChange, { touch: false });
  }
  const requester = sessions.getSession(relay.requesterId);
  if (note && requester) sessions.appendEvent(requester, { kind: 'stage', text: note }, handleSessionChange);
}

// 지시문·모델은 매 턴 최신 설정으로 갱신 (Claude 는 이어하기에도 적용, Codex 지시문은 첫 턴에만 전달됨)
// turnOptions: sessions.runTurn 의 { fresh, runOptions } (자동 검토는 맥락 없는 일회성 대화로 실행)
function hubRunOptions(session) {
  return {
    ...session.runOptions,
    appendSystemPrompt: hubInstructions(session.provider),
    model: readSettings().hubModels?.[session.provider] || undefined,
    // 허브 대화에는 사용자 전역 MCP(메일·문서 등) 도구가 필요 없어 도구 정의를 싣지 않음 (Claude)
    noMcp: true,
    // 대신 코드그래프 MCP(색인이 있을 때)와 지도 점검 명령만 더함 (Claude, server/codegraph.js)
    ...(session.provider === 'claude' && hubCodeToolOptions(HUB_DIR)),
    // 같은 범위 재읽기 대체 (허브 대화 Claude. 허브 관리 작업은 workerTurnOptions 가 붙임)
    ...(session.provider === 'claude' && session.id && readSettings().rereadGuard !== false && { rereadGuard: rereadGuardOptions(session) }),
    // 허브 Claude 가 등록한 프로젝트 폴더(YulGangS 등)도 읽고 고칠 수 있게 (첨부 폴더 포함, Codex 는 이 옵션을 쓰지 않음)
    addDirs: [UPLOADS_DIR, ...readSettings().projectPaths.filter((projectPath) => path.resolve(projectPath) !== HUB_DIR && isDirectory(projectPath))],
  };
}

function runHubTurn(session, prompt, displayText = prompt, eventExtra = {}, turnOptions = {}) {
  session.runOptions = hubRunOptions(session);
  // 분리 실행(설정 detachedRuns): 서버를 재시작해도 이 턴이 끊기지 않고 새 서버가 다시 붙음 (reattachDetachedTurns)
  const runOptions = { ...turnOptions.runOptions, ...(readSettings().detachedRuns && { detached: true }) };
  sessions.runTurn(session, adaptersById[session.provider], prompt, handleSessionChange, displayText, eventExtra, { ...turnOptions, runOptions })
    .then((result) => afterHubTurn(session, result))
    .catch((error) => console.error(`허브 주고받기 처리 실패: ${error.message}`));
}

function afterHubTurn(session, { status, resultText }) {
  const label = adaptersById[session.provider].label;
  const relay = relayBySessionId.get(session.id);
  if (status !== 'completed') {
    if (relay) endRelay(relay, `${label} 응답이 '${status}' 로 끝나 주고받기를 멈췄습니다`);
    return;
  }

  // 요청받은 쪽의 답은 요청한 쪽으로 돌려줌
  if (relay && relay.responderId === session.id) {
    const requester = sessions.getSession(relay.requesterId);
    if (!requester || requester.status === 'running') {
      endRelay(relay, `${label} 의 답을 전달하지 못했습니다 (요청한 대화가 응답 중)`);
      return;
    }
    relay.responderId = null;
    const isReview = relay.kind === 'review';
    const answer = `[${label} 의 ${isReview ? '검토 피드백' : '답변'}]\n${clipPeerMessage(resultText || '(답변 내용 없음)')}`;
    // 검토 결과가 "문제 없음" 이거나 반영 확인(마지막 단계)이면 요청한 쪽이 긴 맥락으로 다시 응답할 필요가 없으므로 기록만 남기고 끝냄
    if (isReview && (reviewPassed(resultText) || relay.confirming)) {
      sessions.appendEvent(requester, { kind: 'user', text: answer, relay: 'answer', relayKind: 'review', relayFrom: session.provider, delivered: false }, handleSessionChange);
      endRelay(relay, reviewPassed(resultText)
        ? `${label} ${relay.confirming ? '반영 확인' : '감사'} 결과 문제 없음 · 추가 응답 없이 마쳤습니다`
        : `${label} 반영 확인에서 지적이 남았습니다. 검토를 마쳐 더 고치지 않았으니 남은 지적을 확인하세요`);
      return;
    }
    if (isReview) relay.lastReview = resultText ?? '';
    setRelayState(relay);
    const guide = isReview
      // 이 응답이 사용자가 읽는 마지막 답이 되므로 피드백 대응만이 아니라 원래 요청의 최종 답을 다시 쓰게 함
      ? `(결과물 감사 피드백입니다. 타당한 지적은 반영해 수정하고, 동의하지 않는 지적은 이유를 적으세요. 이번 답변이 사용자에게 보이는 최종 답이므로 피드백 대응만 쓰지 말고, 사용자의 원래 요청에 대한 답을 정해진 형식으로 처음부터 다시 쓰세요: 결론과 \`바꾼 점\` 은 처음 작업과 이번 반영을 하나의 결과로 자연스럽게 합친 최종 상태로 쓰고(초안과 수정분을 나눠 쓰지 않음), \`확인한 내용\` 에는 당신이 직접 확인한 것만, \`${label} 검증\` 에는 ${label} 가 확인한 내용과 지적별 반영·반박을 짧게 적으세요. 파일을 수정하면 상대가 반영 여부만 한 번 확인하고 끝납니다. 블록 없이 답하세요.)`
      : `(위 답변을 반영해 이어서 진행하세요. 더 필요하면 다시 peer 블록으로 요청하고, 충분하면 블록 없이 사용자의 원래 요청에 대한 최종 답을 정해진 형식으로 쓰세요. ${label} 가 실행·확인한 결과는 \`확인한 내용\` 과 섞지 말고 \`${label} 검증\` 항목에 따로 적으세요.)`;
    runHubTurn(requester, `${answer}\n\n${guide}`, answer, { relay: 'answer', relayKind: relay.kind, relayFrom: session.provider });
    return;
  }

  // 명시적 요청(peer 블록)이 없어도 Claude(메인 작업자)가 파일을 고쳤으면 Codex 에게 자동으로 결과물 감사 요청
  // 지난 감사 지적을 반영한 수정이면 새 감사 대신 반영 확인만 요청 (relay.lastReview)
  let request = resultText?.match(PEER_REQUEST_BLOCK)?.[1]?.trim();
  if (request) request = clipPeerMessage(request);
  let kind = 'request';
  let confirming = false;
  if (!request) {
    const changedFiles = changedFilesInLastTurn(session);
    if (session.provider !== TASK_WORKER || !changedFiles.length || readSettings().hubAutoReview === false) {
      if (relay) endRelay(relay, null);
      return;
    }
    // 사용자에게 묻고 끝난 응답은 결과물이 아니므로 검토하지 않고, 이번 수정은 답을 받은 뒤의 응답과 함께 검토
    if (endsWithQuestion(resultText)) {
      if (relay) endRelay(relay, null);
      sessions.appendEvent(session, { kind: 'stage', text: '사용자에게 질문하고 끝난 응답이라 자동 검토를 미뤘습니다. 답한 뒤 응답의 수정과 함께 검토합니다', reviewDeferred: true }, handleSessionChange);
      return;
    }
    // 문서(.md)만 바꾼 응답은 검토 비용에 비해 얻는 게 적어 자동 검토 생략
    if (changedFiles.every((filePath) => /\.md$/i.test(filePath))) {
      if (relay) endRelay(relay, null);
      sessions.appendEvent(session, { kind: 'stage', text: '문서만 바뀌어 자동 검토를 생략했습니다', reviewDeferred: false }, handleSessionChange);
      return;
    }
    // 파일 하나의 아주 작은 수정(오타 수준)은 검토 비용에 비해 얻는 게 적어 생략
    const minChars = readSettings().hubReviewMinChars ?? 0;
    if (minChars > 0 && changedFiles.length === 1 && changedTextChars(session) <= minChars) {
      if (relay) endRelay(relay, null);
      sessions.appendEvent(session, { kind: 'stage', text: `수정이 작아(${minChars}자 이하) 자동 검토를 생략했습니다`, reviewDeferred: false }, handleSessionChange);
      return;
    }
    confirming = relay?.lastReview !== undefined;
    request = confirming ? confirmRequest(session, relay.lastReview, resultText) : reviewRequest(session, resultText, changedFiles);
    kind = 'review';
  }
  const current = relay ?? { requesterId: session.id, responderId: null, hops: 0, participants: [] };
  current.kind = kind;
  current.confirming = confirming;
  if (current.hops >= HUB_RELAY_MAX_HOPS) {
    endRelay(current, `주고받기 한도(${HUB_RELAY_MAX_HOPS}회)에 도달해 멈췄습니다. 이어가려면 메시지를 보내세요`);
    return;
  }
  if (kind === 'review' && (current.reviews ?? 0) >= HUB_REVIEW_MAX) {
    endRelay(current, `자동 검토 한도(${HUB_REVIEW_MAX}회)에 도달해 더 검토를 요청하지 않았습니다. 필요하면 검토를 직접 요청하세요`);
    return;
  }
  if (kind === 'review') current.reviews = (current.reviews ?? 0) + 1;
  const peerProvider = peerProviderOf(session.provider);
  // 지난 대화가 된 세션도 요청·자동 검토를 보냄. 현재(새) 상대 대화에 섞이지 않고 맥락이 이어지도록
  // 같은 묶음(hubConversationId)의 상대 대화로 보내고, 그런 대화가 없으면 그 묶음의 지난 대화로 새로 만듦
  // (비어 있어 재사용된 현재 상대 대화나 다른 새 대화의 상대 대화와 섞이지 않게)
  const isRetiredWithGroup = session.retired && session.hubConversationId;
  const sameConversationPeer = isRetiredWithGroup
    ? sessions.listSessions().find((candidate) => candidate.kind === 'hub' && candidate.provider === peerProvider && candidate.hubConversationId === session.hubConversationId)
    : null;
  const peerSummary = sameConversationPeer ?? (isRetiredWithGroup ? null : findHubSession(peerProvider));
  const peer = peerSummary
    ? sessions.getSession(peerSummary.id)
    // 새로 만든 상대는 아직 실행 전이라 completed 로 만듦 (기본값 running 이면 바로 아래 '응답 중' 검사에 걸려 전달이 거부되고 그 상태로 남음)
    : createHubSession(peerProvider, { status: 'completed', ...(isRetiredWithGroup && { conversationId: session.hubConversationId }) });
  // 같은 주고받기(current)에 묶인 상대는 재요청·재검토를 받을 수 있고, 다른 주고받기에 묶인 상대만 거부
  const peerRelay = relayBySessionId.get(peer.id);
  if (peer.status === 'running' || (peerRelay && peerRelay !== current)) {
    if (relay) endRelay(relay, null);
    sessions.appendEvent(session, { kind: 'stage', text: `${adaptersById[peerProvider].label} 가 다른 요청에 응답 중이라 전달하지 못했습니다. 끝난 뒤 다시 요청하세요` }, handleSessionChange);
    return;
  }
  current.hops += 1;
  current.responderId = peer.id;
  current.participants = [...new Set([...current.participants, session.id, peer.id])];
  setRelayState(current);
  const peerLabel = adaptersById[peerProvider].label;
  // 검토를 보내면 미뤘던 수정까지 검토한 것으로 표시. 질문(peer 요청)만 보낸 응답의 수정은 이어지는 응답과 함께 검토하도록 미룸
  const reviewDeferred = kind === 'review' ? false
    : session.provider === TASK_WORKER && readSettings().hubAutoReview !== false && changedFilesInLastTurn(session).length > 0 ? true : undefined;
  sessions.appendEvent(session, {
    kind: 'stage',
    text: `${peerLabel} 에게 ${confirming ? '반영 확인' : kind === 'review' ? '결과물 감사' : '요청'} 전달 (${current.hops}/${HUB_RELAY_MAX_HOPS})`,
    ...(reviewDeferred !== undefined && { reviewDeferred }),
  }, handleSessionChange);
  const message = `[${label} 의 ${confirming ? '작업 검토 요청 (자동 · 반영 확인)' : kind === 'review' ? '작업 검토 요청 (자동)' : '요청'}]\n${request}`;
  const guide = kind === 'review'
    ? (confirming ? confirmGuide(label) : auditGuide(label))
    : `(요청받은 일만 하고 결과를 답하세요. 답은 ${label} 에게 그대로 전달됩니다.)`;
  // 자동 검토는 상대의 긴 허브 대화를 이어가지 않고 맥락 없는 일회성 대화로 실행 (기록은 상대 구역에 그대로 표시)
  const reviewModel = readSettings().hubReviewModels?.[peerProvider];
  const turnOptions = kind === 'review'
    ? { fresh: true, runOptions: { appendSystemPrompt: reviewInstructions(peerProvider), ...(reviewModel && { model: reviewModel }) } }
    : {};
  runHubTurn(peer, `${message}\n\n${guide}`, message, { relay: 'request', relayKind: kind, relayFrom: session.provider }, turnOptions);
}

// 일회성 검토 대화의 시스템 지시문. README 를 읽게 하는 허브 지시문 대신 검토에 필요한 것만
function reviewInstructions(provider) {
  return [
    '이 폴더는 AgentHubPG(Claude Code·Codex CLI 를 로컬 웹에서 실행·관리하는 대시보드) 프로젝트입니다.',
    '당신은 다른 AI 가 방금 끝낸 작업의 최종 보고와 작업물을 감사하는 일회성 감사자입니다. 이전 대화 맥락은 없습니다.',
    '같은 작업을 다시 하지 마세요. 검토 요청에 담긴 요청·보고·변경 조각을 바탕으로, 보고의 주장과 근거를 확인하는 데 필요한 파일·범위만 읽고 확인하세요. README·docs/guide 안내서를 읽을 필요는 없습니다.',
    '파일을 직접 고치지 말고 피드백만 하세요. 답은 짧게, 문제는 파일:위치와 근거를 함께 쓰세요.',
    provider === 'claude' ? '이 대화에서는 셸 명령을 실행할 수 없습니다. 실행이 필요한 확인은 피드백에 "실행 확인 필요" 로 적으세요.' : '',
  ].filter(Boolean).join('\n');
}

// 마지막 사용자 입력 뒤의 기록. task=true 면 Codex 와 주고받은 메시지(relay)는 입력으로 보지 않고 사용자가 보낸 입력부터 셈
// (작업 검증에서 Claude 가 지적을 반영한 수정까지 합쳐 본다). 실행 중 끼워 넣은 메시지(injected)는 턴 경계가 아님
function eventsOfLastTurn(session, options) {
  return session.events.slice(turnStartIndex(session, options) + 1);
}

// 이번 턴의 시작 입력 위치. 앞 턴이 질문으로 끝나 검증을 미뤘으면(그 턴의 마지막 reviewDeferred 표시가 true) 그 턴의 입력까지 거슬러 올라감
// 검증·검토를 보내거나 생략하면 reviewDeferred:false 를 남겨 그 앞으로는 거슬러 오르지 않음
function turnStartIndex(session, { task = false } = {}) {
  const isBoundary = (event) => event.kind === 'user' && !event.injected && !(task && event.relay);
  let start = session.events.findLastIndex(isBoundary);
  while (start > 0) {
    const previous = session.events.findLastIndex((event, index) => index < start && isBoundary(event));
    const marker = session.events.slice(previous + 1, start).findLast((event) => typeof event.reviewDeferred === 'boolean');
    if (!marker?.reviewDeferred) break;
    start = previous;
  }
  return start;
}

// 이번 응답에서 파일을 고친 도구 기록으로 변경 파일 목록 추출 (Claude: Edit·Write 등, Codex: file_change)
function changedFilesInLastTurn(session, options) {
  const files = new Set();
  for (const event of changes.successfulToolEvents(eventsOfLastTurn(session, options))) {
    for (const edit of changes.editsOfEvent(event)) files.add(edit.path);
  }
  return [...files];
}

// 이번 응답이 파일에 넣은 글자 수 (수정 후 내용 기준, 작은 수정 판별용)
function changedTextChars(session) {
  let total = 0;
  for (const event of changes.successfulToolEvents(eventsOfLastTurn(session))) {
    for (const edit of changes.editsOfEvent(event)) {
      // Codex file_change 는 내용이 없어 크기를 알 수 없음 → 작다고 단정하지 않음
      if (edit.after === undefined) return Infinity;
      total += Math.max(edit.after.length, (edit.before ?? '').length);
    }
  }
  return total;
}

// 자동 검토 요청 본문: 원래 사용자 요청 · 작업 보고 · 변경 파일 · 변경 조각
// 검토자는 맥락 없는 일회성 대화라, 변경 조각을 함께 줘서 파일을 처음부터 다시 읽는 양을 줄임
const REVIEW_SNIPPETS_MAX_CHARS = 8000;
function reviewRequest(session, resultText, changedFiles) {
  const userRequest = lastUserRequest(session);
  const clip = (text, maxChars) => (text.length > maxChars ? `${text.slice(0, maxChars)}\n...(이하 생략)` : text);
  return [
    `사용자 요청:\n${clip(userRequest, 1500)}`,
    `작업 보고:\n${clip(resultText || '(보고 없음)', 3000)}`,
    `변경한 파일:\n${changedFiles.map((filePath) => `- ${filePath}`).join('\n')}`,
    hubDocsNote(session, changedFiles),
    editSnippets(session, REVIEW_SNIPPETS_MAX_CHARS),
  ].filter(Boolean).join('\n\n');
}

// 이번 응답의 수정 조각(−/+). Codex 기록처럼 코드가 없는 수정은 빠짐
// 이어진 수정 합치기·문맥 줄 빼기·공백/줄 이동/자동 생성 파일 접기로 줄이고, 상한을 넘는 조각은 이름만 (server/review-diff.js)
function editSnippets(session, maxChars, options, heading) {
  const edits = changes.successfulToolEvents(eventsOfLastTurn(session, options)).flatMap((event) => changes.editsOfEvent(event));
  return compactEditSnippets(edits, maxChars, heading ? { heading } : undefined);
}

// ── 빌드 후 서버 재시작 ─────────────────────────────────────────
// 서버를 띄운 채 화면을 먼저 빌드하고, 성공하면 분리 실행한 도우미가 이 프로세스 종료를 기다렸다 새 서버를 띄움
// 빌드가 실패하면 재시작하지 않고 지금 서버를 그대로 둠
const RESTART_HELPER = fileURLToPath(new URL('../scripts/restart-server.js', import.meta.url));
const BUILD_OUTPUT_MAX_CHARS = 4000;
// 중단 기록 저장과 화면 알림이 전달될 시간을 둔 뒤 종료
const RESTART_EXIT_DELAY_MS = 500;

// 재시작하면 중단되는 작업: 실행 중인 세션과 주고받기 중인 허브 대화
// 분리 실행 중인 턴(detachedTurn)은 재시작해도 끊기지 않아 빼되, 주고받기(relay)는 서버 메모리에 있어 끊김
function sessionsInterruptedByRestart() {
  return sessions.listSessions().filter((session) => ((session.status === 'running' && !session.detachedTurn) || relayBySessionId.has(session.id)));
}

app.post('/api/system/restart', (req, res) => {
  if (process.execArgv.some((arg) => arg.startsWith('--watch'))) {
    return res.status(400).json({ error: 'npm run dev:server 로 실행 중에는 server/ 파일 변경 시 자동 재시작되고, 화면은 dev:web 이 바로 반영합니다' });
  }
  if (restartJob) return res.status(409).json({ error: '이미 빌드·재시작 중' });
  const interrupted = sessionsInterruptedByRestart();
  if (interrupted.length > 0 && !req.body?.force) {
    return res.status(409).json({
      error: `진행 중인 작업 ${interrupted.length}개가 있음`,
      running: interrupted.map((session) => ({
        id: session.id,
        title: session.kind === 'hub' ? `허브 관리 대화 · ${adaptersById[session.provider]?.label ?? session.provider}` : session.title,
      })),
    });
  }
  restartJob = { output: '' };
  res.json({ started: true });
  broadcast({ type: 'restart', state: 'building' });

  const build = spawn('npm', ['run', 'build'], { cwd: HUB_DIR, shell: true, windowsHide: true });
  const collect = (chunk) => { restartJob.output = (restartJob.output + chunk).slice(-BUILD_OUTPUT_MAX_CHARS); };
  build.stdout.on('data', collect);
  build.stderr.on('data', collect);
  let finished = false;
  const finish = (succeeded) => {
    if (finished) return;
    finished = true;
    if (succeeded) return restartServer();
    broadcast({ type: 'restart', state: 'failed', output: restartJob.output });
    restartJob = null;
    scheduler.tick();
  };
  build.on('error', (error) => {
    collect(`\n${error.message}`);
    finish(false);
  });
  build.on('close', (exitCode) => finish(exitCode === 0));
});

// Windows: 지금 서버를 띄운 콘솔 창(start.bat 또는 이전 재시작이 연 창)의 cmd.exe pid. 재시작 도우미가 이 창을 닫음
// 직접 연 터미널은 건드리지 않도록 명령줄에 이 폴더의 start.bat·server\index.js 절대 경로가 있는 가장 바깥 cmd.exe 만 고름
const SERVER_CONSOLE_MARKERS = [path.join(HUB_DIR, 'start.bat'), path.join(HUB_DIR, 'server', 'index.js')].map((marker) => marker.toLowerCase());

// 프로세스 목록 조회: PowerShell CIM, 실패하면(권한·환경 문제) wmic. 둘 다 실패하면 null
function listWindowsProcesses() {
  const script = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress';
  const run = (file, args, parse) => new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve(null);
      try {
        resolve(parse(stdout));
      } catch {
        resolve(null);
      }
    });
  });
  const fromWmic = (stdout) => {
    // wmic 출력은 \r\r\n 줄바꿈과 앞쪽 빈 줄을 포함할 수 있음
    const lines = stdout.split(/[\r\n]+/).filter((line) => line.trim());
    const header = lines.shift().split(',');
    const column = (name) => header.indexOf(name);
    if (column('CommandLine') < 0 || column('ProcessId') < 0) throw new Error('wmic 출력 형식 불일치');
    return lines.map((line) => {
      const cells = line.split(',');
      // CommandLine 은 쉼표를 포함할 수 있어 열 순서상 가운데(Node,CommandLine,Name,ParentProcessId,ProcessId)에서 앞뒤 고정 열만 신뢰
      const tail = cells.slice(-3);
      return { CommandLine: cells.slice(column('CommandLine'), cells.length - 3).join(','), Name: tail[0], ParentProcessId: Number(tail[1]), ProcessId: Number(tail[2]) };
    });
  };
  return run('powershell.exe', ['-NoProfile', '-Command', script], (stdout) => [].concat(JSON.parse(stdout)))
    .then((list) => list ?? run('wmic.exe', ['process', 'get', 'CommandLine,Name,ParentProcessId,ProcessId', '/format:csv'], fromWmic));
}

function findServerConsolePid() {
  if (process.platform !== 'win32') return Promise.resolve(0);
  return new Promise((resolve) => {
    listWindowsProcesses().then((list) => {
      if (!list) {
        console.warn('콘솔 창 찾기 실패: 프로세스 목록을 읽지 못해 이전 창을 닫지 못합니다');
        return resolve(0);
      }
      try {
        const byPid = new Map(list.map((item) => [item.ProcessId, item]));
        let consolePid = 0;
        const visited = new Set();
        for (let current = byPid.get(process.ppid); current && !visited.has(current.ProcessId); current = byPid.get(current.ParentProcessId)) {
          visited.add(current.ProcessId);
          const commandLine = (current.CommandLine || '').replaceAll('/', '\\').toLowerCase();
          const isLauncher = /^cmd\.exe$/i.test(current.Name) && SERVER_CONSOLE_MARKERS.some((marker) => commandLine.includes(marker));
          if (isLauncher) consolePid = current.ProcessId;
        }
        resolve(consolePid);
      } catch {
        resolve(0);
      }
    });
  });
}

async function restartServer() {
  broadcast({ type: 'restart', state: 'restarting' });
  for (const relay of new Set(relayBySessionId.values())) endRelay(relay, '서버 재시작으로 주고받기를 멈췄습니다');
  for (const summary of sessionsInterruptedByRestart()) {
    // 다시 켜진 서버가 이어서 실행하도록 표시 (resumeInterruptedTasks, 허브 대화는 제외)
    const session = sessions.getSession(summary.id);
    // 주고받기만 끊기고 응답은 분리 실행 중이면 멈추지 않음 (새 서버가 다시 붙음)
    if (session?.detachedTurn && session.status === 'running') continue;
    if (session?.kind === 'single' && session.status === 'running') session.resumeAfterRestart = true;
    sessions.stopSession(summary.id, handleSessionChange);
  }
  sessions.flushSaves();
  notesStore.flush();
  const consolePid = await findServerConsolePid();
  const helper = spawn(process.execPath, [RESTART_HELPER, String(process.pid), String(consolePid)], {
    cwd: HUB_DIR,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  helper.unref();
  setTimeout(() => {
    sessions.flushSaves();
    process.exit(0);
  }, RESTART_EXIT_DELAY_MS);
}

if (fs.existsSync(WEB_DIST_DIR)) app.use(express.static(WEB_DIST_DIR));

const server = http.createServer(app);
const webSocketServer = new WebSocketServer({ server, path: '/ws' });

function handleSessionChange(payload) {
  if (payload.type === 'usage') {
    liveUsageByProvider[payload.provider] = payload.usage;
    if (payload.provider === 'claude') usage.saveClaudeUsage(payload.usage);
  }
  if (payload.type === 'session') {
    // 실행이 끝나면 시간 한도 타이머 해제, 빈 자리에 대기 작업 시작
    if (payload.session.status !== 'running' && timeLimitTimers.has(payload.session.id)) {
      clearTimeout(timeLimitTimers.get(payload.session.id));
      timeLimitTimers.delete(payload.session.id);
    }
    afterStatusChange(payload.session);
    scheduler.tick();
  }
  // 동시 페어 리뷰: 작업 기록의 파일 수정을 지켜봄 (pair-review.js)
  if (payload.type === 'event' && payload.event?.kind === 'tool') {
    const session = sessions.getSession(payload.sessionId);
    if (session?.options?.pairReview) pairReview.onEvent(session, payload.event);
  }
  broadcast(payload);
}

// 상태가 바뀐 순간에만 하는 일: 휴대폰 알림, 하위 작업 종합 보고
const lastStatusById = new Map();
function afterStatusChange(summary) {
  const previous = lastStatusById.get(summary.id);
  lastStatusById.set(summary.id, summary.status);
  if (previous === summary.status) return;
  // 실행이 끝나면(중단·시간 한도·재시작 포함) 남은 승인 요청은 거부로 정리
  if (summary.status !== 'running' && summary.pendingPermissions?.length) {
    permissions.denyAllFor(summary.id, '작업 실행이 끝나 거부했습니다');
    const session = sessions.getSession(summary.id);
    if (session) syncPendingPermissions(session);
  }
  // 자동 재시도 예약(scheduleLimitRetry)이 끝난 뒤 보내도록 다음 차례로 미룸
  if (previous === 'running' && summary.kind === 'single') setImmediate(() => notifyTaskEnd(summary.id));
  if (summary.parentId && TERMINAL_STATUSES.includes(summary.status)) setImmediate(() => maybeReportSubtasks(summary.parentId));
  if (summary.status !== 'running' && TERMINAL_STATUSES.includes(summary.status) && childrenOf(summary.id).length) setImmediate(() => maybeReportSubtasks(summary.id));
}

// 작업이 끝났을 때 알림: 완료(질문·계획 승인 대기면 '확인 대기')·실패. 사용자가 멈춘 중단은 알리지 않음
function notifyTaskEnd(sessionId) {
  const session = sessions.getSession(sessionId);
  const notify = readSettings().notify;
  if (!session || !notify?.url) return;
  const lastResult = session.events.findLast((event) => event.kind === 'result' && !event.source);
  const headline = (lastResult?.text ?? '').split('\n').map((line) => line.replace(/^[#>*\-\s]+/, '').trim()).find((line) => line && !/^WORK_STAGE:/.test(line)) ?? '';
  const waiting = session.status === 'completed' && (session.planReady || endsWithQuestion(lastResult?.text) || session.pendingPermission);
  const kind = session.status === 'failed' ? 'failed' : waiting ? 'waiting' : session.status === 'completed' ? 'completed' : null;
  if (!kind || !notify[kind]) return;
  const label = { completed: '완료', failed: '실패', waiting: '확인 대기' }[kind];
  const review = session.codexReview?.verdict && { pass: 'Codex 검증 통과', issues: 'Codex 지적 남음', failed: 'Codex 검증 못 함' }[session.codexReview.verdict];
  const body = [
    session.planReady ? '계획 승인을 기다립니다' : headline,
    review,
    session.autoRetry && `사용량 한도: ${new Date(session.autoRetry.at).toLocaleString('ko-KR', { hour12: false })} 에 자동 재시도`,
  ].filter(Boolean).join('\n');
  sendNotification(notify, { title: `[${label}] ${session.title}`, body }).catch(() => {});
}

function broadcast(payload) {
  const message = JSON.stringify(payload);
  for (const client of webSocketServer.clients) {
    if (client.readyState === client.OPEN) client.send(message);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`AgentHubPG http://${HOST}:${PORT}`);
  // 분리 실행 중이던 턴에 다시 붙고, 재시작으로 중단된 작업을 대기열에 다시 넣고, 남아 있던 한도 재시도 예약을 다시 건 뒤 대기열 시작
  reattachDetachedTurns();
  resumeInterruptedTasks();
  restoreAutoRetries();
  scheduler.tick();
  startScheduleLoop({ readSchedules: () => sanitizeSchedules(readSettings().schedules), run: runSchedule });
  setInterval(() => {
    try {
      checkStalls();
    } catch (error) {
      console.error(`헛돌기 점검 실패: ${error.message}`);
    }
  }, STALL_CHECK_MS).unref?.();
  checkUpdatesDaily(DATA_DIR)
    .then((result) => {
      updateCheck = result;
      broadcast({ type: 'updates', result });
    })
    .catch((error) => console.error('CLI 버전 확인 실패:', error.message));
});

// 예약 작업 실행: 일반 새 작업과 같은 규칙(대기열·검증)으로 만듦
async function runSchedule(item) {
  const result = await createTaskSession({ mode: 'single', cwd: item.cwd, prompt: item.prompt, ...(item.title && { title: item.title }), options: { category: 'auto' } });
  if (result.error) throw new Error(result.error);
  sessions.appendEvent(result.session, { kind: 'stage', text: `예약 작업${item.title ? ` "${item.title}"` : ''} 으로 자동 생성 (${item.time})` }, handleSessionChange);
}
