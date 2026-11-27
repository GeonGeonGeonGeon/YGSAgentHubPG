// 허브 툴 등록부 (2026-11-14): 허브 폴더의 tools/registry.json 과 tools/<이름>/ (실행 파일 + tool.json + 테스트)
// - 작업 지시문에는 그 작업 소분류(category)의 활성 툴만 넣고 "등록된 툴 우선, 안 쓰면 이유 보고" 규칙을 줌 (toolsGuideText)
// - 작업 기록의 Bash·Codex shell 명령에서 툴 실행 성공·실패를 세어 연속 TOOL_FAIL_LIMIT 회 실패하면 inactive 로 바꿈 (applyToolRuns)
// - 작업 AI 가 <agenthub-tool-candidate> 로 제안한 후보는 사용자가 승인해야 툴 제작 허브 작업이 생기고,
//   그 작업이 만든 tool.json 의 test 명령이 통과해야만 등록부에 오름 (등록은 index.js registerToolBuild 만 함)
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const TOOL_FAIL_LIMIT = 2;
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CANDIDATES_MAX = 10;
const short = (value, maxChars) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, maxChars) : '');
const posix = (value) => value.replace(/\\/g, '/');

export const registryFile = (hubDir) => path.join(hubDir, 'tools', 'registry.json');

// 등록부 한 항목. 이름이 틀리거나 실행 명령이 없으면 버림
export function sanitizeTool(raw) {
  const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
  const command = short(raw?.command, 500);
  if (!NAME_PATTERN.test(name) || !command) return null;
  return {
    name,
    purpose: short(raw.purpose, 300),
    command,
    input: short(raw.input, 300),
    category: short(raw.category, 40),
    // category '*' + project: 그 프로젝트의 모든 담당 상주에게 보이는 공용 툴, project '*' 는 모든 작업 (toolsGuideText)
    ...(short(raw.project, 60) && { project: short(raw.project, 60) }),
    // 실패 종료가 툴 고장이 아니라 검사 결과(테스트 실패 등)인 툴. 실패를 세지 않아 비활성으로 바뀌지 않음 (applyToolRuns)
    ...(raw.noFailCount === true && { noFailCount: true }),
    status: raw.status === 'inactive' ? 'inactive' : 'active',
    verifiedAt: short(raw.verifiedAt, 10),
    failCount: Math.max(0, Math.floor(Number(raw.failCount)) || 0),
    ...(short(raw.test, 500) && { test: short(raw.test, 500) }),
  };
}

export function readRegistry(hubDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(hubDir), 'utf8'));
    return (Array.isArray(parsed?.tools) ? parsed.tools : []).map(sanitizeTool).filter(Boolean);
  } catch {
    return [];
  }
}

export function writeRegistry(hubDir, tools) {
  fs.mkdirSync(path.dirname(registryFile(hubDir)), { recursive: true });
  fs.writeFileSync(registryFile(hubDir), `${JSON.stringify({ tools }, null, 2)}\n`);
}

