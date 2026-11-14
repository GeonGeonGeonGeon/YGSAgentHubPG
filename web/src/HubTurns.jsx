import React, { createContext, useLayoutEffect, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from './icons.jsx';
import { Markdown } from './markdown.jsx';
import { endsWithQuestion } from '../../shared/questions.js';
import { reviewPassed } from '../../shared/review-findings.js';
import { providerLabel } from './util.js';

// 작업 대화 읽기 도구 (옛 허브 관리 대화의 '두 AI 합쳐 보기' 모양, 2026-11-13 모든 작업 화면에 적용)
// 사용자 지시 단위의 턴 카드, 답변 항목 구분, peer 요청 카드(지난 허브 대화), Codex 검증 메시지 접기
// SessionView 의 EventLog 가 이 모듈로 그린다. 기록 한 줄의 표시는 EventLog 가 renderItem 으로 넘김

// 보기 설정 (SessionView 가 ChatView.jsx 의 useChatView 값으로 제공, EventLog 가 읽음)
export const HubViewContext = createContext({ resultsOnly: false });

// 최근 이 개수의 턴은 펼치고, 그 앞은 머리·미리보기만
const RECENT_TURNS = 3;
// 앞 턴과 이만큼 떨어지면 시간 구분선
const TURN_GAP_MS = 30 * 60_000;
const HEADLINE_MAX_CHARS = 300;
const RELAY_PREVIEW_CHARS = 280;

const plainText = (text) => String(text ?? '').replace(/```[^\n]*\n?/g, '').replace(/[`*_>#|]/g, '').replace(/\s+/g, ' ').trim();
const firstLineOf = (text) => plainText(String(text ?? '').split('\n').find((line) => line.trim()) ?? '');
const timeOf = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const otherProvider = (provider) => (provider === 'claude' ? 'codex' : 'claude');

// 서버(server/index.js PEER_REQUEST_BLOCK)와 같은 규칙: 답변 맨 끝의 ```peer 블록
const PEER_BLOCK = /```peer[^\n]*\n([\s\S]*?)```\s*$/;
export function splitPeerBlock(text) {
  const value = String(text ?? '');
  const match = value.match(PEER_BLOCK);
  return match ? { body: value.slice(0, match.index).trimEnd(), request: match[1].trim() } : { body: value, request: null };
}

// 답변 형식(hubInstructions)의 항목 이름. `바꾼 점`, `**바꾼 점**:`, `### 바꾼 점`, `- 바꾼 점: 내용` 모두 인식
const SECTION_NAMES = ['바꾼 점', '변경 사항', '확인한 내용', 'Codex 검증', 'Claude 검증', '검증', '남은 문제', '원인', '참고'];
const SECTION_CLASS = { '바꾼 점': 'changed', '변경 사항': 'changed', '확인한 내용': 'checked', 'Codex 검증': 'peer', 'Claude 검증': 'peer', 검증: 'peer', '남은 문제': 'issues' };
const SECTION_LINE = new RegExp(`^\\s*(?:#{1,6}\\s+|[-*]\\s+)?(?:\\*\\*)?(${SECTION_NAMES.join('|')})(?:\\*\\*)?\\s*(?:[:：]\\s*(?:\\*\\*)?\\s*(.*))?$`);
const FENCE_LINE = /^\s*```/;
const BLOCK_START = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||```)/;

// 답변을 첫 줄 결론(headline)·나머지 머리글(intro)·항목(sections)으로 나눔. 코드 블록 안은 항목으로 보지 않음
export function parseAnswer(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const preamble = [];
  const sections = [];
  let inFence = false;
  for (const line of lines) {
    if (FENCE_LINE.test(line)) inFence = !inFence;
    const match = !inFence && !FENCE_LINE.test(line) ? line.match(SECTION_LINE) : null;
    if (match) {
      sections.push({ name: match[1], lines: match[2]?.trim() ? [match[2].trim()] : [] });
      continue;
    }
    (sections.at(-1)?.lines ?? preamble).push(line);
  }
  const headIndex = preamble.findIndex((line) => line.trim());
  const head = headIndex >= 0 ? preamble[headIndex].trim() : '';
  const isHeadline = Boolean(head) && !BLOCK_START.test(head) && head.length <= HEADLINE_MAX_CHARS;
  return {
    headline: isHeadline ? head : '',
    intro: (isHeadline ? preamble.slice(headIndex + 1) : preamble).join('\n').trim(),
    preamble: preamble.join('\n').trim(),
    sections: sections.map((section) => ({ name: section.name, text: section.lines.join('\n').trim() })).filter((section) => section.text),
  };
}

// 이 기록이 고친 파일 경로 (Claude Edit·Write 입력, Codex "file_change update a.js, add b.js", 셸·에디터 변경 감지)
const EDIT_TOOL_NAMES = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'apply_patch']);
function editedPathsOf(event) {
  if (event.kind !== 'tool' || event.source || typeof event.text !== 'string') return [];
  const space = event.text.indexOf(' ');
  const name = space === -1 ? event.text : event.text.slice(0, space);
  const rest = space === -1 ? '' : event.text.slice(space + 1);
  if (name === 'file_change') return rest.split(',').map((part) => part.trim().split(/\s+/).slice(1).join(' ')).filter(Boolean);
  if (name !== 'shell_change' && !EDIT_TOOL_NAMES.has(name)) return [];
  try {
    const input = JSON.parse(rest);
    if (name === 'shell_change') return (input.files ?? []).map((file) => file.path).filter(Boolean);
    const filePath = input.file_path ?? input.notebook_path ?? input.path;
    return filePath ? [filePath] : [];
  } catch {
    return [];
  }
}

