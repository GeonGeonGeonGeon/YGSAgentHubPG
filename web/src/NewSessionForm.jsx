import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Selector } from '@astryxdesign/core/Selector';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { Token } from '@astryxdesign/core/Token';
import * as api from './api.js';
import { ClarifyPanel } from './ClarifyPanel.jsx';
import { SplitPanel } from './SplitPanel.jsx';
import { RoleModelSelect } from './ModelSelect.jsx';
import { AttachmentBar, useAttachments } from './attachments.jsx';
import { Icon } from './icons.jsx';
import { TitleRow } from './Usage.jsx';
import { PURPOSES, STATUS_LABELS, folderName, residentLabel, residentName, useStoredState } from './util.js';
import { categoryGroups } from '../../shared/workflow.js';
import { DEFAULT_ROLE_MODELS, ROLES, normalizeRoleModels } from '../../shared/role-models.js';

// 실행 방식 (single 단일 실행 · hub 허브 관리). 방식별 안내 문구는 2026-10-28 사용자 요청으로 화면에서 뺌
const MODES = new Set(['single', 'hub']);

const INSTALL_HINTS = {
  claude: '설치 후 터미널에서 `claude` 를 한 번 실행해 로그인',
  codex: '`npm i -g @openai/codex` 설치 후 `codex login` 으로 ChatGPT 계정 로그인',
};

// noSubagents: 서브에이전트 사용 안 함. budgetUsd: 비용 한도 (0 이면 없음)
const DEFAULT_OPTIONS = { timeLimitMinutes: 0, noSubagents: false, budgetUsd: 0, autoSubtasks: false, subtaskPlanParallel: true, readOnly: false };
// 2026-11-24 검증 기본값을 솔·high → 루나·high 로 바꾸며 저장 키를 roleModels2 → roleModels3 로 옮김. 사용자가 고른 값은 유지하고,
// 저장값 전체가 예전 기본값(메인 opus:high + 검증 Codex gpt-6.2-sol:high)일 때만 검증을 새 기본값으로 바꿈 (컴포넌트가 저장값을 읽기 전에 한 번 실행)
(function migrateRoleModels() {
  try {
    const old = localStorage.getItem('newTask:roleModels2');
    if (old === null) return;
    localStorage.removeItem('newTask:roleModels2');
    if (localStorage.getItem('newTask:roleModels3') !== null) return;
    const models = normalizeRoleModels(JSON.parse(old));
    const wasOldDefault = models.main.provider === 'claude' && models.main.model === 'opus:high' && models.review.provider === 'codex' && models.review.model === 'gpt-6.2-sol:high';
    if (wasOldDefault) models.review = { ...DEFAULT_ROLE_MODELS.review };
    localStorage.setItem('newTask:roleModels3', JSON.stringify(models));
  } catch { /* 저장값이 깨졌으면 기본값으로 시작 */ }
})();
const TIME_LIMIT_CHOICES = [0, 10, 30, 60, 120];
const BUDGET_CHOICES = [0, 0.5, 1, 2, 5, 10];
// Astryx Selector 선택지 (값은 문자열이라 숫자 한도는 바꿀 때 Number 로 되돌림)
const MODE_OPTIONS = [{ value: 'single', label: '단일 실행' }, { value: 'hub', label: '허브 관리 (AgentHubPG 프로젝트, 병렬 즉시 실행)' }];
const TIME_LIMIT_OPTIONS = TIME_LIMIT_CHOICES.map((minutes) => ({ value: String(minutes), label: minutes ? `${minutes}분 넘으면 중단` : '제한 없음' }));
const BUDGET_OPTIONS = BUDGET_CHOICES.map((usd) => ({ value: String(usd), label: usd ? `$${usd} 넘으면 중단` : '제한 없음' }));
const PURPOSE_OPTIONS = PURPOSES.map((candidate) => ({ value: candidate.id, label: candidate.label }));
// 선행 작업으로 고를 수 있는 상태 (아직 끝나지 않았거나 확인 대기)
const DEPENDABLE_STATUSES = new Set(['preparing', 'queued', 'running', 'waiting', 'completed']);
const DEPENDENCY_CHOICES_MAX = 30;

// 새 작업 초안 (요청 글·되묻기 질문과 고른 답·쪼개기 후보·진행 중 표시): 공간마다 따로, 이 탭이 살아 있는 동안만 메모리에 둠 (2026-11-23)
// 공간 = 폼 종류(새 작업 화면 / 홈 빠른 입력) + 허브 폴더 작업(Alt+J) / 그 밖 프로젝트(Alt+N). 다른 화면으로 갔다 와도 이어서 씀
// 되묻기·나눠 보기 응답은 화면을 떠난 뒤 도착해도 시작한 공간의 초안에 들어감. 제출하면 그 공간만 비움
// submitting: 작업 생성 요청 중 (화면을 떠났다 와도 중복 제출을 막음). cwd: 이 공간에서 고른 프로젝트
const EMPTY_DRAFT = { prompt: '', clarifyState: null, clarifying: false, clarifyNote: '', clearedPrompt: null, splitState: null, splitting: false, splitNote: '', submitting: false };
const drafts = new Map();
const draftListeners = new Set();
const draftOf = (key) => drafts.get(key) ?? EMPTY_DRAFT;
const updateDraft = (key, patch) => {
  const previous = draftOf(key);
  drafts.set(key, { ...previous, ...(typeof patch === 'function' ? patch(previous) : patch) });
  draftListeners.forEach((listener) => listener());
};
const subscribeDrafts = (listener) => { draftListeners.add(listener); return () => draftListeners.delete(listener); };
// 새 작업 화면의 일반 프로젝트 공간(Alt+N)에 쓰던 초안이 있으면 그 프로젝트 (App 의 Alt+N 이 맨 위 프로젝트 대신 이리로 감)
export const newTaskDraftProject = () => {
  const draft = drafts.get('form:single');
  return draft && (draft.prompt.trim() || draft.clarifyState || draft.splitState || draft.clarifying) ? draft.cwd || null : null;
};

