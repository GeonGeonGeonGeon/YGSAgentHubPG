import { useEffect, useState } from 'react';
import { taskReports } from '../../shared/workflow.js';
import { toolCaption } from './util.js';

// 오른쪽 작업 패널 공용 계산 (화면 전용, 서버 데이터는 그대로 사용)

const EDIT_TOOL_PATTERN = /^(Edit|MultiEdit|Write|NotebookEdit|file_change|shell_change)\b/;
const SUBAGENT_TOOLS = new Set(['Task', 'Agent']);

// 일정 간격으로 현재 시각을 갱신해 "n초 전"·경과 시간을 다시 그리게 함. active 가 false 면 멈춤
export function useNow(intervalMs, active = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, active]);
  return now;
}

export const shortSeconds = (milliseconds) => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 5) return '방금';
  if (seconds < 60) return `${seconds}초 전`;
  return `${Math.floor(seconds / 60)}분 전`;
};

const fileNameOf = (filePath) => String(filePath ?? '').replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? '';

// 도구 기록 한 줄("Edit {json}", "Bash {json}", "shell 명령", "file_change update a.js") → { name, target }
export function parseToolEvent(event) {
  if (event?.kind !== 'tool' || typeof event.text !== 'string') return null;
  const spaceIndex = event.text.indexOf(' ');
  const name = spaceIndex === -1 ? event.text : event.text.slice(0, spaceIndex);
  const rest = spaceIndex === -1 ? '' : event.text.slice(spaceIndex + 1);
  let input = null;
  try { input = JSON.parse(rest); } catch { input = null; }
  if (input && typeof input === 'object') {
    // 셸·에디터 변경 감지 기록 (server/shell-changes.js)
    if (name === 'shell_change' && Array.isArray(input.files)) {
      const names = input.files.map((file) => fileNameOf(file.path));
      return { name: '셸·에디터 변경', target: `파일 ${input.files.length + (input.omitted ?? 0)}개`, detail: names.join(', ') };
    }
    const filePath = input.file_path ?? input.notebook_path ?? input.path;
    if (filePath) return { name, target: fileNameOf(filePath), detail: String(filePath) };
    if (input.command) return { name, target: String(input.command).replace(/\s+/g, ' ').slice(0, 60), detail: String(input.command) };
    if (input.pattern) return { name, target: String(input.pattern).slice(0, 60), detail: String(input.pattern) };
    if (input.description) return { name, target: String(input.description).slice(0, 60), detail: String(input.description) };
    if (input.subagent_type) return { name, target: String(input.subagent_type), detail: String(input.subagent_type) };
  }
  return { name, target: rest.replace(/\s+/g, ' ').slice(0, 60), detail: rest };
}

// 가장 최근 도구 기록. 실행 중 패널 상단 "지금 하는 일"·작업 머리 자막에 사용 (caption: 사람 말 한 줄, util.js toolCaption)
// 검증 AI(source 표시, 예 'Codex 검증')의 도구 기록이면 자막 앞에 그 이름을 붙임
export function latestActivity(events) {
  for (let index = (events?.length ?? 0) - 1; index >= 0 && index >= events.length - 60; index -= 1) {
    const event = events[index];
    const parsed = parseToolEvent(event);
    if (parsed) return { ...parsed, caption: `${event.source ? `${event.source} · ` : ''}${toolCaption(event.text)}`, at: event.at };
  }
  return null;
}

// 마지막 파일 수정 도구 기록의 순번. 값이 바뀌면 변경 파일 목록을 바로 다시 받는 신호
export function lastEditSeq(events) {
  for (let index = (events?.length ?? 0) - 1; index >= 0 && index >= events.length - 300; index -= 1) {
    const event = events[index];
    if (event.kind === 'tool' && EDIT_TOOL_PATTERN.test(event.text ?? '')) return event.seq ?? index;
  }
  return -1;
}

// 작업 기록에서 뽑은 실행 통계
export function runStats(events) {
  let tools = 0;
  let subagents = 0;
  let firstAt = null;
  let lastResult = null;
  for (const event of events ?? []) {
    if (!firstAt && event.at) firstAt = event.at;
    if (event.kind === 'tool') {
      tools += 1;
      if (SUBAGENT_TOOLS.has(String(event.text ?? '').split(' ')[0])) subagents += 1;
    } else if (event.kind === 'result' && !event.source) lastResult = event;
  }
  // reports: 사용자 지시에 대한 보고(main)와 Codex 지적 반영 보고(followUps)
  return { tools, subagents, firstAt, lastResult, reports: taskReports(events) };
}

// ── 범위 밖 수정 경고 (서버 sessionChanges 의 flags) ──
// outOfScope: 하위 작업 수정 범위 밖, unplanned: 체크리스트 어느 항목의 대상 파일에도 없음
export function outOfScopeLabel(file) {
  if (file.flags?.includes('outOfScope')) return { text: '범위 밖', title: '하위 작업의 수정 범위 밖 파일입니다. 같은 폴더의 다른 하위 작업과 겹쳤을 수 있으니 확인하세요' };
  if (file.flags?.includes('unplanned')) return { text: '계획 밖', title: '체크리스트 어느 항목의 대상 파일에도 없는 파일입니다 (요청 범위 밖 수정일 수 있음)' };
  return null;
}
export const outOfScopeFiles = (files) => (files ?? []).filter((file) => outOfScopeLabel(file));