// 실행 폴더 안이면 상대 경로(구분자 /). 서버 changes.js displayPath 와 같은 모양이라 DiffViewer 의 파일 경로와 맞음
export function relativeToCwd(filePath, cwd) {
  const normalized = String(filePath ?? '').replace(/\\/g, '/');
  const root = String(cwd ?? '').replace(/\\/g, '/').replace(/\/$/, '');
  if (root && normalized.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return normalized.slice(root.length + 1);
  return normalized.replace(/^\.\//, '');
}

// 답변 속 경로(`web/src/a.jsx:12`)가 이 대화에서 고친 파일이면 그 파일 경로
export function matchEditedPath(text, editedPaths) {
  const target = String(text ?? '').replace(/\\/g, '/').replace(/:\d+(?:[-–]\d+)?$/, '').replace(/^\.\//, '').toLowerCase();
  if (!target) return null;
  return editedPaths.find((candidate) => {
    const value = candidate.toLowerCase();
    return value === target || value.endsWith(`/${target}`) || target.endsWith(`/${value}`);
  }) ?? null;
}

const itemAt = (item) => (item.type === 'tools' ? item.events.at(-1)?.at : item.event.at);
const itemStartAt = (item) => (item.type === 'tools' ? item.events[0]?.at : item.event.at);
// 작업 AI 의 답 (검증 AI·상대 AI 의 기록(source)과 주고받은 메시지(relay)는 제외)
const isAnswerItem = (item) => item.type === 'event' && ['text', 'result'].includes(item.event.kind) && !item.event.relay && !item.event.source;
// 전달하지 않은 검토 피드백(delivered:false, 지난 허브 대화)은 '문제 없음' 통과이거나 반영 확인에서 지적이 남은 경우라 본문으로 판정
// 서버가 붙인 머리 줄 "[Codex 의 검토 피드백]" 을 떼고 서버와 같은 reviewPassed 규칙 적용
// 작업의 Codex 검증 답(source 가 있는 답변)이 '문제 없음' 이면 그것도 통과 한 줄로
const RELAY_HEADER = /^\s*\[[^\]\n]+ 의 (?:검토 피드백|답변)\]\s*\n?/;
export const isPassedReview = (event) => (event.kind === 'user' && event.relay === 'answer' && event.relayKind === 'review'
  && event.delivered === false && reviewPassed(String(event.text ?? '').replace(RELAY_HEADER, '')))
  || (Boolean(event.source) && ['text', 'result'].includes(event.kind) && !event.relay && reviewPassed(String(event.text ?? '')));

// 검증 주고받기 기록 (작업 AI → 검증 AI 검토 요청, 검증 AI 의 답·도구 기록(source '… 검증'), 작업 AI 에게 돌려준 검토 피드백)
// 턴 카드·검색 '일치만' 나열에서 숨기고 최종 답·결과 요약에 작은 표시(reviewNoteOf)만 남김 (2026-11-14)
// 오류 기록(kind error·isError 답)은 숨기지 않음. 검증 AI 의 도구 실패(명령 종료 코드 등)는 검토 과정이라 묶음째 숨김
const isReviewEvent = (event) => event.relayKind === 'review' || / 검증$/.test(event.source ?? '');
export const isReviewItem = (item) => (item.type === 'tools'
  ? item.events.every(isReviewEvent)
  : item.type === 'event' && isReviewEvent(item.event) && item.event.kind !== 'error' && !item.event.isError);

// 마지막 사용자 지시 뒤의 검증 결과: 지적 반영 횟수와 마지막 판정. 검증이 없었으면 null
export function reviewNoteOf(events) {
  const start = events.findLastIndex((event) => event.kind === 'user' && !event.relay);
  const answers = events.slice(start + 1).filter((event) => (event.relay === 'answer' && event.relayKind === 'review')
    || (/ 검증$/.test(event.source ?? '') && event.kind === 'result'));
  if (!answers.length) return null;
  const last = answers.at(-1);
  const by = last.source ? last.source.replace(/ 검증$/, '') : providerLabel(last.relayFrom);
  const rounds = answers.filter((event) => event.relay === 'answer' && event.delivered !== false).length;
  const passed = isPassedReview(last);
  const label = passed
    ? `✓ ${by} 검토${rounds ? ` 지적 ${rounds}회 반영` : ' 통과'}`
    : rounds ? `${by} 검토 지적 ${rounds}회 반영 · 지적 남음` : `${by} 검토 지적 남음`;
  return { label, passed, title: `${by} 마지막 검토 답:
${String(last.text ?? '').slice(0, 600)}` };
}

// groupEvents 결과를 사용자 지시(주고받은 relay 가 아닌 user 기록)마다 턴으로 묶고, 턴별 요약을 계산
export function buildTurns(items, { cwd = '', provider = '' } = {}) {
  const turns = [];
  for (const item of items) {
    const startsTurn = item.type === 'event' && item.event.kind === 'user' && !item.event.relay;
    if (startsTurn || turns.length === 0) {
      const at = itemStartAt(item) ?? '';
      turns.push({ key: `${at}:${startsTurn ? item.event.source ?? '' : 'head'}`, startAt: at, user: startsTurn ? item.event : null, items: [] });
    }
    turns.at(-1).items.push(item);
  }
  const peer = providerLabel(otherProvider(provider));
  turns.forEach((turn, index) => {
    turn.index = index;
    turn.lastAt = itemAt(turn.items.at(-1)) ?? turn.startAt;
    turn.finalIndex = turn.items.findLastIndex(isAnswerItem);
    const finalEvent = turn.finalIndex >= 0 ? turn.items[turn.finalIndex].event : null;
    turn.finalEvent = finalEvent;
    turn.review = reviewNoteOf(turn.items.flatMap((item) => (item.type === 'tools' ? item.events : [item.event])));
    const files = [];
    const steps = [];
    const stages = [];
    let costUsd = 0;
    let hasCost = false;
    let contextTokens = 0;
    const pushStep = (step) => {
      const last = steps.at(-1);
      if (last && last.kind === step.kind && last.label === step.label) return;
      steps.push(step);
    };
    for (const item of turn.items) {
      if (item.type === 'tools') {
        const edited = [...new Set(item.events.flatMap(editedPathsOf).map((filePath) => relativeToCwd(filePath, cwd)))];
        edited.forEach((filePath) => !files.includes(filePath) && files.push(filePath));
        if (edited.length) {
          const last = steps.at(-1);
          if (last?.kind === 'edit') last.paths = [...new Set([...last.paths, ...edited])];
          else steps.push({ kind: 'edit', paths: edited });
        }
        continue;
      }
      if (item.type === 'turn') {
        if (item.event.turnCostUsd != null) {
          costUsd += item.event.turnCostUsd;
          hasCost = true;
        }
        if (item.event.contextTokens) contextTokens = item.event.contextTokens;
        continue;
      }
      const { event } = item;
      const from = providerLabel(event.relayFrom);
      if (event.kind === 'stage') {
        stages.push(event);
        if (/작업 검토 (요청 )?전달/.test(event.text)) pushStep({ kind: 'review', label: `→ ${peer} 검토 요청` });
        // 작업의 Codex 검증 단계 (server/index.js verifyWithCodex 의 단계 안내)
        else if (/^(Codex|Claude) (감사|반영 확인) 통과/.test(event.text)) pushStep({ kind: 'pass', label: '✓ 검증 통과' });
        else if (/^(Codex|Claude) (감사|반영 확인)에서 지적이 남았습니다/.test(event.text)) pushStep({ kind: 'issue', label: '지적 남음 (검증 종료)' });
      } else if (event.kind === 'error' || event.isError) {
        pushStep({ kind: 'error', label: '오류' });
      } else if (event.relay === 'request') {
        // 작업이 Codex 에게 보낸 검증 요청은 이 로그의 AI 가 보낸 것(relayFrom = 이 작업 AI)
        const own = event.relayFrom === provider;
        const target = own ? peer : from;
        pushStep({ kind: event.relayKind === 'review' ? 'review' : 'request', label: `${own ? '→' : '←'} ${target} ${event.relayKind === 'review' ? '검토 요청' : '요청'}` });
      } else if (event.relay === 'answer') {
        if (event.relayKind === 'review') {
          pushStep(isPassedReview(event) ? { kind: 'pass', label: '✓ 검토 통과' }
            : event.delivered === false ? { kind: 'issue', label: '지적 남음 (검토 종료)' } : { kind: 'issue', label: '검토 지적' });
        }
        else pushStep({ kind: 'request', label: `← ${from || '상대'} 답변` });
      } else if (isAnswerItem(item) && splitPeerBlock(event.text).request) {
        pushStep({ kind: 'request', label: `→ ${event.source ? providerLabel(provider) : peer} 요청` });
      }
    }
    turn.files = files;
    turn.steps = steps.map((step) => (step.kind === 'edit'
      ? { kind: 'edit', label: `수정 ${step.paths.length}파일`, title: step.paths.join('\n') }
      : step));
    turn.stages = stages;
    turn.costUsd = hasCost ? costUsd : null;
    turn.contextTokens = contextTokens;
    const finalBody = finalEvent ? splitPeerBlock(finalEvent.text).body : '';
    turn.question = Boolean(finalEvent) && !finalEvent.source && endsWithQuestion(finalBody);
  });
  return turns;
}

// ── 턴 펼침 상태 · 읽던 위치 유지 · 목차 이동 ──
// 접고 펼칠 때 기준 요소(턴 머리)가 화면에서 같은 자리에 머물도록 스크롤을 보정
export function useHubTurns({ turns, logRef, readMark, forceExpand }) {
  const [state, setState] = useState({ all: null, keys: {} });
  const anchorRef = useRef(null);
  const pendingScrollRef = useRef(null);
  const headOf = (key) => logRef.current?.querySelector(`[data-turn-key="${CSS.escape(key)}"]`);
  const isDefaultOpen = (turn) => turn.index >= turns.length - RECENT_TURNS || (readMark != null && turn.lastAt > readMark);
  const isExpanded = (turn) => forceExpand || (state.keys[turn.key] ?? state.all ?? isDefaultOpen(turn));
  const keepAnchor = (key) => {
    const element = key && headOf(key);
    if (element) anchorRef.current = { key, top: element.getBoundingClientRect().top };
  };
  useLayoutEffect(() => {
    const log = logRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (log && anchor) {
      const element = headOf(anchor.key);
      if (element) log.scrollTop += element.getBoundingClientRect().top - anchor.top;
    }
    const pending = pendingScrollRef.current;
    pendingScrollRef.current = null;
    if (log && pending) {
      const target = pending === 'final' ? [...log.querySelectorAll('.event-final')].at(-1) : headOf(pending);
      if (target) log.scrollTop += target.getBoundingClientRect().top - log.getBoundingClientRect().top - 4;
    }
  });
  const toggle = (turn) => {
    keepAnchor(turn.key);
    setState((previous) => ({ ...previous, keys: { ...previous.keys, [turn.key]: !isExpanded(turn) } }));
  };
  // 모두 펼치기·접기: 화면 맨 위에 걸친 턴을 기준으로 위치 유지
  const setAll = (open) => {
    const log = logRef.current;
    const logTop = log?.getBoundingClientRect().top ?? 0;
    const visible = [...(log?.querySelectorAll('.hub-turn') ?? [])].find((element) => element.getBoundingClientRect().bottom > logTop);
    keepAnchor(visible?.dataset.turnSection);
    setState({ all: open, keys: {} });
  };
  const jumpTo = (key) => {
    pendingScrollRef.current = key;
    setState((previous) => ({ ...previous, keys: { ...previous.keys, [key]: true } }));
  };
  const jumpToFinal = () => {
    const last = turns.at(-1);
    pendingScrollRef.current = 'final';
    setState((previous) => (last ? { ...previous, keys: { ...previous.keys, [last.key]: true } } : { ...previous }));
  };
  const anyCollapsed = turns.some((turn) => !isExpanded(turn));
  return { isExpanded, toggle, setAll, jumpTo, jumpToFinal, anyCollapsed };
}

// 처음 연 시점의 '마지막으로 읽은 기록 시각'. 맨 아래를 보고 있으면 최신 기록 시각으로 갱신 (다음에 열 때 기준)
export function useReadMark(sessionId) {
  const storageKey = sessionId ? `hub:read:${sessionId}` : null;
  const [mark] = useState(() => (storageKey ? localStorage.getItem(storageKey) : null));
  const save = (at) => {
    if (storageKey && at) localStorage.setItem(storageKey, at);
  };
  return [mark, save];
}

// 툴바: 지시 목차 · 최종 답으로 · 이전 턴 모두 펼치기/접기
// 목차는 고르는 즉시 이동하는 동작이라 선택 칸 대신 메뉴
export function HubTurnNav({ turns, nav }) {
  if (turns.length === 0) return null;
  return (
    <div className="hub-turn-nav">
      <DropdownMenu
        button={{ label: `지시 목차 (${turns.length})`, size: 'sm', variant: 'secondary', tooltip: '지시 목차: 고르면 그 턴으로 이동 (턴 사이 이동: 로그를 누른 뒤 [ ])' }}
        menuMaxHeight={420}
        items={turns.map((turn) => ({
          id: turn.key,
          label: `${turn.index + 1}. ${timeOf(turn.startAt)} ${turn.user ? firstLineOf(turn.user.text).slice(0, 60) : '(지시 전 기록)'}`,
          onClick: () => nav.jumpTo(turn.key),
        }))}
      />
      <Button size="sm" variant="secondary" label="최종 답으로" tooltip="마지막 턴의 최종 답 시작 위치로 이동" onClick={nav.jumpToFinal} />
      {turns.length > 1 && (
        <Button size="sm" variant="secondary" label={nav.anyCollapsed ? '모두 펼치기' : '지난 턴 접기'} tooltip="지난 턴을 모두 펼치거나 접습니다 (읽던 위치 유지)" onClick={() => nav.setAll(nav.anyCollapsed)} />
      )}
    </div>
  );
}

function gapText(ms) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}분 뒤`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간${minutes % 60 ? ` ${minutes % 60}분` : ''} 뒤`;
  return `${Math.floor(hours / 24)}일 뒤`;
}