// settings·saveSettings 는 App 에서 공유. saveSettings 는 실패 시 예외
// workspace: 사이드바에서 고른 프로젝트. 고르면 경로 기본값이 됨
export function NewSessionForm({ providers, settings, settingsLoaded, saveSettings, workspace, sessions, prefill, isFirstUse, onCreated, quickStart = false }) {
  const [storedMode, setStoredMode] = useStoredState('newTask:mode', 'single');
  const [projectPath, setProjectPath] = useStoredState('newTask:projectPath', '');
  // 허브 관리 작업 = 프로젝트가 허브 폴더(AgentHubPG, settings.hubDir)인 작업 (2026-11-13). 실행 방식 '허브 관리' 를 고르면 프로젝트가 허브 폴더로,
  // '단일 실행' 을 고르면 다른 프로젝트로 바뀜 (서버 createTaskSession 도 허브 폴더 작업을 허브 관리 작업으로 만듦)
  // hubDir 를 모르는 예전 서버(재시작 전)는 예전처럼 저장된 실행 방식을 씀
  const hubDir = settings.hubDir ?? '';
  const isHubProject = (dir) => Boolean(hubDir && dir) && dir.trim().replace(/[\\/]+$/, '').toLowerCase() === hubDir.toLowerCase();
  const modeFor = (dir, savedMode) => (hubDir
    ? (isHubProject(dir) ? 'hub' : 'single')
    : (!quickStart && MODES.has(savedMode) ? savedMode : 'single'));
  const mode = modeFor(projectPath, storedMode);
  // 작업 내용은 디스크에 저장하지 않음 (예전에 저장된 초안도 지움). 공간별 메모리 초안(drafts)에서 이어 씀
  const keyForMode = (spaceMode) => `${quickStart ? 'quick' : 'form'}:${spaceMode}`;
  const draftKey = keyForMode(mode);
  const draft = useSyncExternalStore(subscribeDrafts, () => draftOf(draftKey));
  const { prompt, clarifyState, clarifying, clarifyNote, splitState, splitting, splitNote, submitting } = draft;
  const setPrompt = (value) => updateDraft(draftKey, { prompt: value });
  const setSubmitting = (value) => updateDraft(draftKey, { submitting: value });
  // 이 공간을 보여 준 차례 번호: 공간이 바뀌거나 폼이 닫히면 바뀜. 되묻기를 시작한 뒤 한 번이라도 떠났으면 늦은 응답으로 자동 실행하지 않음
  const visit = useRef(0);
  useEffect(() => { visit.current += 1; }, [draftKey]);
  useEffect(() => () => { visit.current = -1; }, []);
  // 공간의 프로젝트를 초안에 적어 둠. Alt+N 은 초안이 있으면 이 프로젝트로 돌아옴 (newTaskDraftProject)
  useEffect(() => {
    if (draftOf(draftKey).cwd !== projectPath) updateDraft(draftKey, { cwd: projectPath });
  }, [draftKey, projectPath]);
  useEffect(() => { localStorage.removeItem('draft:new'); localStorage.removeItem('draft:criteria'); localStorage.removeItem('newTask:models'); localStorage.removeItem('newTask:roleModels'); }, []);
  const [storedOptions, setOptions] = useStoredState('newTask:options', DEFAULT_OPTIONS);
  const options = quickStart ? DEFAULT_OPTIONS : storedOptions;
  // 메인 모델(작업 AI)·검증 모델(검증 AI) { main, review }: 역할마다 Claude·Codex 중 AI 와 모델·effort. 홈 빠른 입력과 새 작업 화면이 같은 값을 씀
  // 처음엔 DEFAULT_ROLE_MODELS(메인 Opus·high, 검증 루나·high), 고친 값은 기억. 기본값을 바꿀 때마다 저장 키를 바꿈 (2026-11-24 newTask:roleModels3, 위 migrateRoleModels 가 고른 값을 옮김)
  // 저장값이 예전 { claude, codex } 형식이어도 역할로 옮겨 읽음 (shared/role-models.js). 빈 모델(기본 모델)은 서버가 목적별 기본 effort
  const [storedModels, setModels] = useStoredState('newTask:roleModels3', DEFAULT_ROLE_MODELS);
  const models = normalizeRoleModels(storedModels);
  const provider = models.main.provider;
  const [dependsOn, setDependsOn] = useState('');
  const [startNow, setStartNow] = useState(false);
  // 빠른 답 선택 (기본 끔, 사용자가 직접 켬). 간편 생성(quickStart)도 쓰게 저장 옵션과 따로 둠. 작업마다 새로
  const [quickChoice, setQuickChoice] = useState(false);
  // 하위 작업으로 만들 부모 작업 id ('하위 작업 추가'·체크리스트에서 넘어옴). 작업마다 고르도록 저장하지 않음
  const [parentId, setParentId] = useState(null);
  // 하위 작업 수정 범위 (한 줄에 하나, 작업 폴더 기준 하위 폴더·파일). 겹치지 않는 하위 작업끼리 병렬 실행. 작업마다 새로 적음
  const [scopeText, setScopeText] = useState('');
  const subtaskParentId = quickStart ? null : parentId;
  const parentSession = subtaskParentId ? sessions.find((session) => session.id === subtaskParentId) : null;
  // 하위 작업이 실제로 실행될 폴더 (부모가 독립 작업 공간이면 그 경로, server/subtasks.js inheritFromParent 의 cwd).
  // projectPath(저장되는 기본 경로)는 바꾸지 않고 화면 표시에만 씀
  const subtaskWorkDir = parentSession?.cwd ?? null;
  const shownPath = subtaskWorkDir ?? projectPath;
  const [showRunSettings, setShowRunSettings] = useState(false);
  // 작업 분야('auto' 면 서버가 요청 글로 추정). 작업마다 고르도록 저장하지 않음
  const [category, setCategory] = useState(() => { try { const id = JSON.parse(localStorage.getItem('filter:category')); return settings.categories?.some(c => c.id === id) ? id : 'auto'; } catch { return 'auto'; } });
  useEffect(() => {
    const select = event => setCategory(event.detail || 'auto');
    window.addEventListener('task-category', select);
    return () => window.removeEventListener('task-category', select);
  }, []);
  const [showAdvanced, setShowAdvanced] = useStoredState('newTask:showAdvanced', false);
  const [managingPaths, setManagingPaths] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  // 새 담당 추가 입력: null 이면 닫힘
  const [newCategory, setNewCategory] = useState(null);
  const [guideDismissed, setGuideDismissed] = useStoredState('guideDismissed', false);
  // 내 프롬프트로 내용을 바꾼 직후 되돌리기용
  const [undoState, setUndoState] = useState(null);
  const attachments = useAttachments();
  const healthCheck = useHealthCheck();
  const { projectPaths, defaultProjectPath } = settings;

  // 프로젝트를 고르면 그 프로젝트의 기본 AI 적용
  // 이펙트가 아니라 고르는 시점에만 적용해, 복제로 넘어온 AI 를 덮어쓰지 않음
  const choosePath = (nextPath) => {
    // 허브 폴더로 바꾸면 마지막 허브 관리 작업의 모델이 기본값 (설정 hubModels, 서버가 허브 작업을 만들 때 저장)
    if (isHubProject(nextPath) && !isHubProject(projectPath)) setModels(settings.hubModels ?? {});
    setProjectPath(nextPath);
  };
  const setMode = (nextMode) => {
    setStoredMode(nextMode);
    if (!hubDir) {
      if (nextMode === 'hub' && mode !== 'hub') setModels(settings.hubModels ?? {});
      return;
    }
    if (nextMode === 'hub' && mode !== 'hub') choosePath(hubDir);
    // 단일 실행으로 돌리면 허브 폴더가 아닌 기본·첫 등록 프로젝트로
    else if (nextMode === 'single' && mode === 'hub') choosePath([defaultProjectPath, ...projectPaths].find((dir) => dir && !isHubProject(dir)) ?? '');
  };

  useEffect(() => {
    if (!settingsLoaded || prefill) return;
    const initialPath = workspace || (projectPath && projectPaths.includes(projectPath) ? projectPath : defaultProjectPath || projectPath || '');
    choosePath(initialPath);
    // 등록된 경로가 없으면 바로 등록할 수 있게 관리 패널을 펼침
    if (projectPaths.length === 0) {
      setManagingPaths(true);
      setShowRunSettings(true);
    }
  }, [settingsLoaded]);

  // 사이드바에서 프로젝트 작업 공간을 바꾸면 그 프로젝트로 새 작업
  useEffect(() => {
    if (workspace && settingsLoaded && !prefill) choosePath(workspace);
  }, [workspace]);

  // '복제' 로 넘어온 요청·설정 채우기
  useEffect(() => {
    if (!prefill) return;
    setStoredMode(prefill.mode);
    // 값이 없으면(허브 관리 작업 열기) 쓰던 경로·초안을 그대로 둠
    if (prefill.cwd !== undefined) setProjectPath(prefill.cwd);
    else if (prefill.mode === 'hub' && hubDir) setProjectPath(hubDir);
    // 요청 글은 바뀐 경로의 공간 초안에 넣음 (지금 공간 키로 넣으면 다른 공간 초안을 덮어씀)
    const targetPath = prefill.cwd !== undefined ? prefill.cwd : prefill.mode === 'hub' && hubDir ? hubDir : projectPath;
    if (prefill.prompt !== undefined) updateDraft(keyForMode(modeFor(targetPath, prefill.mode)), { prompt: prefill.prompt });
    if (prefill.options) setOptions({ ...DEFAULT_OPTIONS, ...prefill.options });
    // 복제 원본이 예전 형식이면 그 작업의 AI 를 메인으로 옮겨 읽음 (Codex 단독 작업이면 Codex 가 메인)
    if (prefill.options) setModels(normalizeRoleModels(prefill.options.models, prefill.provider || undefined));
    setCategory(prefill.category ?? 'auto');
    setParentId(prefill.parentId ?? null);
    // 하위 작업을 새 작업으로 복사하면 수정 범위도 칸에 채움 (options.paths 는 칸 값으로만 보냄)
    setScopeText((prefill.options?.paths ?? []).join('\n'));
  }, [prefill]);

  const savePaths = async (settingsPatch) => {
    setErrorMessage('');
    try {
      await saveSettings(settingsPatch);
    } catch (error) {
      setErrorMessage(error.message);
    }
  };

  const pathRegistered = projectPaths.includes(projectPath.trim());
  const registerPath = () => savePaths({ projectPaths: [...projectPaths, projectPath.trim()] });

  // 실행 전 되묻기 (server/clarify.js): 켜져 있으면 실행 전에 모호한 점을 객관식으로 받아 답을 요청 끝에 붙임
  const [clarifyOn, setClarifyOn] = useStoredState('newTask:clarify', true);
  // 초안 값 (draft): clarifyState { questions, prompt, answers } 질문을 받은 요청과 고른 답, splitState { tasks, prompt } 쪼개기 후보. 요청 글을 고치면 버림
  // clearedPrompt: 되묻기 결과 모호한 점이 없던 요청 (응답 전에 화면을 떠나 실행하지 못한 경우, 다시 실행하면 묻지 않고 바로 시작)
  const setClarifyState = (value) => updateDraft(draftKey, { clarifyState: value });
  const setSplitState = (value) => updateDraft(draftKey, { splitState: value });
  // 되묻기·나눠 보기 응답을 기다리는 중에도 실행 버튼을 막음
  const busy = submitting || clarifying || splitting;
  useEffect(() => {
    if (clarifyState && clarifyState.prompt !== prompt) setClarifyState(null);
    if (splitState && splitState.prompt !== prompt) setSplitState(null);
  }, [prompt]);

  const submit = async (event) => {
    event.preventDefault();
    // 되묻기 질문·쪼개기 후보가 떠 있으면 카드의 버튼으로만 실행
    if (busy || blockReason || clarifyState || splitState) return;
    // 응답이 화면을 떠난 뒤 와도 시작한 공간(key)의 초안에 넣음
    const key = draftKey;
    const startVisit = visit.current;
    updateDraft(key, { clarifyNote: '', splitNote: '' });
    if (clarifyOn && draft.clearedPrompt !== prompt) {
      updateDraft(key, { clarifying: true });
      const cwd = (shownPath ?? '').trim();
      let note = '';
      try {
        const result = await api.clarify({ prompt: attachments.withAttachments(prompt), cwd, category: quickStart ? 'auto' : category, purpose: options.purpose });
        // 기다리는 동안 요청 글을 고쳤으면 이 응답은 버림 (고친 글로 다시 실행을 눌러야 함)
        if (draftOf(key).prompt !== prompt) return;
        if (result.questions?.length) {
          updateDraft(key, { clarifyState: { questions: result.questions, prompt, cwd, answers: result.questions.map(() => ({ choice: 0, custom: '' })) } });
          return;
        }
        // 실패해도 실행은 막지 않음
        if (result.error) note = `되묻기를 건너뜀 (${result.error})`;
      } catch (error) {
        note = `되묻기를 건너뜀 (${error.message})`;
      } finally {
        updateDraft(key, { clarifying: false });
      }
      // 되묻기가 실패했어도 기다리는 동안 요청 글을 고쳤으면 실행하지 않음 (예전 글로 만들지 않게)
      if (draftOf(key).prompt !== prompt) return;
      // 기다리는 동안 한 번이라도 다른 화면·공간으로 갔으면(돌아왔어도) 실행하지 않고 초안에 남김 (실행을 누르면 묻지 않고 바로 시작)
      if (visit.current !== startVisit) {
        updateDraft(key, { clearedPrompt: prompt, clarifyNote: note || '모호한 점이 없습니다 — 실행을 누르면 바로 시작합니다' });
        return;
      }
      if (note) updateDraft(key, { clarifyNote: note });
    }
    await create();
  };

  // suffix: 되묻기 답 (요청 끝에 붙임)
  const create = async (suffix = '') => {
    setSubmitting(true);
    setErrorMessage('');
    try {
      const session = await api.createSession({
        mode,
        provider,
        prompt: attachments.withAttachments(prompt + suffix),
        cwd: projectPath.trim(),
        options: taskOptions(),
      });
      resetForm();
      onCreated(session);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  const taskOptions = () => ({ ...options, models, dependsOn: dependsOn || null, startNow, category: quickStart ? 'auto' : category,
    ...(subtaskParentId && { parentId: subtaskParentId }), paths: scopePaths, quick, writable: investigateReadOnly && Boolean(options.writable) });
  const resetForm = () => {
    // 빠른 답·조사 읽기 전용 끄기는 그 작업에만
    setQuickChoice(null);
    setOptions((previous) => ({ ...previous, writable: undefined }));
    // 이 공간의 초안(요청 글·질문·후보·안내)을 비움
    updateDraft(draftKey, (previous) => ({ ...EMPTY_DRAFT, cwd: previous.cwd }));
    setParentId(null);
    setScopeText('');
    setDependsOn('');
    setStartNow(false);
    setCategory('auto');
    attachments.clear();
  };

  // 실행 전 요청 쪼개기 미리보기 (server/split-preview.js): 요청을 작업 후보로 나눠 보여 주고 고른 것만 작업으로 만듦
  const previewSplit = async () => {
    if (busy || blockReason || clarifyState || splitState) return;
    const key = draftKey;
    updateDraft(key, { splitNote: '', splitting: true });
    try {
      const result = await api.previewSplit({ prompt, cwd: (shownPath ?? '').trim(), category: quickStart ? 'auto' : category, purpose: options.purpose });
      if (draftOf(key).prompt !== prompt) return;
      if (result.tasks?.length >= 2) updateDraft(key, { splitState: { tasks: result.tasks, prompt } });
      else updateDraft(key, { splitNote: result.error ? `나누지 못함 (${result.error})` : '나누지 않아도 되는 요청입니다 — 그대로 실행하세요' });
    } catch (error) {
      updateDraft(key, { splitNote: `나누지 못함 (${error.message})` });
    } finally {
      updateDraft(key, { splitting: false });
    }
  };

  // 고른 후보를 차례로 작업으로 만듦. 선행 후보는 dependsOn 으로 연결, 선행이 없는 후보는 폼의 선행 작업을 따름
  // 선행으로 이어진 작업이 앞 작업의 변경을 이어받도록 독립 작업 공간은 쓰지 않음 (레시피와 같음)
  const createSplit = async (picked) => {
    setSubmitting(true);
    setErrorMessage('');
    const created = [];
    const idOf = new Map();
    const base = taskOptions();
    const original = prompt.trim();
    try {
      for (const task of picked) {
        // eslint-disable-next-line no-await-in-loop
        const session = await api.createSession({
          mode,
          provider,
          title: task.title,
          prompt: attachments.withAttachments(`${task.prompt}\n\n[원래 요청 — 실행 전에 여러 작업으로 나눈 것 중 "${task.title}" 만 맡습니다. 나머지는 다른 작업이 합니다]\n${original.length > 3000 ? `${original.slice(0, 3000)}…` : original}`),
          cwd: projectPath.trim(),
          // 빠른 답(quick: 도구 없음·검증 없음)은 원래 요청 글로 정한 것이라 쪼갠 작업에는 넘기지 않음
          options: { ...base, quick: false, dependsOn: task.dependsOnKey ? idOf.get(task.dependsOnKey) : base.dependsOn },
        });
        created.push(session);
        idOf.set(task.key, session.id);
      }
    } catch (error) {
      if (!created.length) {
        setErrorMessage(error.message);
        setSubmitting(false);
        return;
      }
      window.alert(`${created.length + 1}번째 작업을 만들지 못했습니다: ${error.message}\n앞의 ${created.length}개는 만들어졌습니다.`);
    }
    resetForm();
    setSubmitting(false);
    onCreated(created[0]);
  };

  const blockReason = !settingsLoaded ? '설정을 불러오는 중입니다' : !projectPath.trim() && mode !== 'hub'
    ? '먼저 프로젝트 경로를 선택하세요 (없으면 `경로 관리` 에서 등록)'
    : !prompt.trim() ? '작업 내용을 입력하세요'
      : attachments.uploading ? '첨부파일을 올리는 중입니다' : '';
  const replacePrompt = (nextPrompt) => {
    setUndoState({ prompt });
    setPrompt(nextPrompt);
  };
  // 팀·담당을 추가(이미 있으면 그것을 선택)하고 바로 고름. 저장하면 서버가 빈 상주 프로필(docs/residents/<id>.md)을 만듦
  // 기타 앞에 끼워 넣어 팀 순서가 밀리지 않게 함
  const addCategory = async () => {
    const group = newCategory.group.trim();
    const label = residentLabel(newCategory.label);
    if (!group || !label) return setErrorMessage('팀과 담당 이름을 모두 입력하세요');
    const existing = groups.find((item) => item.title === group)?.items.find((item) => item.label === label);
    if (existing) { setCategory(existing.id); setNewCategory(null); setErrorMessage(''); return; }
    // 허브 관리 작업에서 만든 담당은 허브 담당(hub- id)으로. 저장은 화면에 걸러 보인 목록이 아니라 전체 목록에 끼워 넣음
    const hubCategory = mode === 'hub' && !subtaskParentId;
    const created = { id: `${hubCategory ? 'hub-' : 'c-'}${Math.random().toString(36).slice(2, 8)}`, label, group, keywords: '', hint: '', template: '' };
    const allCategories = settings.categories ?? [];
    const otherAt = allCategories.findIndex((item) => item.id === (hubCategory ? 'hub-other' : 'other'));
    try {
      await saveSettings({ categories: otherAt < 0 ? [...allCategories, created] : [...allCategories.slice(0, otherAt), created, ...allCategories.slice(otherAt)] });
      setCategory(created.id);
      setNewCategory(null);
      setErrorMessage('');
    } catch (error) {
      setErrorMessage(error.message);
    }
  };
  const savePrompt = async () => {
    const title = prompt.trim().split('\n').find((line) => line.trim())?.replace(/^#+\s*/, '').slice(0, 40) ?? '내 프롬프트';
    try {
      await saveSettings({ prompts: [...settings.prompts, { id: `${Date.now()}`, title, text: prompt.trim() }] });
      setErrorMessage('');
    } catch (error) {
      setErrorMessage(error.message);
    }
  };
  const updateOption = (field, value) => setOptions((previous) => ({ ...previous, [field]: value }));
  const dependencyChoices = sessions
    .filter((session) => session.kind === 'single' && DEPENDABLE_STATUSES.has(session.status) && !session.archived)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, DEPENDENCY_CHOICES_MAX);
  const projectConfigured = Boolean(settings.projects?.[projectPath]?.instructions || settings.projects?.[projectPath]?.testCommand || settings.projects?.[projectPath]?.protectedPaths);

  // 새 작업에 필요한 CLI: 메인 모델의 AI 와 검증 모델의 AI (같은 AI 면 하나)
  const requiredClis = models.main.provider === models.review.provider
    ? [{ id: models.main.provider, role: '작업·검증' }]
    : [{ id: models.main.provider, role: '작업' }, { id: models.review.provider, role: '검증' }];
  const cliOf = (cliId) => healthCheck.health?.providers.find((cli) => cli.id === cliId);
  const failedRequired = requiredClis.filter((required) => cliOf(required.id) && !cliOf(required.id).available);

  // 실행 직전 요약: 고급 옵션이 접혀 있어도 어떤 조건으로 실행될지 보이게. 실제로 적용되는 옵션만 표시
  const providerLabel = (providerId) => providers.find((option) => option.id === providerId)?.label ?? providerId;
  const modelChoiceOf = (role) => providers.find((option) => option.id === models[role].provider)?.models?.find((candidate) => candidate.id === models[role].model);
  const setModel = (role, pick) => setModels((previous) => ({ ...normalizeRoleModels(previous), [role]: pick }));
  const dependency = dependsOn ? sessions.find((session) => session.id === dependsOn) : null;
  // 허브 관리 작업은 허브 분야(hub-*, 지난 허브 대화 제외)만, 다른 프로젝트는 허브 분야를 뺀 목록 (server/yulgang.js categoriesFor)
  const categories = (settings.categories ?? []).filter((item) => (mode === 'hub' && !subtaskParentId
    ? item.id.startsWith('hub-') && item.id !== 'hub-legacy'
    : !item.id.startsWith('hub-')));
  const groups = categoryGroups(categories);
  const categoryGroup = category === 'auto' ? null : groups.find((group) => group.items.some((item) => item.id === category));
  const purpose = PURPOSES.find((candidate) => candidate.id === (options.purpose ?? 'general')) ?? PURPOSES.at(-1);
  // 읽기 전용 체크는 하위 작업에만 적용 (서버도 부모 없는 작업의 readOnly 는 무시)
  const subtaskReadOnly = Boolean(subtaskParentId && options.readOnly);
  // 빠른 답: 사용자가 켤 때만 (가벼운 모델·도구 없음·검증 없음, 서버 options.quick). 하위 작업은 서버가 무시하고 첨부는 도구 없이 못 읽어 뺌
  const quickEligible = !subtaskParentId && !attachments.attachments.length;
  const quick = quickEligible && quickChoice;
  // 조사 작업 읽기 전용 기본: 목적이 조사·파악인 일반 작업은 읽기 전용 (끄면 options.writable, 서버 investigateReadOnly)
  const investigateReadOnly = !subtaskParentId && !quick && purpose.id === 'investigate' && settings.investigateReadOnly !== false;
  // 수정 범위는 부모 폴더에서 같이 고치는 하위 작업에만 (읽기 전용이면 서버도 버림)
  const scopeEditable = Boolean(subtaskParentId) && !subtaskReadOnly;
  const scopePaths = scopeEditable ? [...new Set(scopeText.split('\n').map((line) => line.trim()).filter(Boolean))] : [];
  const runSummary = [
    subtaskParentId ? `하위 작업: ${parentSession?.title ?? subtaskParentId}` : null,
    shownPath.trim() ? folderName(shownPath.trim()) : null,
    `${category === 'auto' ? '담당 자동(AI 판단)' : residentName(categories, category)} · ${purpose.label}`,
    quick ? `⚡ 빠른 답 · 가벼운 모델·도구 없음·검증 없음` : `${mode === 'hub' && !subtaskParentId ? '허브 관리' : '단일 실행'} · ${providerLabel(models.main.provider)} 작업 → ${providerLabel(models.review.provider)} 검증`,
    investigateReadOnly && !options.writable ? '조사 작업 · 읽기 전용(파일 수정·Bash 없음)' : null,
    subtaskParentId ? (subtaskReadOnly ? '읽기 전용 · 다른 작업과 동시 실행'
      : scopePaths.length ? `부모 작업과 같은 폴더 · 범위 ${scopePaths.length}곳(겹치지 않으면 병렬)` : '부모 작업과 같은 폴더 · 범위 없음(하나씩)') : null,
    options.subtaskPlanParallel === false && !subtaskParentId ? '하위 작업은 계획부터 차례로' : null,
    ...ROLES.map((role) => {
      const choice = modelChoiceOf(role);
      return choice && `${ROLE_TITLES[role]} ${providerLabel(models[role].provider)} ${choice.label}`;
    }),
    options.noSubagents ? '서브에이전트 안 씀' : null,
    options.autoSubtasks && !subtaskParentId ? '하위 작업 제안 자동 승인' : null,
    options.budgetUsd > 0 ? `비용 $${options.budgetUsd} 넘으면 중단` : null,
    options.timeLimitMinutes > 0 ? `${options.timeLimitMinutes}분 넘으면 중단` : null,
    dependency ? `선행: ${dependency.title}` : null,
    startNow ? '동시 실행 한도 무시' : null,
    attachments.attachments.length ? `첨부 ${attachments.attachments.length}개` : null,
  ].filter(Boolean);
  // 고급 옵션이 접혀 있을 때 '사용 중' 표시: 기본값과 다른 고급 옵션이 하나라도 있으면
  const advancedInUse = Boolean(subtaskReadOnly || scopePaths.length > 0 || options.timeLimitMinutes > 0 || options.budgetUsd > 0 || options.noSubagents
    || ((options.autoSubtasks || options.subtaskPlanParallel === false) && !subtaskParentId) || dependsOn || startNow);
  // 경로 선택지: 지금 경로가 등록 목록에 없으면 맨 앞에 그대로 보이게
  const pathOptions = [
    ...(!projectPaths.includes(shownPath) ? [{ value: shownPath, label: shownPath || '경로 선택' }] : []),
    ...projectPaths.map((item) => ({ value: item, label: item === defaultProjectPath ? `★ ${item}` : item })),
  ];
  const quickPathOptions = [
    ...(!projectPaths.includes(projectPath) ? [{ value: projectPath, label: projectPath || '프로젝트 선택' }] : []),
    ...projectPaths.map((item) => ({ value: item, label: folderName(item) })),
  ];
  const groupOptions = [{ value: 'auto', label: '자동 (AI 판단)' }, ...groups.map((group) => ({ value: group.title, label: group.title }))];
  const dependencyOptions = [
    { value: '', label: '없음' },
    ...dependencyChoices.map((session) => ({ value: session.id, label: `[${STATUS_LABELS[session.status]}] ${session.title}` })),
  ];

  return (
    <form className={`new-session-form${quickStart ? ' quick-task-form' : ''}`} onSubmit={submit}>
      {quickStart ? <h3>새 작업 요청</h3> : <TitleRow>새 작업</TitleRow>}
      {!quickStart && isFirstUse && !guideDismissed && (
        <Banner
          status="info"
          title="처음 시작하기"
          description={(
            <ol className="start-guide-steps">
              <li>
                <strong>프로젝트 경로 등록</strong> — AI 가 읽고 고칠 폴더입니다. AI 는 이 폴더를 기준으로 작업하므로 가장 먼저 정해야 합니다.
              </li>
              <li>
                <strong>실행 설정 확인</strong> — 프로젝트 기본값으로 시작합니다. AI·담당·실행 방식은 아래 실행 설정에서 바꿀 수 있습니다.
              </li>
              <li>
                <strong>작업 내용 입력 후 실행</strong> — <em>무엇을</em>, <em>어디서</em>, <em>완료 기준</em>을 적으면 결과가 정확해집니다.
              </li>
            </ol>
          )}
          endContent={<Button size="sm" variant="ghost" label="안내 닫기" onClick={() => setGuideDismissed(true)} />}
        />
      )}

      {subtaskParentId && (
        <Banner
          status="info"
          role="status"
          title={`하위 작업 · 부모: ${parentSession?.title ?? subtaskParentId}`}
          description={(
            <>
              {subtaskWorkDir && <span className="subtask-notice-folder" title={subtaskWorkDir}>작업 폴더: <code>{subtaskWorkDir}</code>{parentSession?.worktree ? ' (부모의 독립 작업 공간)' : ''}</span>}
              작업 폴더·담당·목적·모델·MCP·서브에이전트 설정은 부모 작업을 그대로 따르고, 독립 작업 공간·실행 방식은 적용되지 않습니다. 같은 작업 공간에서는 부모와 하위 작업이 한 번에 하나씩 실행됩니다.
            </>
          )}
          endContent={<Button size="sm" variant="ghost" label="일반 작업으로 바꾸기" onClick={() => setParentId(null)} />}
        />
      )}
      {/* Astryx TextArea: onKeyDown·onDragOver·onDrop 은 나머지 props 로, onPaste 는 전용 prop 으로 실제 textarea 에 붙음 (submitOnEnter 의 currentTarget.form 도 그대로) */}
      <TextArea
        label="작업 내용 (제목은 자동 요약)"
        rows={quickStart ? 4 : 8}
        value={prompt}
        onChange={(value) => {
          setPrompt(value);
          setUndoState(null);
        }}
        onKeyDown={submitOnEnter}
        {...attachments.inputHandlers}
        placeholder="무엇을 · 어디서 · 완료 기준을 적으면 정확해집니다 (Enter 실행, Shift+Enter 줄바꿈)"
      />
      <AttachmentBar state={attachments} />
      {errorMessage && <p className="error" role="alert">{errorMessage}</p>}
      {failedRequired.length > 0 && (
        <Banner
          status="warning"
          role="alert"
          title={failedRequired.map((required) => (
            <span key={`${required.id}-${required.role}`} className="cli-warning-line">
              {cliOf(required.id).label} ({required.role} 담당): {cliProblem(cliOf(required.id))}.
            </span>
          ))}
          endContent={<Button size="sm" variant="secondary" label={healthCheck.checking ? '점검 중…' : '다시 점검'} isDisabled={healthCheck.checking} onClick={healthCheck.check} />}
        />
      )}
      {!quickStart && <section className="run-settings">
        <Button
          size="sm"
          variant="ghost"
          icon={<Icon name={showRunSettings ? 'chevronDown' : 'chevronRight'} size={14} />}
          label={showRunSettings ? '실행 설정 접기' : '실행 설정 변경'}
          aria-expanded={showRunSettings}
          aria-controls="new-task-settings"
          onClick={() => setShowRunSettings(!showRunSettings)}
        />
      <p className="run-summary" aria-label="실행 설정 요약">
        <span className="run-summary-label">실행 설정</span>
        {runSummary.map((part) => <Token key={part} size="sm" label={part} />)}
      </p>
        <div id="new-task-settings" hidden={!showRunSettings} className="run-settings-body">
      <Readiness healthCheck={healthCheck} requiredClis={requiredClis} projectPathCount={settingsLoaded ? projectPaths.length : null} />
      <div className="option-row inline-row">
        <NamedField name="프로젝트 경로">
          <Selector
            size="sm"
            label="프로젝트 경로"
            isLabelHidden
            options={pathOptions}
            value={shownPath}
            isDisabled={(mode === 'hub' && !hubDir) || Boolean(subtaskParentId)}
            disabledMessage={subtaskParentId ? '하위 작업은 부모 작업의 폴더에서 실행됩니다' : mode === 'hub' && !hubDir ? '허브 관리 작업은 허브 폴더에서 실행됩니다' : undefined}
            onChange={(value) => choosePath(value)}
          />
        </NamedField>
        <Button size="sm" variant="secondary" label="경로 관리" aria-expanded={managingPaths} onClick={() => { setManagingPaths(!managingPaths); setShowRunSettings(true); }} />
      </div>
      <div className="prompt-tools" aria-label="입력 도우미">
        {/* 내 프롬프트 불러오기는 고르는 즉시 내용을 바꾸는 동작이라 선택 칸 대신 메뉴 */}
        {settings.prompts.length > 0 && (
          <DropdownMenu
            button={{ label: `★ 내 프롬프트 (${settings.prompts.length})`, size: 'sm', variant: 'secondary', tooltip: '내 프롬프트 불러오기' }}
            items={settings.prompts.map((saved) => ({ id: saved.id, label: saved.title, onClick: () => replacePrompt(saved.text) }))}
          />
        )}
        {prompt.trim() && <Button size="sm" variant="secondary" label="☆ 내 프롬프트로 저장" tooltip="지금 내용을 내 프롬프트로 저장 (이름·삭제는 통계·설정 화면에서)" onClick={savePrompt} />}
        {undoState && <Button size="sm" variant="ghost" icon={<Icon name="undo" size={14} />} label="되돌리기" onClick={() => { setPrompt(undoState.prompt); setUndoState(null); }} />}
      </div>
      <div className="option-row inline-row">
        <NamedField name="실행 방식">
          <Selector
            size="sm"
            label="실행 방식"
            isLabelHidden
            options={MODE_OPTIONS}
            value={subtaskParentId ? 'single' : mode}
            isDisabled={Boolean(subtaskParentId)}
            disabledMessage={subtaskParentId ? '하위 작업은 항상 단일 실행입니다' : undefined}
            onChange={(value) => setMode(value)}
          />
        </NamedField>
      </div>
      <div className="option-row inline-row">
        <ModelPicks providers={providers} models={models} setModel={setModel} />
      </div>

      <div className="option-row inline-row">
        <NamedField name="팀" title="고른 담당 상주의 핵심·기억이 지시문과 전문가 서브에이전트에 들어가고, 같은 담당의 지난 작업(완료 처리한 것)이 참고 자료로 함께 전달됩니다. 목록·통계에서 담당별로 볼 수 있습니다">
          <Selector
            size="sm"
            label="팀"
            isLabelHidden
            options={groupOptions}
            value={categoryGroup?.title ?? 'auto'}
            onChange={(value) => setCategory(value === 'auto' ? 'auto' : groups.find((group) => group.title === value).items[0].id)}
          />
        </NamedField>
        {categoryGroup && (
          <NamedField name="담당">
            <Selector size="sm" label="담당" isLabelHidden options={categoryGroup.items.map((item) => ({ value: item.id, label: `${residentLabel(item.label)} 담당` }))} value={category} onChange={(value) => setCategory(value)} />
          </NamedField>
        )}
        <Button
          size="sm"
          variant="ghost"
          icon={newCategory ? undefined : <Icon name="plus" size={14} />}
          label={newCategory ? '담당 추가 닫기' : '담당 추가'}
          tooltip="팀·담당을 새로 추가하고 빈 상주 프로필(docs/residents/<id>.md)을 만듭니다"
          onClick={() => setNewCategory(newCategory ? null : { group: categoryGroup?.title ?? '', label: '' })}
        />
      </div>
      <div className="option-row inline-row">
        <NamedField name="작업 목적" title={PURPOSES.map((candidate) => `${candidate.label}: ${candidate.hint}`).join('\n')}>
          <Selector size="sm" label="작업 목적" isLabelHidden options={PURPOSE_OPTIONS} value={purpose.id} onChange={(value) => updateOption('purpose', value)} />
        </NamedField>
      </div>
      {newCategory && (
        <div className="option-row">
          <NamedField className="form-field" name="팀">
            <TextInput
              size="sm"
              label="팀"
              isLabelHidden
              list="new-category-groups"
              value={newCategory.group}
              maxLength={30}
              placeholder="예: 전투 (없는 이름이면 새 팀)"
              onChange={(value) => setNewCategory({ ...newCategory, group: value })}
            />
            <datalist id="new-category-groups">{groups.map((group) => <option key={group.title} value={group.title} />)}</datalist>
          </NamedField>
          <NamedField className="form-field" name="새 담당">
            <TextInput
              size="sm"
              label="새 담당"
              isLabelHidden
              value={newCategory.label}
              maxLength={30}
              placeholder="예: 펫 (이름 뒤에 '담당' 이 붙음)"
              onChange={(value) => setNewCategory({ ...newCategory, label: value })}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCategory(); } }}
            />
          </NamedField>
          <Button size="sm" variant="secondary" className="field-aligned" label="추가하고 선택" isDisabled={!newCategory.group.trim() || !residentLabel(newCategory.label)} onClick={addCategory} />
          <span className="form-hint">빈 상주 프로필이 생깁니다. 추정 단어·코드 출발점·소개는 🛠 설정의 상주 에이전트에서 채웁니다.</span>
        </div>
      )}
      <p className="form-hint purpose-hint">
        {purpose.hint}
        {purpose.id !== 'general' && !options.noSubagents && provider === 'claude' && ' · 단계마다 전용 서브에이전트를 씀 (작은 작업은 생략 가능)'}
      </p>
      {investigateReadOnly && (
        <div title="조사·파악 작업은 기본으로 파일 수정 도구와 Bash 를 막고 실행합니다. 조사 뒤 고치려면 작업 화면 결과 탭의 '쓰기 허용' 으로 풀 수 있습니다">
          <CheckboxInput size="sm" label="읽기 전용으로 조사 (파일 수정·Bash 없음)" value={!options.writable} onChange={(checked) => updateOption('writable', !checked)} />
        </div>
      )}
      {projectConfigured && <div className={`mode-guide mode-guide-${mode}`}>
        <span className="mode-guide-project">✓ 이 프로젝트의 지침·테스트 명령·수정 금지 경로가 함께 전달됩니다</span>
      </div>}
      <div className="advanced-options">
        <Button
          size="sm"
          variant="ghost"
          icon={<Icon name={showAdvanced ? 'chevronDown' : 'chevronRight'} size={14} />}
          label={`고급 옵션${!showAdvanced && advancedInUse ? ' · 사용 중' : ''}`}
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          고급 옵션{!showAdvanced && advancedInUse && <span className="advanced-active"> · 사용 중</span>}
        </Button>
        {showAdvanced && (
          <div className="advanced-grid">
            {/* 체크 항목은 Astryx CheckboxInput: 예전 굵은 이름 → label, '—' 뒤 설명 → description */}
            {subtaskParentId && (
              <CheckboxInput
                size="sm"
                label="읽기 전용 (다른 작업과 동시에 실행)"
                description="파일 수정 도구·Bash 를 막고 조사·분석·검토만 함. 같은 폴더를 고치지 않으므로 부모·다른 하위 작업을 기다리지 않고 바로 병렬로 실행 (동시 실행 한도는 지킴)"
                value={subtaskReadOnly}
                onChange={(checked) => updateOption('readOnly', checked)}
              />
            )}
            {scopeEditable && (
              <TextArea
                size="sm"
                label="수정 범위 (한 줄에 하나, 작업 폴더 기준 하위 폴더·파일)"
                description="범위가 겹치지 않는 하위 작업끼리는 같은 폴더에서 동시에 실행되고, 겹치면 만든 순서대로 실행됩니다. 비우면 작업 폴더 전체라 하나씩 실행. 범위 밖을 고치면 끝난 뒤 안내만 함"
                rows={2}
                value={scopeText}
                onChange={(value) => setScopeText(value)}
                placeholder={'예: Assets/Scripts/UI/Inventory\nAssets/Scripts/Net/Packet.cs'}
              />
            )}
            <CheckboxInput
              size="sm"
              label="서브에이전트 사용 안 함"
              description="서브에이전트는 호출마다 별도 맥락이라 사용량이 큼. Claude 는 도구 자체를 막고, Codex 는 지시문으로만 안내"
              value={Boolean(options.noSubagents)}
              onChange={(checked) => updateOption('noSubagents', checked)}
            />
            <CheckboxInput
              size="sm"
              label="하위 작업 제안 자동 승인"
              description="AI 가 작업을 나눠 제안하면 승인 없이 바로 하위 작업으로 만들어 같은 폴더에서 실행 (AI 가 적은 수정 범위가 안 겹치면 동시에, 겹치면 차례로). 하위 작업은 제안할 수 없어 끔"
              value={Boolean(options.autoSubtasks) && !subtaskParentId}
              isDisabled={Boolean(subtaskParentId)}
              onChange={(checked) => updateOption('autoSubtasks', checked)}
            />
            {/* 저장된 옛 옵션에는 값이 없어 undefined 도 켬으로 봄 (서버도 false 일 때만 끔) */}
            <CheckboxInput
              size="sm"
              label="하위 작업은 분석·계획을 동시에, 구현은 차례로"
              description="이 작업 폴더를 함께 쓰는 하위 작업은 먼저 읽기 전용으로 계획을 세우고(형제와 동시에), 질문 없이 끝나면 자동 승인해 구현은 하나씩 실행(AI 가 적은 수정 범위가 안 겹치는 구현끼리는 동시에). 읽기 전용·독립 작업 공간 하위 작업은 원래대로 처음부터 동시에"
              value={options.subtaskPlanParallel !== false && !subtaskParentId}
              isDisabled={Boolean(subtaskParentId)}
              onChange={(checked) => updateOption('subtaskPlanParallel', checked)}
            />
            <div className="option-row">
              <NamedField className="form-field" name="실행 시간 한도">
                <Selector size="sm" label="실행 시간 한도" isLabelHidden options={TIME_LIMIT_OPTIONS} value={String(options.timeLimitMinutes ?? 0)} onChange={(value) => updateOption('timeLimitMinutes', Number(value))} />
              </NamedField>
              <NamedField className="form-field" name="비용 한도" title="작업 누적 비용(Codex 는 추정액)이 넘으면 다음 단계·추가 지시를 실행하지 않음. Claude 는 남은 금액을 실행 상한으로도 넘김. Codex 는 응답이 끝난 뒤에 확인하므로 한 응답 안에서는 넘을 수 있음">
                <Selector size="sm" label="비용 한도" isLabelHidden options={BUDGET_OPTIONS} value={String(options.budgetUsd ?? 0)} onChange={(value) => updateOption('budgetUsd', Number(value))} />
              </NamedField>
              <NamedField className="form-field" name="선행 작업 (끝난 뒤 자동 시작)">
                <Selector size="sm" label="선행 작업 (끝난 뒤 자동 시작)" isLabelHidden options={dependencyOptions} value={dependsOn} onChange={(value) => setDependsOn(value)} />
              </NamedField>
            </div>
            <CheckboxInput size="sm" label="동시 실행 한도를 무시하고 바로 시작" value={startNow} onChange={(checked) => setStartNow(checked)} />
          </div>
        )}
      </div>
      {managingPaths && (
        <section className="target-panel" aria-label="프로젝트 경로 관리">
          <p className="form-hint">폴더 전체 경로를 붙여넣고 등록하세요. 탐색기 주소창에서 복사할 수 있습니다. 실행한 경로는 자동으로 등록됩니다.</p>
          <div className="target-input-row">
            <TextInput
              size="sm"
              containerClassName="target-input"
              label="등록할 프로젝트 경로"
              isLabelHidden
              value={projectPath}
              onChange={(value) => setProjectPath(value)}
              placeholder="C:\path\to\project"
            />
            <Button size="sm" variant="secondary" label="등록" isDisabled={!projectPath.trim() || pathRegistered} onClick={registerPath} />
          </div>
          <TargetList items={projectPaths} defaultItem={defaultProjectPath} selectedItem={projectPath} emptyText="등록된 경로 없음" onPick={choosePath} onToggleDefault={pickedPath => savePaths({ defaultProjectPath: pickedPath === defaultProjectPath ? null : pickedPath })} onRemove={pickedPath => savePaths({ projectPaths: projectPaths.filter(item => item !== pickedPath), defaultProjectPath: defaultProjectPath === pickedPath ? null : defaultProjectPath })} />
          {pathRegistered && <GitPathField key={projectPath.trim()} saved={settings.projects?.[projectPath.trim()]?.gitPath ?? ''} onSave={gitPath => savePaths({ projects: { ...settings.projects, [projectPath.trim()]: { ...settings.projects?.[projectPath.trim()], gitPath } } })} />}
        </section>
      )}
        </div>
      </section>}
      {/* 간편 생성(quickStart)에서도 보이게 실행 설정 묶음 밖에 둠 */}
      {quickEligible && (
        <div title="켜면 가벼운 모델(🛠 설정의 빠른 답 모델)이 도구 없이 바로 답하고 검증을 하지 않습니다. 파일을 직접 봐야 하는 질문에는 켜지 마세요. 하위 작업·첨부가 있으면 보이지 않습니다">
          <CheckboxInput size="sm" label="⚡ 빠른 답 — 가벼운 모델·도구 없음·검증 없음으로 바로 답 (코드를 봐야 하는 질문에는 켜지 않기)" value={Boolean(quick)} onChange={(checked) => setQuickChoice(checked)} />
        </div>
      )}
      {quickStart && <div className="option-row quick-row">
        <div className="option-row inline-row">
          <NamedField name="프로젝트">
            <Selector size="sm" label="프로젝트" isLabelHidden options={quickPathOptions} value={projectPath} onChange={(value) => choosePath(value)} />
          </NamedField>
        </div>
        <div className="option-row inline-row">
          <ModelPicks providers={providers} models={models} setModel={setModel} />
        </div>
        <span className="form-hint">{providerLabel(models.main.provider)} 작업 → {providerLabel(models.review.provider)} 검증 · 프로젝트 지침 적용 · 담당 자동</span>
      </div>}
      {/* 질문을 받은 뒤 사이드바 등에서 프로젝트가 바뀌었으면 알림 (실행은 지금 프로젝트로) */}
      {clarifyState?.cwd && clarifyState.cwd !== (shownPath ?? '').trim() && (
        <span className="form-hint">질문은 {folderName(clarifyState.cwd)} 기준으로 받았습니다. 실행하면 지금 프로젝트({folderName(shownPath)})에 만듭니다</span>
      )}
      {clarifyState && (
        <ClarifyPanel
          key={clarifyState.prompt}
          questions={clarifyState.questions}
          answers={clarifyState.answers}
          onAnswersChange={(answers) => updateDraft(draftKey, (previous) => ({ clarifyState: previous.clarifyState && { ...previous.clarifyState, answers } }))}
          busy={busy}
          onRun={(suffix) => create(suffix)}
          onSkip={() => create()}
          onCancel={() => setClarifyState(null)}
        />
      )}
      {splitState && (
        <SplitPanel
          key={splitState.prompt}
          tasks={splitState.tasks}
          busy={busy}
          onCreate={createSplit}
          onRunWhole={() => { setSplitState(null); create(); }}
          onCancel={() => setSplitState(null)}
        />
      )}
      <div className="form-submit-row">
        {!clarifyState && !splitState && (
          <Button
            type="submit"
            variant="primary"
            label={clarifying ? '모호한 점 확인 중…' : splitting ? '요청 나누는 중…' : submitting ? '준비 중…' : quickStart ? '표준규칙으로 새 작업 실행' : dependsOn ? '대기열에 등록' : '실행'}
            isDisabled={busy || Boolean(blockReason)}
          />
        )}
        {!clarifyState && !splitState && !quickStart && mode !== 'hub' && (
          <Button
            variant="secondary"
            label="나눠 보기"
            tooltip="실행하기 전에 가벼운 모델(haiku)이 요청을 따로 실행할 작업 후보로 나눠 보여 줍니다. 고른 후보만 작업으로 만듭니다 (앞 후보가 필요한 후보는 선행 작업으로 연결)"
            isDisabled={busy || Boolean(blockReason) || !prompt.trim()}
            onClick={previewSplit}
          />
        )}
        <div title="실행 전에 가벼운 모델(haiku)이 요청에서 결과가 갈릴 만한 모호한 점을 최대 3개 객관식으로 묻습니다. 분명한 요청이면 바로 실행">
          <CheckboxInput size="sm" label="실행 전 되묻기" value={clarifyOn} onChange={(checked) => setClarifyOn(checked)} />
        </div>
        {clarifyNote && <span className="form-hint">{clarifyNote}</span>}
        {splitNote && <span className="form-hint">{splitNote}</span>}
        {blockReason && <span className="form-hint">{blockReason}</span>}
        {!quickStart && !blockReason && mode !== 'hub' && <span className="form-hint">동시 실행 한도를 넘으면 `대기` 로 들어가 순서대로 시작합니다</span>}
      </div>
    </form>
  );
}