// 명령의 tools/ 경로를 허브 폴더 절대 경로로 (YulGangS 등 다른 폴더의 작업에서도 그대로 실행되게)
const absoluteCommand = (command, hubDir) => command.replace(/(^|[\s"'])tools\//g, (match, before) => `${before}${posix(hubDir)}/tools/`);

// 작업 지시문: 이 소분류의 활성 툴 + 담당 상주 프로젝트(project)의 공용 툴(category '*', project '*' 는 모든 작업). 없으면 빈 글
export function toolsGuideText(tools, category, { hubDir, label = category, project = '' } = {}) {
  const shared = (tool) => tool.category === '*' && Boolean(tool.project) && (tool.project === '*' || tool.project === project);
  const active = tools.filter((tool) => tool.status === 'active' && (tool.category === category || shared(tool)));
  if (!active.length) return '';
  return [
    `## 등록된 툴 (분야: ${label})`,
    ...active.map((tool) => `- \`${tool.name}\`: ${tool.purpose || '(용도 미기재)'}\n  실행: \`${absoluteCommand(tool.command, hubDir)}\`${tool.input ? ` · 입력: ${tool.input}` : ''}${tool.verifiedAt ? ` · 검증일 ${tool.verifiedAt}` : ''}`),
    '규칙: 위 툴로 할 수 있는 일은 직접 스크립트를 짜거나 손으로 반복하지 말고 등록된 툴을 우선 쓰세요. 맞는 툴이 있는데 쓰지 않았으면 최종 보고에 `툴 미사용: 이름 — 이유` 한 줄을 남기세요. 툴이 실패하면 오류 내용을 보고하세요 (연속 2회 실패하면 허브가 그 툴을 비활성으로 바꿉니다).',
  ].join('\n');
}

export const TOOL_CANDIDATE_GUIDE = '같은 종류의 일(같은 명령·검색·변환·확인 절차)을 이번 작업이나 같은 분야의 지난 작업에서 3회 이상 반복했다고 보면, 최종 보고 끝에 <agenthub-tool-candidate>{"task":"반복한 일","evidence":"근거 작업(이번 작업에서 반복한 횟수, 같은 일을 한 지난 작업 제목·id)","io":"예상 입력 → 출력"}</agenthub-tool-candidate> 로 툴 후보를 하나 제안하세요. 제안만 하고 툴을 직접 만들거나 tools/registry.json 을 고치지 마세요 (사용자가 승인하면 툴 제작 작업이 따로 생기고, 테스트를 통과해야 등록됩니다).';

// 툴 하나의 실행 판별식: 등록 명령에서 tools/<이름>/ 이 들어간 첫 토큰(실행 파일)과 그 앞 토큰(node 같은 실행기)
// 실행기가 있으면 "실행기 … 실행 파일" 순서로, 없으면 명령 구간 첫머리에 실행 파일이 와야 실행으로 봄 (Get-Content tools/x/run.js 같은 조회는 제외)
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function invocationOf(tool) {
  const tokens = posix(tool.command).toLowerCase().split(/\s+/).map((part) => part.replace(/^["']|["']$/g, ''));
  const marker = `tools/${tool.name}/`;
  const index = tokens.findIndex((part) => part.includes(marker));
  const entry = index === -1 ? marker : tokens[index].slice(tokens[index].indexOf(marker));
  const launcher = index > 0 ? tokens.slice(0, index).map(escapeRegExp).join('\\s+') : '';
  // 실행 파일: 앞은 비었거나 / 로 끝나는 경로(C:/hub/), 뒤는 따옴표·공백·끝 (run.js.bak 같은 다른 파일 제외)
  const target = `["']?(?:[^\\s"']*/)?${escapeRegExp(entry)}["']?(?=\\s|$)`;
  // 실행기·실행 파일 모두 명령 구간(commandSegments) 첫머리에 와야 함 (echo node tools/x/run.js 같은 출력은 제외)
  return new RegExp(`^${launcher ? `${launcher}\\s+` : ''}${target}`);
}

// 명령을 따옴표 밖의 ; & | ( ) 로 나눈 구간들 (echo "a; node tools/x/run.js" 의 따옴표 안은 나누지 않음)
function commandSegments(command) {
  const segments = [];
  let current = '';
  let quote = null;
  for (const char of command) {
    if (quote) {
      if (char === quote) quote = null;
      current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (';&|()'.includes(char)) {
      segments.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  segments.push(current);
  return segments.map((segment) => segment.trim()).filter(Boolean);
}

// 셸 명령 글 (Claude Bash 도구 입력, Codex shell 기록)
function commandOf(text) {
  if (typeof text !== 'string') return '';
  if (text.startsWith('shell ')) return text.slice(6);
  if (!text.startsWith('Bash ') && !text.startsWith('PowerShell ')) return '';
  try {
    return String(JSON.parse(text.slice(text.indexOf(' ') + 1)).command ?? '');
  } catch {
    return '';
  }
}

// 작업 기록 → 툴 실행 결과 [{ name, ok }] (기록 순서). 검증 AI 기록(source)은 뺌
// 결과 짝짓기: Claude 는 toolUseId, Codex 는 결과가 바로 뒤따르는 shell 기록만 순서대로 (결과 없는 file_change·mcp 는 넣지 않음)
export function toolRunsOf(events, tools) {
  const entries = tools.map((tool) => ({ name: tool.name, pattern: invocationOf(tool) }));
  const runs = [];
  const byId = new Map();
  const waiting = [];
  for (const event of events ?? []) {
    if (event.source) continue;
    if (event.kind === 'tool') {
      const segments = commandSegments(posix(commandOf(event.text)).toLowerCase());
      const names = entries.filter((item) => segments.some((segment) => item.pattern.test(segment))).map((item) => item.name);
      if (event.toolUseId) byId.set(event.toolUseId, names);
      else if (event.text.startsWith('shell ')) waiting.push(names);
    } else if (event.kind === 'tool_result') {
      const names = event.toolUseId ? byId.get(event.toolUseId) : waiting.shift();
      for (const name of names ?? []) runs.push({ name, ok: !event.isError });
    }
  }
  return runs;
}

// 실행 결과 반영: 성공하면 연속 실패 수를 0 으로, 실패가 연속 TOOL_FAIL_LIMIT 회면 inactive. 새로 비활성이 된 이름 목록도 돌려줌
export function applyToolRuns(tools, runs) {
  const next = tools.map((tool) => ({ ...tool }));
  const deactivated = [];
  for (const run of runs) {
    const tool = next.find((candidate) => candidate.name === run.name);
    if (!tool || (tool.noFailCount && !run.ok)) continue;
    tool.failCount = run.ok ? 0 : tool.failCount + 1;
    if (!run.ok && tool.failCount >= TOOL_FAIL_LIMIT && tool.status === 'active') {
      tool.status = 'inactive';
      deactivated.push(tool.name);
    }
  }
  return { tools: next, deactivated };
}

// ── 툴 후보 (<agenthub-tool-candidate>) ──
export function parseCandidateBlock(raw) {
  try {
    const parsed = JSON.parse(raw);
    const task = short(parsed?.task, 300);
    if (!task) return null;
    return { task, evidence: short(parsed.evidence, 500), io: short(parsed.io, 300) };
  } catch {
    return null;
  }
}

// 세션에 후보 저장 (session.toolCandidates). 같은 반복한 일(공백·대소문자 무시)은 한 번만. 새로 저장한 후보와 형식 오류 수를 돌려줌
export function storeToolCandidates(session, blocks, now = new Date().toISOString()) {
  const existing = session.toolCandidates ?? [];
  const known = new Set(existing.map((candidate) => candidate.task.toLowerCase()));
  const added = [];
  let invalid = 0;
  for (const block of blocks) {
    const candidate = parseCandidateBlock(block);
    if (!candidate) { invalid += 1; continue; }
    if (known.has(candidate.task.toLowerCase()) || existing.length + added.length >= CANDIDATES_MAX) continue;
    known.add(candidate.task.toLowerCase());
    added.push({ id: randomUUID().slice(0, 8), ...candidate, status: 'pending', buildId: null, createdAt: now, decidedAt: null });
  }
  if (added.length) session.toolCandidates = [...existing, ...added];
  return { added, invalid };
}

// 승인한 후보로 만드는 툴 제작 허브 작업의 요청
export function toolBuildPrompt(candidate, { sourceTitle, sourceId, category, categoryLabel }) {
  return [
    `승인된 툴 후보로 허브 툴을 만들어 주세요. (원래 작업 "${sourceTitle}" id ${sourceId.slice(0, 8)}, 분야 ${categoryLabel} \`${category}\`)`,
    `- 반복한 일: ${candidate.task}`,
    candidate.evidence ? `- 근거: ${candidate.evidence}` : null,
    candidate.io ? `- 예상 입출력: ${candidate.io}` : null,
    '',
    '할 일:',
    '1. 툴 이름(영문 소문자·숫자·하이픈, 40자 이내)을 정하고 `tools/<이름>/` 에 실행 파일을 만드세요. 다른 프로젝트 폴더(YulGangS 등)를 다루면 경로를 입력으로 받게 하세요.',
    `2. \`tools/<이름>/tool.json\` 을 만드세요: {"name":"<이름>","purpose":"용도 한 줄","command":"허브 폴더 기준 실행 명령 (예: node tools/<이름>/run.js <입력>)","input":"입력 설명","category":"${category}","test":"허브 폴더에서 실행해 종료 코드 0 이면 통과인 테스트 명령 (예: node tools/<이름>/test.js)"}`,
    '3. 테스트 파일을 만들고 직접 실행해 통과하는지 확인하세요.',
    '4. `tools/registry.json` 은 고치지 마세요. 작업이 끝나면 허브가 tool.json 의 test 명령을 실행해 통과할 때만 등록부에 올립니다 (실패하면 다음 지시에서 고친 뒤 다시 확인).',
  ].filter((line) => line !== null).join('\n');
}

// 툴 제작 작업이 만든 tools/<이름>/tool.json 의 이름들 (고친 파일 경로 목록에서)
export function builtToolNames(filePaths) {
  const names = new Set();
  for (const filePath of filePaths) {
    const match = posix(filePath).match(/(?:^|\/)tools\/([a-z0-9][a-z0-9-]{0,39})\/tool\.json$/);
    if (match) names.add(match[1]);
  }
  return [...names];
}

// tools/<이름>/tool.json 읽기 → { manifest } 또는 { error }
export function readManifest(hubDir, name) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(hubDir, 'tools', name, 'tool.json'), 'utf8'));
  } catch (error) {
    return { error: `tool.json 을 읽지 못함 (${error.message})` };
  }
  const manifest = sanitizeTool({ ...raw, name });
  if (!manifest) return { error: 'tool.json 에 command 가 없음' };
  if (!manifest.test) return { error: 'tool.json 에 test 명령이 없음' };
  return { manifest };
}

// 테스트를 통과한 툴을 등록부에 (같은 이름이면 덮어씀). 활성·연속 실패 0·검증일 today
export function registerTool(tools, manifest, today) {
  const entry = { ...manifest, status: 'active', failCount: 0, verifiedAt: today };
  return [...tools.filter((tool) => tool.name !== manifest.name), entry];
}