const formatCost = (usd) => `$${usd.toFixed(usd >= 1 ? 2 : 4)}`;
const formatTokensShort = (tokens) => (tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens));

// 턴 카드 목록. renderItem(item, key, opts) 는 EventLog 의 기록 표시(EventRow·ToolGroup)
// opts: { final, clampable, hub } — hub 는 EventRow 가 HubMessage 로 그릴 때 쓰는 값
export function HubTurnList({ turns, nav, running, busy, resultsOnly, readMark, provider, renderItem, onSuggest, onFocusInput }) {
  let dividerShown = false;
  const lastTurn = turns.at(-1);
  return turns.map((turn) => {
    const expanded = nav.isExpanded(turn);
    const isLast = turn === lastTurn;
    const previous = turns[turn.index - 1];
    const gap = previous && turn.startAt && previous.lastAt ? Date.parse(turn.startAt) - Date.parse(previous.lastAt) : 0;
    const newDay = previous && new Date(turn.startAt).toDateString() !== new Date(previous.startAt).toDateString();
    const finalShown = turn.finalIndex >= 0 && !(isLast && running);
    const body = [];
    turn.items.forEach((item, index) => {
      const isFinal = index === turn.finalIndex;
      // 단계 안내·비용 줄은 턴 끝 한 줄(hub-turn-meta)로 모음
      if (item.type === 'turn' || (item.type === 'event' && item.event.kind === 'stage')) return;
      // 검증 요청·답·피드백은 숨기고 최종 답 머리에 검토 표시만 (hub.review)
      if (isReviewItem(item)) return;
      // 결과만 보기에서도 오류는 숨기지 않음: 실패한 도구(권한 거부 포함)가 든 작업 과정 묶음과 오류 기록은 남김
      if (resultsOnly) {
        const keep = item.type === 'tools'
          ? item.events.some((event) => event.isError || event.kind === 'error')
          : item.event.kind === 'user' || item.event.relay || item.event.kind === 'error' || item.event.isError || isFinal;
        if (!keep) return;
      }
      if (!dividerShown && readMark && itemStartAt(item) > readMark) {
        dividerShown = true;
        body.push(<div key="unread" className="hub-unread-divider" role="separator">여기부터 새로움</div>);
      }
      let peerStatus = null;
      if (isAnswerItem(item) && splitPeerBlock(item.event.text).request) {
        const later = turn.items.slice(index + 1);
        const answered = later.some((next) => next.type === 'event' && ((next.event.relay === 'answer' && next.event.relayKind !== 'review') || (next.event.source && next.event.source !== item.event.source && isAnswerItem(next))));
        peerStatus = answered ? { kind: 'done', label: '답변 받음' } : isLast && busy ? { kind: 'waiting', label: '답변 기다리는 중' } : { kind: 'none', label: '답변 없음' };
      }
      body.push(renderItem(item, index, {
        final: isFinal && finalShown,
        // 받은 답변은 RelayAnswer 가 따로 줄이고, 받은 요청(검토 요청 포함)은 길면 '더 보기'
        clampable: !isFinal && item.event?.relay !== 'answer',
        hub: { provider, peerStatus, headline: isFinal, question: isFinal && isLast && turn.question && !busy, review: isFinal ? turn.review : null },
      }));
    });
    const quickReplies = isLast && turn.question && !busy && expanded;
    const metaParts = [
      turn.costUsd != null && { key: 'cost', text: `비용 ${formatCost(turn.costUsd)}`, title: '이 턴 응답들의 추정 비용 합계' },
      turn.contextTokens > 0 && { key: 'context', text: `맥락 ${formatTokensShort(turn.contextTokens)}`, title: '이 턴 마지막 응답 시점의 맥락 크기' },
    ].filter(Boolean);
    const userLine = turn.user ? firstLineOf(turn.user.text) : '지시 전 기록';
    const finalLine = turn.finalEvent ? firstLineOf(splitPeerBlock(turn.finalEvent.text).body) : '';
    return (
      <React.Fragment key={turn.key}>
        {(gap >= TURN_GAP_MS || newDay) && (
          <div className="hub-turn-gap" role="separator">
            {gap >= TURN_GAP_MS ? `${gapText(gap)} · ` : ''}{new Date(turn.startAt).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </div>
        )}
        <section className={`hub-turn ${expanded ? '' : 'hub-turn-collapsed'} ${isLast && running ? 'hub-turn-running' : ''}`} data-turn-section={turn.key}>
          <div className="hub-turn-head" data-turn-key={turn.key} data-at={turn.startAt}>
            <button type="button" className="hub-turn-toggle" onClick={() => nav.toggle(turn)} aria-expanded={expanded} title={expanded ? '이 턴 접기' : '이 턴 펼치기'}>
              <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
              <span className="hub-turn-number">#{turn.index + 1}</span>
              <span className="hub-turn-time">{timeOf(turn.startAt)}</span>
              <span className="hub-turn-title" title={turn.user?.text}>{turn.user?.source ? `${turn.user.source} · ` : ''}{userLine}</span>
            </button>
          </div>
          {expanded
            ? (
              <div className="hub-turn-body">
                {body}
                {quickReplies && (
                  <div className="hub-quick-replies" role="group" aria-label="질문에 빠르게 답하기 (입력창에 채움)">
                    <span>질문에 답하기:</span>
                    <Button size="sm" variant="secondary" label="네, 진행" onClick={() => onSuggest?.('네, 그렇게 진행해 주세요.')} />
                    <Button size="sm" variant="secondary" label="아니요" onClick={() => onSuggest?.('아니요, 진행하지 마세요.')} />
                    <Button size="sm" variant="ghost" label="직접 답하기" onClick={() => onFocusInput?.()} />
                  </div>
                )}
                {metaParts.length > 0 && (
                  <div className="hub-turn-meta">
                    {metaParts.map((part) => <span key={part.key} title={part.title}>{part.text}</span>)}
                  </div>
                )}
              </div>
            )
            : finalLine && <p className="hub-turn-preview">→ {finalLine}</p>}
        </section>
      </React.Fragment>
    );
  });
}

// ── 기록 한 줄의 허브 표시 (EventRow 가 hub 옵션이 있을 때 사용) ──

function AnswerBody({ text, headline }) {
  const parsed = parseAnswer(text);
  const showHeadline = headline && parsed.headline;
  if (!showHeadline && parsed.sections.length === 0) return <Markdown text={text} />;
  const lead = showHeadline ? parsed.intro : parsed.preamble;
  return (
    <div className="hub-answer">
      {showHeadline && <div className="hub-headline"><Markdown text={parsed.headline} /></div>}
      {lead && <Markdown text={lead} />}
      {parsed.sections.map((section, index) => (
        <div key={index} className={`hub-section hub-section-${SECTION_CLASS[section.name] ?? 'other'}`}>
          <div className="hub-section-label">{section.name}</div>
          <Markdown text={section.text} />
        </div>
      ))}
    </div>
  );
}

const PEER_STATUS_VARIANT = { done: 'success', waiting: 'info', none: 'neutral' };
function PeerRequestCard({ request, to, status }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="hub-peer-card">
      <div className="hub-peer-card-head">
        <span className="hub-peer-card-to">→ {to} 에게 요청</span>
        {status && <Badge variant={PEER_STATUS_VARIANT[status.kind] ?? 'neutral'} label={status.label} />}
        <Button size="sm" variant="ghost" label={open ? '접기' : '요청 전문'} aria-expanded={open} onClick={() => setOpen(!open)} />
      </div>
      {open ? <Markdown text={request} /> : <p className="hub-peer-card-preview">{firstLineOf(request)}</p>}
    </div>
  );
}