const ROLE_TITLES = { main: '메인 모델', review: '검증 모델' };

// 메인 모델(작업 AI)·검증 모델(검증 AI) 선택. 둘 다 Claude·Codex 모델을 한 목록에서 고름(같은 AI 도 됨). 비워 두면 서버가 작업 목적별 기본 effort 를 씀
function ModelPicks({ providers, models, setModel }) {
  return ROLES.map((role) => (
    <NamedField key={role} name={ROLE_TITLES[role]} title={`${ROLE_TITLES[role]}에 쓸 AI·모델·effort. 기본 모델을 고르면 그 AI 의 기본 모델과 작업 목적별 기본 effort`}>
      <RoleModelSelect providers={providers} value={models[role]} onChange={(pick) => setModel(role, pick)} ariaLabel={ROLE_TITLES[role]} />
    </NamedField>
  ));
}

// CLI 설치 점검. 화면 위 준비 안내와 실행 버튼 옆 경고가 같은 결과를 공유 (중복 조회 방지)
function useHealthCheck() {
  const [health, setHealth] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    setErrorMessage('');
    try {
      setHealth(await api.fetchHealth());
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    check();
  }, []);
  return { health, errorMessage, checking, check };
}

// 점검 실패를 "미설치" 로 단정하지 않음: 명령을 못 찾은 경우와 실행은 됐지만 실패한 경우(시간 초과·권한 등)를 구분
function cliProblem(cli) {
  return cli.error || (cli.installed === false ? 'CLI를 찾을 수 없음' : 'CLI 실행 확인 실패');
}

