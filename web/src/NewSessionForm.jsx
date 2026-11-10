import React, { useEffect, useState } from 'react';
import * as api from './api.js';
import { ClarifyPanel } from './ClarifyPanel.jsx';
import { SplitPanel } from './SplitPanel.jsx';
import { ModelSelect } from './ModelSelect.jsx';
import { AttachmentBar, useAttachments } from './attachments.jsx';
import { TitleRow } from './Usage.jsx';
import { PURPOSES, STATUS_LABELS, categoryLabel, folderName, useStoredState } from './util.js';
import { categoryGroups } from '../../shared/workflow.js';

// 실행 방식 (single 단일 실행 · hub 허브 관리). 방식별 안내 문구는 2026-10-28 사용자 요청으로 화면에서 뺌
const MODES = new Set(['single', 'hub']);

// 클릭하면 작업 내용에 채워지는 예시
const PROMPT_EXAMPLES = [
  { label: '문구 수정', text: 'src/pages/Login.jsx 의 로그인 버튼 문구를 "로그인" 에서 "시작하기" 로 바꿔줘.' },
  { label: '구조 파악', text: '이 프로젝트의 폴더 구조와 주요 파일의 역할을 파악해서 README 에 "구조" 섹션으로 정리해줘.' },
  {
    label: '버그 수정',
    text: '비밀번호가 틀렸을 때 로그인 화면에 오류 메시지가 표시되지 않는 문제를 고쳐줘.\n'
      + '- 재현: 틀린 비밀번호로 로그인 시도\n- 기대: 입력칸 아래에 "비밀번호가 올바르지 않습니다" 표시\n- 완료 기준: 관련 테스트 통과',
  },
];

const INSTALL_HINTS = {
  claude: '설치 후 터미널에서 `claude` 를 한 번 실행해 로그인',
  codex: '`npm i -g @openai/codex` 설치 후 `codex login` 으로 ChatGPT 계정 로그인',
};

// models: AI 별 모델·Codex 추론 강도, 빈 값은 CLI 기본값
// noSubagents: 서브에이전트 사용 안 함. budgetUsd: 비용 한도 (0 이면 없음)
const DEFAULT_OPTIONS = { isolate: false, timeLimitMinutes: 0, noSubagents: false, budgetUsd: 0, autoSubtasks: false, stepRunner: false, pairReview: false, subtaskIsolate: false, subtaskPlanParallel: true, readOnly: false, modelAuction: false };
// 새 작업은 항상 Claude 가 작업하고 Codex 가 검증한다 (서버 server/index.js 의 TASK_WORKER·TASK_REVIEWER 와 같음)
const TASK_WORKER = 'claude';
const TASK_REVIEWER = 'codex';
const TIME_LIMIT_CHOICES = [0, 10, 30, 60, 120];
const BUDGET_CHOICES = [0, 0.5, 1, 2, 5, 10];
// 선행 작업으로 고를 수 있는 상태 (아직 끝나지 않았거나 확인 대기)
const DEPENDABLE_STATUSES = new Set(['preparing', 'queued', 'running', 'waiting', 'completed']);
const DEPENDENCY_CHOICES_MAX = 30;