// 받은 답변(relay answer)은 보낸 쪽 구역에 원문이 있으므로 앞부분만. 펼치거나 상대 구역의 원문으로 이동
function RelayAnswer({ event, onShowSource }) {
  const [open, setOpen] = useState(false);
  const plain = plainText(event.text);
  const long = plain.length > RELAY_PREVIEW_CHARS;
  return (
    <div className="hub-relay-answer">
      {open || !long ? <Markdown text={event.text} /> : <p className="hub-relay-preview">{plain.slice(0, RELAY_PREVIEW_CHARS)}…</p>}
      <div className="hub-relay-actions">
        {long && <Button size="sm" variant="ghost" label={open ? '접기' : '전문 펼치기'} aria-expanded={open} onClick={() => setOpen(!open)} />}
        <Button size="sm" variant="ghost" label="원문 보기" tooltip={`${providerLabel(event.relayFrom)} 가 이 답을 쓴 위치로 이동`} onClick={(clickEvent) => onShowSource(clickEvent.currentTarget)} />
      </div>
    </div>
  );
}

export function HubMessage({ event, hub }) {
  if (event.relay === 'answer' && event.relayKind !== 'check' && event.relayKind !== 'step') {
    return <RelayAnswer event={event} onShowSource={(target) => scrollLogTo(target.closest('.event-log'), event.at, { before: true })} />;
  }
  if (event.relay) return <Markdown text={event.text} />;
  const { body, request } = splitPeerBlock(event.text);
  const to = providerLabel(event.source ? hub.provider : otherProvider(hub.provider));
  return (
    <>
      {body.trim() && <AnswerBody text={body} headline={hub.headline} />}
      {request && <PeerRequestCard request={request} to={to} status={hub.peerStatus} />}
    </>
  );
}