function Readiness({ healthCheck, requiredClis, projectPathCount }) {
  const { health, errorMessage, checking, check } = healthCheck;
  const recheck = <Button size="sm" variant="secondary" label={checking ? '점검 중…' : '다시 점검'} isDisabled={checking} onClick={check} />;
  if (errorMessage) return <Banner status="error" role="alert" title={`준비 상태 점검 실패: ${errorMessage}`} endContent={recheck} />;
  if (!health || projectPathCount === null) return <p className="readiness form-hint">{checking ? '실행 환경 확인 중…' : ''}</p>;
  const requiredMissing = health.providers.filter(cli => requiredClis.some(required => required.id === cli.id) && !cli.available);
  if (!requiredMissing.length && projectPathCount > 0) return <p className="readiness form-hint">✓ 지금 설정에 필요한 준비 완료 <span className="readiness-note">(로그인 상태는 실행 시 확인됨)</span></p>;
  return (
    <Banner
      status="warning"
      title="시작 준비"
      description={(
        <ol className="readiness-steps">
          {health.providers.map(cli => <li key={cli.id} className={cli.available ? 'done' : ''}>{cli.label}: {cli.available ? `설치됨 (${cli.version})` : `${cliProblem(cli)}. ${INSTALL_HINTS[cli.id] ?? ''}`}</li>)}
          <li>프로젝트 경로 {projectPathCount}개 등록됨</li>
        </ol>
      )}
      endContent={recheck}
    />
  );
}