// ── 경로 비교 (계획 파일 ↔ 변경 파일) ──
const normalizePath = (filePath) => String(filePath ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();

// 한쪽이 절대 경로여도 맞도록 끝 경로 조각 기준으로 비교. 계획 경로가 상위 폴더면 그 아래 파일도 같은 대상
export function samePath(changedPath, plannedPath) {
  const changed = normalizePath(changedPath);
  const planned = normalizePath(plannedPath);
  if (!changed || !planned) return false;
  return changed === planned || changed.endsWith(`/${planned}`) || planned.endsWith(`/${changed}`)
    || changed.startsWith(`${planned}/`) || changed.includes(`/${planned}/`);
}

// 체크리스트 최상위 항목(번호 1부터)과 그 세부 작업이 가진 파일 목록
export function planItems(checklist) {
  return (checklist ?? []).map((item, index) => ({
    number: index + 1,
    id: item.id,
    label: item.label,
    files: [...(item.files ?? []), ...(item.steps ?? []).flatMap((step) => step.files ?? [])],
  }));
}

export const planItemsOfFile = (items, filePath) => items.filter((item) => item.files.some((planned) => samePath(filePath, planned)));

// ── 변경 파일 정렬·그룹 ──
export const FILE_SORTS = [
  ['order', '수정한 순서'],
  ['recent', '최근 수정 순'],
  ['size', '변경 줄 수 순'],
  ['name', '이름 순'],
];
const sizeOf = (file) => (file.added ?? 0) + (file.removed ?? 0);
const lastEditAt = (file) => String(file.edits?.at(-1)?.at ?? '');
export const dirOf = (filePath) => (filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '');

export function sortFiles(files, sortId) {
  const list = [...files];
  if (sortId === 'recent') list.sort((a, b) => lastEditAt(b).localeCompare(lastEditAt(a)));
  else if (sortId === 'size') list.sort((a, b) => sizeOf(b) - sizeOf(a));
  else if (sortId === 'name') list.sort((a, b) => a.path.localeCompare(b.path));
  return list;
}

// 정렬된 파일을 폴더별로 묶음. 폴더 순서는 정렬 결과에서 먼저 나온 파일 기준
export function groupByFolder(files) {
  const groups = [];
  for (const file of files) {
    const dir = dirOf(file.path);
    let group = groups.find((candidate) => candidate.dir === dir);
    if (!group) { group = { dir, files: [] }; groups.push(group); }
    group.files.push(file);
  }
  return groups;
}

// 확장자별 색 (파일 아이콘 점)
const EXTENSION_COLORS = {
  cs: '#6aa8f0', js: '#e0c452', jsx: '#4fc1c9', ts: '#4f8fd9', tsx: '#4fc1c9', json: '#c9a94a', md: '#aab3c2',
  css: '#e07ab8', html: '#e08a52', prefab: '#b48cf0', unity: '#b48cf0', asset: '#b48cf0', meta: '#6b7280', csv: '#57c27a', shader: '#e07ab8',
  mat: '#e08a52', anim: '#b48cf0', controller: '#b48cf0', asmdef: '#6aa8f0',
};
export const extensionColor = (filePath) => EXTENSION_COLORS[fileNameOf(filePath).split('.').at(-1)?.toLowerCase()] ?? '#8f98a8';

// 파일 종류 표식 글자 (변경 파일 목록). 목록에 없는 확장자는 앞 3글자 대문자
const EXTENSION_KINDS = {
  cs: ['C#', 'C# 스크립트'], prefab: ['PFB', 'Unity 프리팹'], unity: ['SCN', 'Unity 씬'], csv: ['CSV', '데이터 테이블'], mat: ['MAT', '머티리얼'],
  asset: ['AST', 'Unity 에셋'], meta: ['META', 'Unity 메타 파일'], shader: ['SHD', '셰이더'], anim: ['ANI', '애니메이션'], controller: ['CTL', '애니메이터 컨트롤러'],
  asmdef: ['ASM', '어셈블리 정의'], js: ['JS', 'JavaScript'], jsx: ['JSX', 'React'], ts: ['TS', 'TypeScript'], tsx: ['TSX', 'React'], json: ['{}', 'JSON'],
  md: ['MD', '문서'], css: ['CSS', '스타일'], html: ['HTM', 'HTML'], png: ['IMG', '이미지'], jpg: ['IMG', '이미지'], txt: ['TXT', '글'],
};
export function fileKindOf(filePath) {
  const name = fileNameOf(filePath);
  const extension = name.includes('.') ? name.split('.').at(-1).toLowerCase() : '';
  const [label, title] = EXTENSION_KINDS[extension] ?? [extension ? extension.slice(0, 3).toUpperCase() : '·', extension ? `.${extension} 파일` : '확장자 없음'];
  return { label, title, color: extensionColor(filePath) };
}

// ── 패널 보고서 (Markdown) ──
export function buildPanelReport({ session, files, verification, remaining }) {
  const lines = [`# ${session.title}`, ''];
  if (session.completionCriteria) lines.push('## 완료 조건', '', session.completionCriteria, '');
  lines.push('## 검증 결과', '', verification || '별도 검증 보고 없음', '');
  lines.push('## 남은 문제', '', remaining || '별도 보고 없음', '');
  if (session.nextAction) lines.push('## 이어할 일', '', session.nextAction, '');
  if (files.length) {
    lines.push('## 변경 파일', '');
    for (const file of files) {
      const stats = file.added == null ? '' : ` (+${file.added} −${file.removed})`;
      lines.push(`- \`${file.path}\`${stats}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