// 자동 검토 '문제 없음' 통과는 한 줄 배지. 펼치면 검토 원문
export function HubPassedRow({ event, mark }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="event event-hub-passed" data-at={event.at} data-log-mark={mark ?? undefined}>
      <Button
        size="sm"
        variant="ghost"
        icon={<Icon name="check" size={14} />}
        label={event.relayFrom ? `${providerLabel(event.relayFrom)} 검토 통과` : `${event.source} 통과`}
        endContent={<span className="event-time">{timeOf(event.at)}</span>}
        aria-expanded={open}
        tooltip="자동 검토가 문제를 찾지 못해 원래 AI 에게 전달하지 않고 끝났습니다. 눌러서 검토 원문 보기"
        onClick={() => setOpen(!open)}
      />
      {open && <div className="event-text"><Markdown text={event.text} /></div>}
    </div>
  );
}

// 로그 안에서 시각 at 의 기록(없으면 그 직전 기록)을 가운데로 스크롤하고 잠깐 윤곽 표시
// before: at 보다 앞선 기록만 (받은 답변의 원문은 그보다 먼저 쓰였으므로)
export function scrollLogTo(logElement, at, { before = false } = {}) {
  if (!logElement) return;
  const target = Date.parse(at);
  let found = null;
  for (const element of logElement.querySelectorAll('[data-at]')) {
    const time = Date.parse(element.getAttribute('data-at'));
    if (before ? time < target : time <= target) found = element;
    else break;
  }
  const log = found?.closest('.event-log');
  if (!log) return;
  // 두 구역을 함께 부드럽게 스크롤 (scrollIntoView 를 연달아 부르면 브라우저가 앞의 스크롤을 취소할 수 있어 로그 칸을 직접 이동)
  const offset = found.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop;
  log.scrollTo({ top: Math.max(0, offset - log.clientHeight / 2 + found.offsetHeight / 2), behavior: 'smooth' });
  found.classList.add('hub-flow-target');
  setTimeout(() => found.classList.remove('hub-flow-target'), 1500);
}