// 선택한 경로의 Git 커밋 경로: 작업 폴더가 저장소 루트가 아닐 때(저장소가 안쪽 폴더) 변경 파일 탭의 커밋이 쓸 저장소 위치
function GitPathField({ saved, onSave }) {
  const [value, setValue] = useState(saved);
  return (
    <div className="git-path-field">
      <p className="form-hint">Git 커밋 경로 (선택) — 위에서 고른 폴더 안쪽에 git 저장소가 있을 때 그 폴더를 적으세요. 상대 경로는 작업 폴더 기준이고, 비우면 작업 폴더를 씁니다. 변경 파일 탭의 커밋이 이 저장소에 만들어집니다.</p>
      <div className="target-input-row">
        <TextInput size="sm" containerClassName="target-input" label="Git 커밋 경로" isLabelHidden value={value} onChange={(next) => setValue(next)} placeholder="예: YulGangS 또는 C:\path\to\repo" />
        <Button size="sm" variant="secondary" label="저장" isDisabled={value.trim() === saved} onClick={() => onSave(value.trim())} />
      </div>
    </div>
  );
}

// 등록한 경로 목록. 경로 이름 단추는 raw 유지: 왼쪽 정렬·고정폭 글꼴로 긴 경로를 행 폭에 맞춰 … 로 자름 (Astryx Button 은 가운데 정렬·글꼴을 legacy 층에서 못 바꿈)
function TargetList({ items, defaultItem, selectedItem, emptyText, onPick, onToggleDefault, onRemove }) {
  if (items.length === 0) return <p className="project-paths-empty">{emptyText}</p>;
  return items.map((item) => {
    const isDefault = item === defaultItem;
    return (
      <div key={item} className={`project-path-row ${item === selectedItem ? 'selected' : ''}`}>
        <button type="button" className="project-path-name" title={item} onClick={() => onPick(item)}>{item}</button>
        <ToggleButton size="sm" label={isDefault ? '★ 기본' : '기본 지정'} isPressed={isDefault} onPressedChange={() => onToggleDefault(item)} />
        <Button size="sm" variant="secondary" label="삭제" onClick={() => onRemove(item)} />
      </div>
    );
  });
}

// 이름을 옆에 두는 입력 한 칸 (inline-field: 한 줄 묶음 안, form-field: 이름 열 + 입력 열).
// Astryx 입력의 Field 는 이름을 입력 위에 쌓고 legacy 층 CSS 로는 바꿀 수 없어, 입력은 label 을 숨기고(isLabelHidden, 읽기 프로그램용) 같은 이름을 옆에 글자로 보임
function NamedField({ name, title, className = 'inline-field', children }) {
  return (
    <div className={className} title={title}>
      <span className="field-name" aria-hidden="true">{name}</span>
      {children}
    </div>
  );
}

// Enter 전송, Shift+Enter 줄바꿈. 한글 조합 중 Enter 는 글자 확정용이라 무시
export function submitOnEnter(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.currentTarget.form.requestSubmit();
}