// settings·saveSettings 는 App 에서 공유. saveSettings 는 실패 시 예외
// workspace: 사이드바에서 고른 프로젝트. 고르면 경로 기본값이 됨
export function NewSessionForm({ providers, settings, settingsLoaded, saveSettings, workspace, sessions, prefill, isFirstUse, onCreated, quickStart = false }) {
  const [storedMode, setMode] = useStoredState('newTask:mode', 'single');
  const mode = quickStart ? 'single' : MODES.has(storedMode) ? storedMode : 'single';
  const [projectPath, setProjectPath] = useStoredState('newTask:projectPath', '');
  // 작업 내용은 저장하지 않음. 화면을 새로 열면 빈 칸에서 시작 (예전에 저장된 초안도 지움)
  const [prompt, setPrompt] = useState('');
  useEffect(() => { localStorage.removeItem('draft:new'); localStorage.removeItem('draft:criteria'); }, []);
  const [storedOptions, setOptions] = useStoredState('newTask:options', DEFAULT_OPTIONS);
  const options = quickStart ? DEFAULT_OPTIONS : storedOptions;
  // 작업 AI(Claude)와 검증 AI(Codex)의 모델·effort. 홈 빠른 입력과 새 작업 화면이 같은 값을 씀 (예전에는 고급 옵션의 models 에 있었음)
  const [models, setModels] = useStoredState('newTask:models', storedOptions.models ?? {});
  const provider = TASK_WORKER;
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
  // 작업 분야('auto' 면 서버가 요청 글로 추정)·Unity 연동(null 이면 프로젝트 기본값). 작업마다 고르도록 저장하지 않음
  const [category, setCategory] = useState(() => { try { const id = JSON.parse(localStorage.getItem('filter:category')); return settings.categories?.some(c => c.id === id) ? id : 'auto'; } catch { return 'auto'; } });
  useEffect(() => {
    const select = event => setCategory(event.detail || 'auto');
    window.addEventListener('task-category', select);
    return () => window.removeEventListener('task-category', select);
  }, []);
  const [unity, setUnity] = useState(null);
  const [showAdvanced, setShowAdvanced] = useStoredState('newTask:showAdvanced', false);
  const [managingPaths, setManagingPaths] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // 새 분류 추가 입력: null 이면 닫힘
  const [newCategory, setNewCategory] = useState(null);
  const [guideDismissed, setGuideDismissed] = useStoredState('guideDismissed', false);
  // 예시·내 프롬프트로 내용을 바꾼 직후 되돌리기용
  const [undoState, setUndoState] = useState(null);
  const attachments = useAttachments();
  const healthCheck = useHealthCheck();
  const { projectPaths, defaultProjectPath } = settings;

  // 프로젝트를 고르면 그 프로젝트의 기본 AI 적용
  // 이펙트가 아니라 고르는 시점에만 적용해, 복제로 넘어온 AI 를 덮어쓰지 않음
  const choosePath = (nextPath) => {
    setProjectPath(nextPath);
    // Unity 연동은 새 프로젝트의 기본값으로 돌아감
    setUnity(null);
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
    setMode(prefill.mode);
    // 값이 없으면(허브 관리 작업 열기) 쓰던 경로·초안을 그대로 둠
    if (prefill.cwd !== undefined) setProjectPath(prefill.cwd);
    if (prefill.prompt !== undefined) setPrompt(prefill.prompt);
    if (prefill.options) setOptions({ ...DEFAULT_OPTIONS, ...prefill.options });
    // 복제 원본이 Codex 단독 작업이면 그 모델 설정은 검증용이 아니라 작업용이었으므로 이어받지 않음
    if (prefill.options) setModels(prefill.provider === TASK_WORKER || !prefill.provider ? prefill.options.models ?? {} : {});
    setCategory(prefill.category ?? 'auto');
    setUnity(prefill.options?.unity ?? null);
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
  // { questions, prompt }: 질문을 받은 요청. 요청 글을 고치면 버림
  const [clarifyState, setClarifyState] = useState(null);
  const [clarifying, setClarifying] = useState(false);
  const [clarifyNote, setClarifyNote] = useState('');
  // { tasks, prompt }: 쪼개기 미리보기 후보를 받은 요청. 요청 글을 고치면 버림
  const [splitState, setSplitState] = useState(null);
  const [splitting, setSplitting] = useState(false);
  const [splitNote, setSplitNote] = useState('');
  useEffect(() => {
    if (clarifyState && clarifyState.prompt !== prompt) setClarifyState(null);
    if (splitState && splitState.prompt !== prompt) setSplitState(null);
  }, [prompt]);

  const submit = async (event) => {
    event.preventDefault();
    // 되묻기 질문·쪼개기 후보가 떠 있으면 카드의 버튼으로만 실행
    if (submitting || blockReason || clarifyState || splitState) return;
    setClarifyNote('');
    setSplitNote('');
    if (clarifyOn) {
      setSubmitting(true);
      setClarifying(true);
      try {
        const result = await api.clarify({ prompt, cwd: (shownPath ?? '').trim(), category: quickStart ? 'auto' : category, purpose: options.purpose });
        if (result.questions?.length) {
          setClarifyState({ questions: result.questions, prompt });
          return;
        }
        // 실패해도 실행은 막지 않음
        if (result.error) setClarifyNote(`되묻기를 건너뜀 (${result.error})`);
      } catch (error) {
        setClarifyNote(`되묻기를 건너뜀 (${error.message})`);
      } finally {
        setClarifying(false);
        setSubmitting(false);
      }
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

  const taskOptions = () => ({ ...options, models, dependsOn: dependsOn || null, startNow, category: quickStart ? 'auto' : category, unity: unityOn, modelAuction: false,
    ...(subtaskParentId && { parentId: subtaskParentId }), paths: scopePaths, quick, writable: investigateReadOnly && Boolean(options.writable) });
  const resetForm = () => {
    // 빠른 답·조사 읽기 전용 끄기는 그 작업에만
    setQuickChoice(null);
    setOptions((previous) => ({ ...previous, writable: undefined }));
    setPrompt('');
    setClarifyState(null);
    setSplitState(null);
    setParentId(null);
    setScopeText('');
    setDependsOn('');
    setStartNow(false);
    setCategory('auto');
    setUnity(null);
    attachments.clear();
  };

  // 실행 전 요청 쪼개기 미리보기 (server/split-preview.js): 요청을 작업 후보로 나눠 보여 주고 고른 것만 작업으로 만듦
  const previewSplit = async () => {
    if (submitting || blockReason || clarifyState || splitState) return;
    setSplitNote('');
    setSubmitting(true);
    setSplitting(true);
    try {
      const result = await api.previewSplit({ prompt, cwd: (shownPath ?? '').trim(), category: quickStart ? 'auto' : category, purpose: options.purpose });
      if (result.tasks?.length >= 2) setSplitState({ tasks: result.tasks, prompt });
      else setSplitNote(result.error ? `나누지 못함 (${result.error})` : '나누지 않아도 되는 요청입니다 — 그대로 실행하세요');
    } catch (error) {
      setSplitNote(`나누지 못함 (${error.message})`);
    } finally {
      setSplitting(false);
      setSubmitting(false);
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
          options: { ...base, isolate: false, quick: false, dependsOn: task.dependsOnKey ? idOf.get(task.dependsOnKey) : base.dependsOn },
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
  const applyExample = (example) => replacePrompt(example.text);
  // 설정의 작업 분야에 대분류·소분류를 추가(이미 있으면 그것을 선택)하고 바로 고름. 기타 앞에 끼워 넣어 대분류 순서가 밀리지 않게 함
  const addCategory = async () => {
    const group = newCategory.group.trim();
    const label = newCategory.label.trim();
    if (!group || !label) return setErrorMessage('대분류와 소분류 이름을 모두 입력하세요');
    const existing = groups.find((item) => item.title === group)?.items.find((item) => item.label === label);
    if (existing) { setCategory(existing.id); setNewCategory(null); setErrorMessage(''); return; }
    const created = { id: `c-${Math.random().toString(36).slice(2, 8)}`, label, group, keywords: '', hint: '', template: '' };
    const otherAt = categories.findIndex((item) => item.id === 'other');
    try {
      await saveSettings({ categories: otherAt < 0 ? [...categories, created] : [...categories.slice(0, otherAt), created, ...categories.slice(otherAt)] });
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

  // 새 작업에 필요한 CLI: 작업하는 Claude 와 검증하는 Codex
  const requiredClis = [{ id: TASK_WORKER, role: '작업' }, { id: TASK_REVIEWER, role: '검증' }];
  const cliOf = (cliId) => healthCheck.health?.providers.find((cli) => cli.id === cliId);
  const failedRequired = requiredClis.filter((required) => cliOf(required.id) && !cliOf(required.id).available);

  // 실행 직전 요약: 고급 옵션이 접혀 있어도 어떤 조건으로 실행될지 보이게. 실제로 적용되는 옵션만 표시
  const providerName = providers.find((option) => option.id === provider)?.label ?? provider;
  const modelChoiceOf = (providerId) => providers.find((option) => option.id === providerId)?.models?.find((candidate) => candidate.id === models[providerId]);
  const setModel = (providerId, model) => setModels((previous) => ({ ...previous, [providerId]: model || undefined }));
  const dependency = dependsOn ? sessions.find((session) => session.id === dependsOn) : null;
  const categories = settings.categories ?? [];
  const groups = categoryGroups(categories);
  const categoryGroup = category === 'auto' ? null : groups.find((group) => group.items.some((item) => item.id === category));
  const unityOn = unity ?? Boolean(settings.projects?.[projectPath.trim()]?.unity);
  const purpose = PURPOSES.find((candidate) => candidate.id === (options.purpose ?? 'general')) ?? PURPOSES.at(-1);
  // 읽기 전용 체크는 하위 작업에만 적용 (서버도 부모 없는 작업의 readOnly 는 무시)
  const subtaskReadOnly = Boolean(subtaskParentId && options.readOnly);
  // 빠른 답: 사용자가 켤 때만 (가벼운 모델·도구 없음·Codex 검증 없음, 서버 options.quick). 하위 작업은 서버가 무시하고 첨부는 도구 없이 못 읽어 뺌
  const quickEligible = !subtaskParentId && !attachments.attachments.length;
  const quick = quickEligible && quickChoice;
  // 조사 작업 읽기 전용 기본: 목적이 조사·파악인 일반 작업은 읽기 전용 (끄면 options.writable, 서버 investigateReadOnly)
  const investigateReadOnly = !subtaskParentId && !quick && purpose.id === 'investigate' && settings.investigateReadOnly !== false;
  // 수정 범위는 부모 폴더에서 같이 고치는 하위 작업에만 (읽기 전용·독립 작업 공간이면 서버도 버림)
  const scopeEditable = Boolean(subtaskParentId) && !subtaskReadOnly && !options.isolate;
  const scopePaths = scopeEditable ? [...new Set(scopeText.split('\n').map((line) => line.trim()).filter(Boolean))] : [];
  const runSummary = [
    subtaskParentId ? `하위 작업: ${parentSession?.title ?? subtaskParentId}` : null,
    shownPath.trim() ? folderName(shownPath.trim()) : null,
    `${category === 'auto' ? '분야 자동(AI 판단)' : `분야 ${categoryLabel(categories, category)}`} · ${purpose.label}`,
    unityOn ? 'Unity 연동' : null,
    quick ? `⚡ 빠른 답 · 가벼운 모델·도구 없음·Codex 검증 없음` : `${mode === 'hub' && !subtaskParentId ? '허브 관리' : '단일 실행'} · ${providerName} 작업 → Codex 검증`,
    investigateReadOnly && !options.writable ? '조사 작업 · 읽기 전용(파일 수정·Bash 없음)' : null,
    subtaskParentId ? (subtaskReadOnly ? '읽기 전용 · 다른 작업과 동시 실행' : options.isolate ? '부모 폴더에서 갈라진 독립 작업 공간'
      : scopePaths.length ? `부모 작업과 같은 폴더 · 범위 ${scopePaths.length}곳(겹치지 않으면 병렬)` : '부모 작업과 같은 폴더 · 범위 없음(하나씩)') : options.isolate ? '독립 작업 공간(브랜치)' : '원본 폴더에서 직접',
    options.stepRunner ? '계획 후 체크리스트 항목별 단계 실행' : null,
    options.pairReview ? '작업 중 Codex 동시 페어 리뷰' : null,
    options.subtaskIsolate && !subtaskParentId ? 'AI 제안 하위 작업은 각자 작업 공간' : null,
    options.subtaskPlanParallel === false && !subtaskParentId ? '하위 작업은 계획부터 차례로' : null,
    ...requiredClis.map((required) => {
      const choice = modelChoiceOf(required.id);
      return choice && `${providers.find((option) => option.id === required.id)?.label} ${choice.label}`;
    }),
    options.noSubagents ? '서브에이전트 안 씀' : null,
    options.autoSubtasks && !subtaskParentId ? '하위 작업 제안 자동 승인' : null,
    options.budgetUsd > 0 ? `비용 $${options.budgetUsd} 넘으면 중단` : null,
    options.timeLimitMinutes > 0 ? `${options.timeLimitMinutes}분 넘으면 중단` : null,
    dependency ? `선행: ${dependency.title}` : null,
    startNow ? '동시 실행 한도 무시' : null,
    attachments.attachments.length ? `첨부 ${attachments.attachments.length}개` : null,
  ].filter(Boolean);

  return (
    <form className={`new-session-form${quickStart ? ' quick-task-form' : ''}`} onSubmit={submit}>
      {quickStart ? <h3>새 작업 요청</h3> : <TitleRow>새 작업</TitleRow>}
      {!quickStart && isFirstUse && !guideDismissed && (
        <section className="start-guide" aria-label="처음 시작하기">
          <div className="start-guide-header">
            <h4>처음 시작하기</h4>
            <button type="button" className="link-button" onClick={() => setGuideDismissed(true)}>안내 닫기</button>
          </div>
          <ol>
            <li>
              <strong>프로젝트 경로 등록</strong> — AI 가 읽고 고칠 폴더입니다. AI 는 이 폴더를 기준으로 작업하므로 가장 먼저 정해야 합니다.
            </li>
            <li>
              <strong>실행 설정 확인</strong> — 프로젝트 기본값으로 시작합니다. AI·분류·실행 방식은 아래 실행 설정에서 바꿀 수 있습니다.
            </li>
            <li>
              <strong>작업 내용 입력 후 실행</strong> — <em>무엇을</em>, <em>어디서</em>, <em>완료 기준</em>을 적으면 결과가 정확해집니다. 아래 예시를 눌러 형식을 참고하세요.
            </li>
          </ol>
        </section>
      )}

      {subtaskParentId && (
        <p className="subtask-notice" role="status">
          <span><strong>하위 작업</strong> · 부모: {parentSession?.title ?? subtaskParentId}</span>
          {subtaskWorkDir && <span title={subtaskWorkDir}>작업 폴더: <code>{subtaskWorkDir}</code>{parentSession?.worktree ? ' (부모의 독립 작업 공간)' : ''}</span>}
          <span className="form-hint">작업 폴더·분야·목적·모델·Unity·MCP·서브에이전트 설정은 부모 작업을 그대로 따르고, 독립 작업 공간·실행 방식은 적용되지 않습니다. 같은 작업 공간에서는 부모와 하위 작업이 한 번에 하나씩 실행됩니다.</span>
          <button type="button" className="link-button" onClick={() => setParentId(null)}>일반 작업으로 바꾸기</button>
        </p>
      )}
      <label className="prompt-field">작업 내용 (제목은 자동 요약)
        <textarea
          rows={quickStart ? 4 : 8}
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value);
            setUndoState(null);
          }}
          onKeyDown={submitOnEnter}
          {...attachments.inputHandlers}
          placeholder={'무엇을 · 어디서 · 완료 기준을 적으면 정확해집니다 (Enter 실행, Shift+Enter 줄바꿈)\n예: src/api/user.js 의 사용자 조회에 캐시를 추가하고, 기존 테스트가 통과하는지 확인해줘'}
        />
      </label>
      <AttachmentBar state={attachments} />
      {!quickStart && showRunSettings && !prompt.trim() && (
        <div className="prompt-examples" aria-label="작업 내용 예시">
          <span className="form-hint">예시:</span>
          {PROMPT_EXAMPLES.map((example) => (
            <button key={example.label} type="button" className="example-chip" onClick={() => applyExample(example)} title={example.text}>
              {example.label}
            </button>
          ))}
        </div>
      )}
      {errorMessage && <p className="error" role="alert">{errorMessage}</p>}
      {failedRequired.length > 0 && (
        <div className="cli-warning" role="alert">
          {failedRequired.map((required) => (
            <p key={`${required.id}-${required.role}`}>
              ⚠ {cliOf(required.id).label} ({required.role} 담당): {cliProblem(cliOf(required.id))}.
            </p>
          ))}
          <div className="cli-warning-actions">
            <button type="button" onClick={healthCheck.check} disabled={healthCheck.checking}>{healthCheck.checking ? '점검 중…' : '다시 점검'}</button>
          </div>
        </div>
      )}
      {!quickStart && <section className="run-settings">
        <button type="button" className="run-settings-toggle" aria-expanded={showRunSettings} aria-controls="new-task-settings" onClick={() => setShowRunSettings(!showRunSettings)}>
          {showRunSettings ? '▾ 실행 설정 접기' : '▸ 실행 설정 변경'}
        </button>
      {showRunSettings && <p className="run-summary" aria-label="실행 설정 요약">
        <span className="run-summary-label">실행 설정</span>
        {runSummary.map((part) => <span key={part} className="run-summary-item">{part}</span>)}
      </p>}
        <div id="new-task-settings" hidden={!showRunSettings} className="run-settings-body">
      <Readiness healthCheck={healthCheck} requiredClis={requiredClis} projectPathCount={settingsLoaded ? projectPaths.length : null} />
      <div className="option-row inline-row">
        <label className="option-project">프로젝트 경로
          <select value={shownPath} disabled={mode === 'hub' || Boolean(subtaskParentId)} title={subtaskParentId ? '하위 작업은 부모 작업의 폴더에서 실행됩니다' : mode === 'hub' ? '허브 관리 작업은 허브 폴더에서 실행됩니다' : undefined} onChange={(event) => choosePath(event.target.value)}>
            {!projectPaths.includes(shownPath) && <option value={shownPath}>{shownPath || '경로 선택'}</option>}
            {projectPaths.map((item) => (
              <option key={item} value={item}>{item === defaultProjectPath ? `★ ${item}` : item}</option>
            ))}
          </select>
        </label>
        <button type="button" className={managingPaths ? 'selected' : ''} onClick={() => { setManagingPaths(!managingPaths); setShowRunSettings(true); }} aria-expanded={managingPaths}>
          경로 관리
        </button>
      </div>
      <div className="prompt-tools" aria-label="입력 도우미">
        {settings.prompts.length > 0 && (
          <select
            className="saved-prompt-select"
            value=""
            onChange={(event) => {
              const saved = settings.prompts.find((candidate) => candidate.id === event.target.value);
              if (saved) replacePrompt(saved.text);
            }}
            aria-label="내 프롬프트 불러오기"
          >
            <option value="">★ 내 프롬프트 ({settings.prompts.length})</option>
            {settings.prompts.map((saved) => <option key={saved.id} value={saved.id}>{saved.title}</option>)}
          </select>
        )}
        {prompt.trim() && <button type="button" className="example-chip" onClick={savePrompt} title="지금 내용을 내 프롬프트로 저장 (이름·삭제는 통계·설정 화면에서)">☆ 내 프롬프트로 저장</button>}
        {undoState && (
          <button type="button" className="link-button" onClick={() => { setPrompt(undoState.prompt); setUndoState(null); }}>
            되돌리기
          </button>
        )}
      </div>
      <div className="option-row inline-row">
        <label>실행 방식
          <select value={subtaskParentId ? 'single' : mode} disabled={Boolean(subtaskParentId)} title={subtaskParentId ? '하위 작업은 항상 단일 실행입니다' : undefined} onChange={(event) => setMode(event.target.value)}>
            <option value="single">단일 실행</option>
            <option value="hub">허브 관리 (허브 폴더, 병렬 즉시 실행)</option>
          </select>
        </label>
      </div>
      <div className="option-row inline-row">
        <ModelPicks providers={providers} models={models} setModel={setModel} />
      </div>

      <div className="option-row inline-row">
        <label title="같은 분야의 지난 작업(완료 처리한 것)이 참고 자료로 함께 전달되고, 목록·통계에서 분야별로 볼 수 있습니다">대분류
          <select value={categoryGroup?.title ?? 'auto'} onChange={(event) => setCategory(event.target.value === 'auto' ? 'auto' : groups.find((group) => group.title === event.target.value).items[0].id)}>
            <option value="auto">자동 (AI 판단)</option>
            {groups.map((group) => <option key={group.title} value={group.title}>{group.title}</option>)}
          </select>
        </label>
        {categoryGroup && (
          <label>소분류
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              {categoryGroup.items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="link-button" onClick={() => setNewCategory(newCategory ? null : { group: categoryGroup?.title ?? '', label: '' })} title="설정의 작업 분야에 대분류·소분류를 새로 추가합니다">{newCategory ? '분류 추가 닫기' : '+ 분류 추가'}</button>
      </div>
      <div className="option-row inline-row">
        <label title={PURPOSES.map((candidate) => `${candidate.label}: ${candidate.hint}`).join('\n')}>작업 목적
          <select value={purpose.id} onChange={(event) => updateOption('purpose', event.target.value)}>
            {PURPOSES.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
          </select>
        </label>
      </div>
      {newCategory && (
        <div className="option-row">
          <label>새 대분류
            <input list="new-category-groups" value={newCategory.group} maxLength={30} placeholder="예: 전투 (없는 이름이면 새 대분류)" onChange={(event) => setNewCategory({ ...newCategory, group: event.target.value })} />
            <datalist id="new-category-groups">{groups.map((group) => <option key={group.title} value={group.title} />)}</datalist>
          </label>
          <label>새 소분류
            <input value={newCategory.label} maxLength={30} placeholder="예: 펫" onChange={(event) => setNewCategory({ ...newCategory, label: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCategory(); } }} />
          </label>
          <button type="button" onClick={addCategory} disabled={!newCategory.group.trim() || !newCategory.label.trim()}>추가하고 선택</button>
          <span className="form-hint">추정 단어·코드 출발점은 🛠 설정의 작업 분야에서 채웁니다.</span>
        </div>
      )}
      <p className="form-hint purpose-hint">
        {purpose.hint}
        {purpose.id !== 'general' && !options.noSubagents && provider === 'claude' && ' · 단계마다 전용 서브에이전트를 씀 (작은 작업은 생략 가능)'}
      </p>
      {investigateReadOnly && (
        <label className="checkbox-label" title="조사·파악 작업은 기본으로 파일 수정 도구와 Bash 를 막고 실행합니다. 조사 뒤 고치려면 작업 화면 결과 탭의 '쓰기 허용' 으로 풀 수 있습니다">
          <input type="checkbox" checked={!options.writable} onChange={(event) => updateOption('writable', !event.target.checked)} />
          읽기 전용으로 조사 (파일 수정·Bash 없음)
        </label>
      )}
      {projectConfigured && <div className={`mode-guide mode-guide-${mode}`}>
        <span className="mode-guide-project">✓ 이 프로젝트의 지침·테스트 명령·수정 금지 경로가 함께 전달됩니다</span>
      </div>}
      <div className="advanced-options">
        <button type="button" className="link-button" onClick={() => setShowAdvanced(!showAdvanced)} aria-expanded={showAdvanced}>
          {showAdvanced ? '▾' : '▸'} 고급 옵션
          {!showAdvanced && (options.isolate || subtaskReadOnly || scopePaths.length > 0 || options.timeLimitMinutes > 0 || options.budgetUsd > 0 || options.noSubagents || options.stepRunner || options.pairReview
            || ((options.autoSubtasks || options.subtaskIsolate || options.subtaskPlanParallel === false) && !subtaskParentId) || dependsOn || startNow) && <span className="advanced-active"> · 사용 중</span>}
        </button>
        {showAdvanced && (
          <div className="advanced-grid">
            {subtaskParentId && (
              <label className="checkbox-label">
                <input type="checkbox" checked={subtaskReadOnly} onChange={(event) => updateOption('readOnly', event.target.checked)} />
                <span><strong>읽기 전용 (다른 작업과 동시에 실행)</strong> — 파일 수정 도구·Bash 를 막고 조사·분석·검토만 함. 같은 폴더를 고치지 않으므로 부모·다른 하위 작업을 기다리지 않고 바로 병렬로 실행 (동시 실행 한도는 지킴)</span>
              </label>
            )}
            {scopeEditable && (
              <label>수정 범위 (한 줄에 하나, 작업 폴더 기준 하위 폴더·파일)
                <textarea value={scopeText} rows={2} onChange={(event) => setScopeText(event.target.value)} placeholder={'예: Assets/Scripts/UI/Inventory\nAssets/Scripts/Net/Packet.cs'} />
                <span className="form-hint">범위가 겹치지 않는 하위 작업끼리는 같은 폴더에서 동시에 실행되고, 겹치면 만든 순서대로 실행됩니다. 비우면 작업 폴더 전체라 하나씩 실행. 범위 밖을 고치면 끝난 뒤 안내만 함</span>
              </label>
            )}
            <label className="checkbox-label">
              <input type="checkbox" checked={Boolean(options.isolate) && !subtaskReadOnly} disabled={subtaskReadOnly} onChange={(event) => updateOption('isolate', event.target.checked)} />
              {subtaskParentId
                ? <span><strong>독립 작업 공간(브랜치)에서 실행</strong> — 부모 작업 폴더에서 갈라진 자기 브랜치에서 실행해 다른 하위 작업과 동시에 돌 수 있음. 끝나면 이 작업 화면에서 부모 브랜치로 병합하거나 버림 (git 저장소만)</span>
                : <span><strong>독립 작업 공간(브랜치)에서 실행</strong> — 원래 폴더를 건드리지 않고, 끝난 뒤 병합하거나 버릴 수 있음. git 저장소만 가능하며 커밋 안 된 변경은 따라가지 않음</span>}
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={Boolean(options.stepRunner) && !subtaskReadOnly} disabled={subtaskReadOnly} onChange={(event) => updateOption('stepRunner', event.target.checked)} />
              <span><strong>체크리스트 단계 실행</strong> — 먼저 읽기 전용으로 계획·체크리스트를 세우고(질문이 없으면 바로 진행) 체크리스트 항목마다 짧은 턴을 따로 돌리고, 항목마다 허브 자동 확인(Unity 컴파일·테스트 명령)을 통과해야 다음 항목으로 넘어감. 확인이 없으면 AI 의 완료 보고로 판단. 진행도 = 통과한 항목 수</span>
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={Boolean(options.pairReview) && !subtaskReadOnly} disabled={subtaskReadOnly} onChange={(event) => updateOption('pairReview', event.target.checked)} />
              <span><strong>동시 페어 리뷰</strong> — Claude 가 고치는 동안 수정이 잠시 멈출 때마다 Codex(낮은 추론 강도)가 방금 바뀐 조각을 리뷰해, 지적이 있으면 실행 중인 턴에 바로 넣음(못 넣으면 다음 턴에). 작업당 최대 8번, Codex 사용량이 더 듦</span>
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={Boolean(options.noSubagents)} onChange={(event) => updateOption('noSubagents', event.target.checked)} />
              <span><strong>서브에이전트 사용 안 함</strong> — 서브에이전트는 호출마다 별도 맥락이라 사용량이 큼. Claude 는 도구 자체를 막고, Codex 는 지시문으로만 안내</span>
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={Boolean(options.autoSubtasks) && !subtaskParentId} disabled={Boolean(subtaskParentId)} onChange={(event) => updateOption('autoSubtasks', event.target.checked)} />
              <span><strong>하위 작업 제안 자동 승인</strong> — AI 가 작업을 나눠 제안하면 승인 없이 바로 하위 작업으로 만들어 같은 폴더에서 실행 (AI 가 적은 수정 범위가 안 겹치면 동시에, 겹치면 차례로). 하위 작업은 제안할 수 없어 끔</span>
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={Boolean(options.subtaskIsolate) && !subtaskParentId} disabled={Boolean(subtaskParentId)} onChange={(event) => updateOption('subtaskIsolate', event.target.checked)} />
              <span><strong>AI 제안 하위 작업은 각자 독립 작업 공간에서</strong> — 제안을 승인하면 하위 작업마다 이 작업 폴더에서 갈라진 브랜치를 만들어 동시에 실행. 각자 끝난 뒤 병합 (git 저장소만)</span>
            </label>
            <label className="checkbox-label">
              {/* 저장된 옛 옵션에는 값이 없어 undefined 도 켬으로 봄 (서버도 false 일 때만 끔) */}
              <input type="checkbox" checked={options.subtaskPlanParallel !== false && !subtaskParentId} disabled={Boolean(subtaskParentId)} onChange={(event) => updateOption('subtaskPlanParallel', event.target.checked)} />
              <span><strong>하위 작업은 분석·계획을 동시에, 구현은 차례로</strong> — 이 작업 폴더를 함께 쓰는 하위 작업은 먼저 읽기 전용으로 계획을 세우고(형제와 동시에), 질문 없이 끝나면 자동 승인해 구현은 하나씩 실행(AI 가 적은 수정 범위가 안 겹치는 구현끼리는 동시에). 읽기 전용·독립 작업 공간 하위 작업은 원래대로 처음부터 동시에</span>
            </label>
            <div className="option-row">
              <label>실행 시간 한도
                <select value={options.timeLimitMinutes} onChange={(event) => updateOption('timeLimitMinutes', Number(event.target.value))}>
                  {TIME_LIMIT_CHOICES.map((minutes) => <option key={minutes} value={minutes}>{minutes ? `${minutes}분 넘으면 중단` : '제한 없음'}</option>)}
                </select>
              </label>
              <label title="작업 누적 비용(Codex 는 추정액)이 넘으면 다음 단계·추가 지시를 실행하지 않음. Claude 는 남은 금액을 실행 상한으로도 넘김. Codex 는 응답이 끝난 뒤에 확인하므로 한 응답 안에서는 넘을 수 있음">비용 한도
                <select value={options.budgetUsd ?? 0} onChange={(event) => updateOption('budgetUsd', Number(event.target.value))}>
                  {BUDGET_CHOICES.map((usd) => <option key={usd} value={usd}>{usd ? `$${usd} 넘으면 중단` : '제한 없음'}</option>)}
                </select>
              </label>
              <label className="option-project">선행 작업 (끝난 뒤 자동 시작)
                <select value={dependsOn} onChange={(event) => setDependsOn(event.target.value)}>
                  <option value="">없음</option>
                  {dependencyChoices.map((session) => (
                    <option key={session.id} value={session.id}>[{STATUS_LABELS[session.status]}] {session.title}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="checkbox-label">
              <input type="checkbox" checked={startNow} onChange={(event) => setStartNow(event.target.checked)} />
              <span>동시 실행 한도를 무시하고 바로 시작</span>
            </label>
          </div>
        )}
      </div>
      {managingPaths && (
        <section className="target-panel" aria-label="프로젝트 경로 관리">
          <p className="form-hint">폴더 전체 경로를 붙여넣고 등록하세요. 탐색기 주소창에서 복사할 수 있습니다. 실행한 경로는 자동으로 등록됩니다.</p>
          <div className="target-input-row">
            <input
              value={projectPath}
              onChange={(event) => { setProjectPath(event.target.value); setUnity(null); }}
              placeholder="C:\path\to\project"
              aria-label="등록할 프로젝트 경로"
            />
            <button type="button" disabled={!projectPath.trim() || pathRegistered} onClick={registerPath}>등록</button>
          </div>
          <TargetList items={projectPaths} defaultItem={defaultProjectPath} selectedItem={projectPath} emptyText="등록된 경로 없음" onPick={choosePath} onToggleDefault={pickedPath => savePaths({ defaultProjectPath: pickedPath === defaultProjectPath ? null : pickedPath })} onRemove={pickedPath => savePaths({ projectPaths: projectPaths.filter(item => item !== pickedPath), defaultProjectPath: defaultProjectPath === pickedPath ? null : defaultProjectPath })} />
          {pathRegistered && <GitPathField key={projectPath.trim()} saved={settings.projects?.[projectPath.trim()]?.gitPath ?? ''} onSave={gitPath => savePaths({ projects: { ...settings.projects, [projectPath.trim()]: { ...settings.projects?.[projectPath.trim()], gitPath } } })} />}
        </section>
      )}
        </div>
      </section>}
      {/* 간편 생성(quickStart)에서도 보이게 실행 설정 묶음 밖에 둠 */}
      {quickEligible && (
        <label className="checkbox-label" title="켜면 가벼운 모델(🛠 설정의 빠른 답 모델)이 도구 없이 바로 답하고 Codex 검증을 하지 않습니다. 파일을 직접 봐야 하는 질문에는 켜지 마세요. 하위 작업·첨부가 있으면 보이지 않습니다">
          <input type="checkbox" checked={quick} onChange={(event) => setQuickChoice(event.target.checked)} />
          ⚡ 빠른 답 — 가벼운 모델·도구 없음·검증 없음으로 바로 답 (코드를 봐야 하는 질문에는 켜지 않기)
        </label>
      )}
      {quickStart && <div className="option-row quick-row">
        <div className="option-row inline-row">
          <label className="option-project">프로젝트
            <select value={projectPath} onChange={event => choosePath(event.target.value)}>
              {!projectPaths.includes(projectPath) && <option value={projectPath}>{projectPath || '프로젝트 선택'}</option>}
              {projectPaths.map(item => <option key={item} value={item}>{folderName(item)}</option>)}
            </select>
          </label>
        </div>
        <div className="option-row inline-row">
          <ModelPicks providers={providers} models={models} setModel={setModel} />
        </div>
        <span className="form-hint">Claude 작업 → Codex 검증 · 프로젝트 지침 적용 · 분야 자동{unityOn ? ' · Unity 연동' : ''}</span>
      </div>}
      {clarifyState && (
        <ClarifyPanel
          key={clarifyState.prompt}
          questions={clarifyState.questions}
          busy={submitting}
          onRun={(suffix) => create(suffix)}
          onSkip={() => create()}
          onCancel={() => setClarifyState(null)}
        />
      )}
      {splitState && (
        <SplitPanel
          key={splitState.prompt}
          tasks={splitState.tasks}
          busy={submitting}
          onCreate={createSplit}
          onRunWhole={() => { setSplitState(null); create(); }}
          onCancel={() => setSplitState(null)}
        />
      )}
      <div className="form-submit-row">
        {!clarifyState && !splitState && (
          <button type="submit" className="primary-button" disabled={submitting || Boolean(blockReason)}>
            {clarifying ? '모호한 점 확인 중…' : splitting ? '요청 나누는 중…' : submitting ? (options.isolate ? '작업 공간 만드는 중…' : '준비 중…') : quickStart ? '표준규칙으로 새 작업 실행' : dependsOn ? '대기열에 등록' : '실행'}
          </button>
        )}
        {!clarifyState && !splitState && !quickStart && mode !== 'hub' && (
          <button type="button" disabled={submitting || Boolean(blockReason) || !prompt.trim()} onClick={previewSplit} title="실행하기 전에 가벼운 모델(haiku)이 요청을 따로 실행할 작업 후보로 나눠 보여 줍니다. 고른 후보만 작업으로 만듭니다 (앞 후보가 필요한 후보는 선행 작업으로 연결)">
            나눠 보기
          </button>
        )}
        <label className="clarify-toggle" title="실행 전에 가벼운 모델(haiku)이 요청에서 결과가 갈릴 만한 모호한 점을 최대 3개 객관식으로 묻습니다. 분명한 요청이면 바로 실행">
          <input type="checkbox" checked={clarifyOn} onChange={(event) => setClarifyOn(event.target.checked)} /> 실행 전 되묻기
        </label>
        {clarifyNote && <span className="form-hint">{clarifyNote}</span>}
        {splitNote && <span className="form-hint">{splitNote}</span>}
        {blockReason && <span className="form-hint">{blockReason}</span>}
        {!quickStart && !blockReason && mode !== 'hub' && <span className="form-hint">동시 실행 한도를 넘으면 `대기` 로 들어가 순서대로 시작합니다</span>}
      </div>
    </form>
  );
}

// 작업 AI(Claude)와 검증 AI(Codex)의 모델·effort 선택. 비워 두면 서버가 작업 목적별 기본 effort 를 씀
function ModelPicks({ providers, models, setModel }) {
  return [[TASK_WORKER, 'Claude 작업'], [TASK_REVIEWER, 'Codex 검증']].map(([providerId, title]) => {
    const option = providers.find((candidate) => candidate.id === providerId);
    if (!option?.models?.length) return null;
    return (
      <label key={providerId} className="model-pick" title={`${title}에 쓸 모델·effort. 비우면 기본 모델과 작업 목적별 기본 effort`}>{title}
        <ModelSelect provider={option} value={models[providerId] ?? ''} onChange={(model) => setModel(providerId, model)} ariaLabel={title} />
      </label>
    );
  });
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
  if (errorMessage) return <p className="readiness readiness-problem" role="alert">준비 상태 점검 실패: {errorMessage} <button type="button" onClick={check}>다시 점검</button></p>;
  if (!health || projectPathCount === null) return <p className="readiness form-hint">{checking ? '실행 환경 확인 중…' : ''}</p>;
  const requiredMissing = health.providers.filter(cli => requiredClis.some(required => required.id === cli.id) && !cli.available);
  if (!requiredMissing.length && projectPathCount > 0) return <p className="readiness form-hint">✓ 지금 설정에 필요한 준비 완료 <span className="readiness-note">(로그인 상태는 실행 시 확인됨)</span></p>;
  return <section className="readiness readiness-problem" aria-label="시작 준비"><h4>시작 준비</h4><ol>{health.providers.map(cli => <li key={cli.id} className={cli.available ? 'done' : ''}>{cli.label}: {cli.available ? `설치됨 (${cli.version})` : `${cliProblem(cli)}. ${INSTALL_HINTS[cli.id] ?? ''}`}</li>)}<li>프로젝트 경로 {projectPathCount}개 등록됨</li></ol><button type="button" onClick={check} disabled={checking}>{checking ? '점검 중…' : '다시 점검'}</button></section>;
}

// 선택한 경로의 Git 커밋 경로: 작업 폴더가 저장소 루트가 아닐 때(저장소가 안쪽 폴더) 변경 파일 탭의 커밋이 쓸 저장소 위치
function GitPathField({ saved, onSave }) {
  const [value, setValue] = useState(saved);
  return (
    <div className="git-path-field">
      <p className="form-hint">Git 커밋 경로 (선택) — 위에서 고른 폴더 안쪽에 git 저장소가 있을 때 그 폴더를 적으세요. 상대 경로는 작업 폴더 기준이고, 비우면 작업 폴더를 씁니다. 변경 파일 탭의 커밋이 이 저장소에 만들어집니다.</p>
      <div className="target-input-row">
        <input value={value} onChange={event => setValue(event.target.value)} placeholder="예: YulGangS 또는 C:\path\to\repo" aria-label="Git 커밋 경로" />
        <button type="button" disabled={value.trim() === saved} onClick={() => onSave(value.trim())}>저장</button>
      </div>
    </div>
  );
}

function TargetList({ items, defaultItem, selectedItem, emptyText, onPick, onToggleDefault, onRemove }) {
  if (items.length === 0) return <p className="project-paths-empty">{emptyText}</p>;
  return items.map((item) => {
    const isDefault = item === defaultItem;
    return (
      <div key={item} className={`project-path-row ${item === selectedItem ? 'selected' : ''}`}>
        <button type="button" className="project-path-name" title={item} onClick={() => onPick(item)}>{item}</button>
        <button type="button" className={isDefault ? 'project-path-default' : ''} onClick={() => onToggleDefault(item)}>
          {isDefault ? '★ 기본' : '기본 지정'}
        </button>
        <button type="button" onClick={() => onRemove(item)}>삭제</button>
      </div>
    );
  });
}

// Enter 전송, Shift+Enter 줄바꿈. 한글 조합 중 Enter 는 글자 확정용이라 무시
export function submitOnEnter(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.currentTarget.form.requestSubmit();
}

export function HubStart({ provider, onCreated, compact = false }) {
  const [prompt, setPrompt] = useStoredState(`draft:hub:${provider?.id}`, '');
  const [errorMessage, setErrorMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const label = provider?.label ?? '';
  const attachments = useAttachments();

  const submit = async (event) => {
    event.preventDefault();
    if (!provider || !prompt.trim() || submitting) return;
    setSubmitting(true);
    setErrorMessage('');
    try {
      const session = await api.startHubSession(provider.id, attachments.withAttachments(prompt));
      setPrompt('');
      attachments.clear();
      onCreated(session);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="new-session-form" onSubmit={submit}>
      {!compact && <TitleRow>허브 관리 대화 · {label}</TitleRow>}
      {!compact && <p className="form-hint">
        AgentHubPG 자체 폴더에서 {label} 와 대화합니다. 이 대시보드의 설정·코드를 고치거나 사용법을 물어볼 때 씁니다.
        일반 프로젝트 작업은 `+ 새 작업` 을 이용하세요. AI 마다 대화가 하나씩 있고 계속 이어집니다.
      </p>}
      <textarea
        rows={5}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={submitOnEnter}
        {...attachments.inputHandlers}
        placeholder="메시지 (Enter 전송, Shift+Enter 줄바꿈)"
        aria-label={`${label} 허브 관리 대화 메시지`}
      />
      <AttachmentBar state={attachments} />
      {errorMessage && <p className="error" role="alert">{errorMessage}</p>}
      <div className="form-submit-row">
        <button type="submit" className="primary-button" disabled={submitting || !prompt.trim() || attachments.uploading}>{submitting ? '준비 중…' : '보내기'}</button>
      </div>
    </form>
  );
}
