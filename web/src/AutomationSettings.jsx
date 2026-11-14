import React, { useEffect, useRef, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TimeInput } from '@astryxdesign/core/TimeInput';
import * as api from './api.js';
import { useConfirm } from './ConfirmDialog.jsx';
import { Icon } from './icons.jsx';
import { Markdown } from './markdown.jsx';
import { folderName, formatRelative } from './util.js';

// 🛠 설정 화면의 자동화 묶음: 실행 자동화(한도 보류·자동 재시도·이어하기·자동 확인·승인·종합 보고·자리 비움 결정 확인) · 휴대폰 알림 · 예약 작업
// save(patch): SettingsPage 의 저장 (불러온 설정 전체에 덮어 PUT)

const AWAY_REFRESH_DEBOUNCE_MS = 800;

// 설정 한 줄: 왼쪽 이름·설명, 오른쪽 조작 (좁은 폭이면 위아래). 조작은 Astryx 부품이라 제 label 이 있어(이름은 isLabelHidden 으로 넘김)
// 줄을 label 로 감싸지 않고, 이름을 누르면 예전 label 처럼 오른쪽 첫 조작으로 보냄 (켬/끔 스위치는 바꾸고 나머지는 포커스)
// group: 스위치 여러 개처럼 조작이 둘 이상이면 이름 붙은 묶음이고 이름을 눌러도 아무 일 없음
export function SettingRow({ name, hint, title, group = false, children }) {
  const activate = (event) => {
    const control = event.currentTarget.nextElementSibling?.querySelector('input, button, textarea');
    if (control?.getAttribute('role') === 'switch') control.click();
    else control?.focus();
  };
  return (
    <div className="setting-row" title={title} role={group ? 'group' : undefined} aria-label={group ? name : undefined}>
      <span className="setting-text" onClick={group ? undefined : activate}>
        <span className="setting-name">{name}</span>
        {hint && <span className="setting-hint">{hint}</span>}
      </span>
      <span className="setting-control">{children}</span>
    </div>
  );
}
// 긴 체크박스 문구를 이름과 설명으로 나눔: "이름 — 설명" 또는 끝의 "(설명)"
export function splitSettingLabel(text) {
  const dash = text.indexOf(' — ');
  if (dash > 0) return [text.slice(0, dash), text.slice(dash + 3)];
  const match = text.match(/^(.+?)\s*\(([^()]+)\)$/);
  return match ? [match[1], match[2]] : [text, ''];
}
// 켬/끔 설정 한 줄 (바로 저장되는 설정이라 Astryx 지침대로 Switch, 오른쪽 조작 열)
export function SettingToggle({ label, title, checked, onChange }) {
  const [name, hint] = splitSettingLabel(label);
  return (
    <SettingRow name={name} hint={hint} title={title}>
      <Switch label={name} description={hint || undefined} isLabelHidden value={checked} onChange={(value) => onChange(value)} />
    </SettingRow>
  );
}

// 자리 비움 모드(server/away-mode.js)로 AI 가 대신 정한 결정 중 확인 안 한 것. 확인하면 목록에서 빠지고,
// 그 작업이 결정 한도(3개)에 걸려 멈춰 있었으면 다음 질문부터 다시 대신 정할 수 있음
function AwayDecisions({ onSelect }) {
  const [groups, setGroups] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const load = () => api.fetchAwayDecisions().then(setGroups).catch((error) => setErrorMessage(error.message));
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    loadRef.current();
    let timer = null;
    const unsubscribe = api.subscribe((message) => {
      if (message.type !== 'session') return;
      clearTimeout(timer);
      timer = setTimeout(() => loadRef.current(), AWAY_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); clearTimeout(timer); };
  }, []);
  const ack = (sessionId, decisionId) => api.ackAwayDecision(sessionId, decisionId).then(setGroups).catch((error) => setErrorMessage(error.message));
  const count = (groups ?? []).reduce((sum, group) => sum + group.decisions.length, 0);
  if (!errorMessage && count === 0) return null;
  return (
    <div className="away-section" aria-label="자리 비움 결정">
      {errorMessage && <Banner status="error" role="alert" title={errorMessage} />}
      {count > 0 && (
        <>
          <h4>자리 비움 중 AI 가 대신 정한 결정 {count}개 <Button size="sm" variant="ghost" label="모두 확인" onClick={() => Promise.all(groups.map((group) => api.ackAwayDecision(group.sessionId))).then(load)} /></h4>
          {groups.map((group) => (
            <article key={group.sessionId} className="question-card away-card">
              <header className="question-head">
                <Button size="sm" variant="ghost" label={group.title} tooltip="작업 화면 열기 (다르게 하려면 그 작업에 지시를 보내세요)" onClick={() => onSelect?.(group.sessionId)} />
                <Button size="sm" variant="ghost" label="이 작업 결정 모두 확인" onClick={() => ack(group.sessionId)} />
              </header>
              {group.decisions.map((decision) => (
                <div key={decision.id} className="away-decision">
                  <p className="form-hint">{decision.kind === 'plan' ? '계획 자동 승인' : '질문'} · {formatRelative(decision.at)}</p>
                  {decision.kind !== 'plan' && <div className="question-body"><Markdown text={decision.question || '(질문 없음)'} /></div>}
                  <div className="away-answer"><strong>AI 가 정한 것:</strong> {decision.answer === null ? '진행 중…' : <Markdown text={decision.answer} />}</div>
                  <Button size="sm" label="확인" onClick={() => ack(group.sessionId, decision.id)} />
                </div>
              ))}
            </article>
          ))}
        </>
      )}
    </div>
  );
}

export function AutomationSection({ settings, save, onSelect }) {
  const checkbox = (key, label, title) => (
    <SettingToggle label={label} title={title} checked={settings[key] !== false} onChange={(checked) => save({ [key]: checked })} />
  );
  return (
    <section className="stats-section">
      <h3>실행 자동화</h3>
      <SettingRow name="사용량이 이만큼 차면 새 작업 시작 보류" hint="대기 화면의 '지금 실행' 은 그대로 시작" title="Claude 5시간·주간 사용률이 이 값 이상이면 한도가 풀릴 때까지 대기 작업을 시작하지 않습니다. 대기 화면의 '지금 실행' 은 그대로 시작합니다">
        <Selector
          label="사용량이 이만큼 차면 새 작업 시작 보류"
          isLabelHidden
          width="100%"
          options={[0, 80, 85, 90, 95, 98].map((percent) => ({ value: String(percent), label: percent ? `${percent}%` : '보류 안 함' }))}
          value={String(settings.usageHoldPercent ?? 90)}
          onChange={(value) => save({ usageHoldPercent: Number(value) })}
        />
      </SettingRow>
      <SettingRow name="진척 없이 이만큼 지나면 헛돌기 경고" hint="같은 도구 호출·같은 오류 반복은 시간과 무관하게 감지" title="실행 중인 작업이 이 시간 동안 파일 수정·체크리스트 진척이 없으면 작업 화면에 헛돌기 경고와 중단 버튼을 띄웁니다. 같은 도구 호출·같은 오류 반복은 이 값과 무관하게 감지합니다">
        <Selector
          label="진척 없이 이만큼 지나면 헛돌기 경고"
          isLabelHidden
          width="100%"
          options={[0, 5, 10, 15, 20, 30, 45, 60].map((minutes) => ({ value: String(minutes), label: minutes ? `${minutes}분` : '시간 기준 끔' }))}
          value={String(settings.stallMinutes ?? 15)}
          onChange={(value) => save({ stallMinutes: Number(value) })}
        />
      </SettingRow>
      {checkbox('autoRetryOnLimit', '사용량 한도로 실패한 작업을 한도가 풀린 뒤 자동으로 다시 시도 (같은 지시 최대 3번)')}
      {checkbox('autoResume', '서버 재시작으로 중단된 작업을 다시 켜질 때 이어서 실행 (6시간 안에 중단된 작업만, 허브 대화 제외)')}
      {checkbox('skipPermissions', '작업 AI 가 모든 도구(Bash 명령·작업 폴더 밖 편집 등)를 승인 없이 사용', '권한 확인을 건너뜁니다 (claude --permission-mode bypassPermissions). 계획 먼저 단계는 그대로 읽기 전용입니다. 끄면 아래 승인 방식을 씁니다')}
      {settings.skipPermissions !== false && checkbox('dangerCommandGuard', '그래도 되돌리기 어려운 명령(rm -rf·git push --force·git reset --hard 등)은 실행 전에 화면에서 확인', '작업 화면 위에 승인 요청이 뜨고, 허용하기 전까지 명령이 멈춰 있습니다. 거부하거나 25분 동안 답하지 않으면 막고 AI 에게 다른 방법을 쓰게 합니다')}
      {settings.skipPermissions !== false && checkbox('outputTrim', '빌드·테스트·린트 명령의 출력이 길면 앞 15줄·오류로 보이는 줄·끝 60줄만 AI 에게 보여줌 (작업 Claude)', '출력이 6000자를 넘을 때만 줄이고, 전체 출력은 임시 파일에 저장해 경로를 알려 줍니다. 백그라운드 실행·cd 가 든 명령은 그대로 둡니다')}
      {settings.skipPermissions === false && checkbox('permissionPrompts', '작업 AI 가 허용 안 된 명령(Bash 등)을 쓰려 하면 거부하지 않고 화면에서 승인받음', '끄면 예전처럼 바로 거부합니다. 승인 요청은 작업 화면 위에 뜨고, 25분 동안 답하지 않으면 거부합니다')}
      {checkbox('syntaxCheck', '.js·.mjs·.cjs 파일을 고친 직후 node --check 로 문법을 검사해 오류면 바로 알려 줌 (작업·허브 대화 Claude)', '파일을 실행하지 않고 구문만 봅니다. 오류가 나면 Claude 가 다음 단계로 넘어가기 전에 고치게 합니다. .jsx·.ts 는 검사하지 않습니다')}
      {checkbox('rereadGuard', '이미 읽었고 그 뒤 바뀌지 않은 파일 범위를 다시 읽으면 내용 대신 \'앞서 읽음\' 안내로 바꿈 (작업·허브 대화 Claude)', '같은 내용이 맥락에 두 번 실리지 않게 합니다. 안내를 받고도 같은 범위를 한 번 더 읽으면 그대로 읽힙니다 (맥락 압축·서브에이전트 대비)')}
      {checkbox('reportLimit', '작업 목적별로 최종 보고 글자 수 상한을 알리고, 넘으면 결과 탭에 표시 (조사 3000·신규 기능 2000·버그·일반 1500·정밀 수정 1200자)')}
      {checkbox('investigateReadOnly', '목적이 조사·파악인 새 작업은 기본으로 읽기 전용 (새 작업 폼에서 작업마다 끌 수 있고, 결과 탭의 \'쓰기 허용\' 으로 풀 수 있음)')}
      <SettingRow name="빠른 답 모델" hint="새 작업 폼의 '⚡ 빠른 답' 에 쓰는 모델 (도구·검증 없음)" title="새 작업 폼에서 '⚡ 빠른 답' 을 직접 켜면(기본 꺼짐) 이 모델이 도구 없이 바로 답하고 Codex 검증을 하지 않습니다">
        <Selector
          label="빠른 답 모델"
          isLabelHidden
          width="100%"
          options={['haiku', 'sonnet:low', 'sonnet'].map((model) => ({ value: model, label: model }))}
          value={settings.quickModel ?? 'haiku'}
          onChange={(quickModel) => save({ quickModel })}
        />
      </SettingRow>
      {checkbox('subtaskAutoReport','하위 작업이 모두 끝나면 부모 작업에 결과를 모아 보내 종합 보고를 받음 (Claude·Codex 호출이 한 번 더 듦)')}
      <SettingToggle
        label="자리 비움 모드 — 질문은 AI 가 안전한 쪽으로 정해 이어가고, 돌아오면 쌓인 결정을 아래에서 확인 (작업마다 확인 안 한 결정 3개까지)"
        title="작업이 질문으로 끝나면 사람을 기다리지 않고 '되돌리기 쉬운 쪽으로 정해 진행' 지시를 자동으로 보내고, 질문 없이 끝난 계획은 자동 승인합니다. 대신 정한 결정은 바로 아래 목록에서 한 번에 확인합니다"
        checked={Boolean(settings.awayMode)}
        onChange={(checked) => save({ awayMode: checked })}
      />
      <AwayDecisions onSelect={onSelect} />
      <SettingToggle
        label="서버를 재시작해도 실행 중인 작업 살리기 (실험적) — 작업 Claude·허브 대화 Claude 를 분리 실행해 새 서버가 다시 붙음. Codex 검증 턴은 지금처럼 중단 후 이어하기"
        title="작업 Claude 를 분리된 중계 프로세스(scripts/run-detached.js)로 실행하고 출력을 data/runs 에 남겨, 서버를 재시작해도 실행이 끊기지 않고 새 서버가 이어 붙습니다. 켠 뒤 새로 시작하는 실행부터 적용됩니다"
        checked={Boolean(settings.detachedRuns)}
        onChange={(checked) => save({ detachedRuns: checked })}
      />
      <p className="form-hint">테스트 명령 자동 실행은 프로젝트마다 켭니다 (사이드바 📁 옆 ⚙ 프로젝트 설정).</p>
    </section>
  );
}

export function NotifySection({ settings, save }) {
  const notify = settings.notify ?? {};
  const [url, setUrl] = useState(notify.url ?? '');
  const [status, setStatus] = useState('');
  useEffect(() => setUrl(notify.url ?? ''), [notify.url]);
  const test = async () => {
    setStatus('보내는 중…');
    try {
      await api.testNotify({ ...notify, url });
      setStatus('보냈습니다. 휴대폰에서 확인하세요');
    } catch (error) {
      setStatus(error.message);
    }
  };
  // 바로 저장되는 켬/끔이라 Switch (여러 개라 줄은 group)
  const toggle = (key, label) => (
    <Switch size="sm" label={label} value={notify[key] !== false} onChange={(checked) => save({ notify: { ...notify, [key]: checked } })} />
  );
  return (
    <section className="stats-section">
      <h3>휴대폰 알림</h3>
      <SettingRow name="알림 주소" hint="ntfy 토픽 주소 또는 Discord 웹훅" title="ntfy: https://ntfy.sh/<내 토픽> (앱에서 같은 토픽 구독) · Discord: 채널 설정 → 연동 → 웹후크 주소">
        <TextInput label="알림 주소" isLabelHidden containerClassName="setting-wide" value={url} onChange={setUrl} placeholder="https://ntfy.sh/내-비밀-토픽" />
        <Button label="저장" isDisabled={url === (notify.url ?? '')} onClick={() => save({ notify: { ...notify, url } })} />
        <Button label="시험 전송" isDisabled={!url} onClick={test} />
      </SettingRow>
      {status && <p className="form-hint" role="status">{status}</p>}
      <SettingRow group name="알릴 상황" hint="확인 대기 = 질문·계획 승인·도구 승인 요청">
        {toggle('completed', '완료')}
        {toggle('failed', '실패')}
        {toggle('waiting', '확인 대기')}
      </SettingRow>
      <p className="form-hint">작업 제목과 결론 한 줄이 외부 서비스로 전송됩니다. ntfy 토픽은 아는 사람 누구나 구독할 수 있으니 추측하기 어려운 이름을 쓰세요.</p>
    </section>
  );
}

const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
const emptySchedule = (cwd) => ({ title: '', cwd: cwd ?? '', prompt: '', time: '09:00', days: [], enabled: true });

// 예약 작업: 요일·시각이 되면 새 작업을 대기열에 넣음 (서버가 30초마다 확인, 예약 시각 뒤 60분 안에 서버가 켜져 있어야 함)
export function ScheduleEditor({ settings, save }) {
  const schedules = settings.schedules ?? [];
  const [draft, setDraft] = useState(null);
  const [lastRun, setLastRun] = useState({});
  const [confirmDialog, confirm] = useConfirm();
  const remove = async (item) => {
    const ok = await confirm({ title: '이 예약 작업을 지울까요?', target: item.title || item.prompt.split('\n')[0].slice(0, 60), impact: '정해 둔 시각에 더 이상 새 작업을 만들지 않음', confirmLabel: '삭제', danger: true });
    if (ok) commit(schedules.filter((candidate) => candidate.id !== item.id));
  };
  useEffect(() => {
    api.fetchScheduleState().then((state) => setLastRun(state.lastRun ?? {})).catch(() => {});
  }, [schedules.length]);
  const projectPaths = settings.projectPaths ?? [];
  const commit = (list) => save({ schedules: list });
  const saveDraft = () => {
    const item = { ...draft, title: draft.title.trim(), prompt: draft.prompt.trim() };
    commit(draft.id ? schedules.map((candidate) => (candidate.id === draft.id ? item : candidate)) : [...schedules, item]);
    setDraft(null);
  };
  const dayText = (days) => (days.length === 0 || days.length === 7 ? '매일' : days.map((day) => DAY_LABELS[day]).join('·'));
  return (
    <section className="stats-section">
      {confirmDialog}
      <h3>예약 작업 ({schedules.length})</h3>
      {schedules.length === 0 && !draft && <p className="form-hint">정해 둔 요일·시각에 새 작업을 자동으로 만듭니다 (예: 매일 아침 빌드 오류 점검).</p>}
      {schedules.map((item) => (
        <div key={item.id} className="saved-prompt-row">
          {/* 켜기·끄기는 바로 저장되어 Switch */}
          <Switch
            size="sm"
            title="켜기·끄기"
            label={item.title || item.prompt.split('\n')[0].slice(0, 30)}
            value={Boolean(item.enabled)}
            onChange={(enabled) => commit(schedules.map((candidate) => (candidate.id === item.id ? { ...candidate, enabled } : candidate)))}
          />
          <span className="saved-prompt-preview" title={`${item.cwd}\n\n${item.prompt}`}>
            {dayText(item.days)} {item.time} · {folderName(item.cwd)}{lastRun[item.id] ? ` · 마지막 ${lastRun[item.id]}` : ''}
          </span>
          <Button size="sm" variant="ghost" label="수정" onClick={() => setDraft({ ...item })} />
          <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="삭제" onClick={() => remove(item)} />
        </div>
      ))}
      {draft ? (
        <div className="schedule-form">
          <HStack gap={3} wrap="wrap" vAlign="end">
            <TextInput label="이름" width={200} value={draft.title} onChange={(title) => setDraft({ ...draft, title })} placeholder="예: 아침 콘솔 점검" />
            {/* 저장 값은 그대로 HH:MM. 허브에 언어 설정(InternationalizationProvider)이 없어 기본 en-US 12시간 표시가 되므로 24시간으로 고정 */}
            <TimeInput label="시각" hourFormat="24h" value={draft.time || undefined} onChange={(time) => setDraft({ ...draft, time: time ?? '' })} />
            <Selector
              label="프로젝트"
              placeholder="선택"
              width={220}
              options={projectPaths.map((projectPath) => ({ value: projectPath, label: folderName(projectPath), description: projectPath }))}
              value={draft.cwd}
              onChange={(cwd) => setDraft({ ...draft, cwd })}
            />
          </HStack>
          {/* 저장 단추로 한꺼번에 저장하는 양식 안이라 CheckboxInput */}
          <HStack gap={3} wrap="wrap" vAlign="center" role="group" aria-label="요일 (비우면 매일)">
            {DAY_LABELS.map((label, day) => (
              <CheckboxInput
                key={label}
                size="sm"
                label={label}
                value={draft.days.includes(day)}
                onChange={(checked) => setDraft({ ...draft, days: checked ? [...draft.days, day] : draft.days.filter((value) => value !== day) })}
              />
            ))}
            <span className="form-hint">비우면 매일</span>
          </HStack>
          <TextArea label="예약 작업 내용" isLabelHidden rows={4} value={draft.prompt} onChange={(prompt) => setDraft({ ...draft, prompt })} placeholder="작업 내용 (새 작업과 같은 규칙으로 실행되고 Codex 가 검증합니다)" />
          <HStack gap={2}>
            <Button label="저장" isDisabled={!draft.prompt.trim() || !draft.cwd} onClick={saveDraft} />
            <Button variant="ghost" label="취소" onClick={() => setDraft(null)} />
          </HStack>
        </div>
      ) : (
        <Button size="sm" variant="ghost" icon={<Icon name="plus" size={14} />} label="예약 작업 추가" isDisabled={!projectPaths.length} onClick={() => setDraft(emptySchedule(settings.defaultProjectPath ?? projectPaths[0]))} />
      )}
      <p className="form-hint">서버가 켜져 있어야 실행됩니다. 예약 시각 뒤 60분 안에 서버가 켜지면 그때 실행하고, 그보다 늦으면 다음 날로 넘어갑니다.</p>
    </section>
  );
}

// 레시피(다단계 흐름): 새 작업 화면에서 고르면 요청 글을 목표로 단계마다 작업을 만들어 앞 단계가 끝난 뒤 차례로 실행 (server/recipes.js)
const RECIPE_STEPS_MAX = 8;
const emptyRecipe = () => ({ name: '', steps: [{ title: '', prompt: '목표: {goal}\n\n' }] });
export function RecipesEditor({ settings, save }) {
  const recipes = settings.recipes ?? [];
  const [draft, setDraft] = useState(null);
  const [confirmDialog, confirm] = useConfirm();
  const commit = (list) => save({ recipes: list });
  const remove = async (recipe) => {
    const ok = await confirm({ title: '이 레시피를 지울까요?', target: recipe.name, impact: `${recipe.steps.length}단계 흐름이 새 작업 화면의 레시피 목록에서 빠짐`, confirmLabel: '삭제', danger: true });
    if (ok) commit(recipes.filter((candidate) => candidate.id !== recipe.id));
  };
  const saveDraft = () => {
    const item = { ...draft, name: draft.name.trim(), steps: draft.steps.map((step) => ({ title: step.title.trim(), prompt: step.prompt.trim() })).filter((step) => step.prompt) };
    commit(draft.id ? recipes.map((candidate) => (candidate.id === draft.id ? item : candidate)) : [...recipes, item]);
    setDraft(null);
  };
  const updateStep = (index, patch) => setDraft({ ...draft, steps: draft.steps.map((step, stepIndex) => (stepIndex === index ? { ...step, ...patch } : step)) });
  return (
    <section className="stats-section">
      {confirmDialog}
      <h3>레시피 ({recipes.length})</h3>
      <p className="form-hint">조사 → 수정 → 회귀 테스트 → 커밋 같은 흐름을 저장해 둡니다. 새 작업 화면에서 📋 레시피를 고르면 요청 글을 목표로 단계마다 작업을 만들고, 앞 단계가 끝나면 그 보고를 붙여 다음 단계를 시작합니다. 단계 요청의 <code>{'{goal}'}</code> 자리에 목표가 들어갑니다.</p>
      {recipes.map((recipe) => (
        <div key={recipe.id} className="saved-prompt-row">
          <strong>{recipe.name}</strong>
          <span className="saved-prompt-preview" title={recipe.steps.map((step, index) => `${index + 1}. ${step.title}\n${step.prompt}`).join('\n\n')}>{recipe.steps.map((step) => step.title || '단계').join(' → ')}</span>
          <Button size="sm" variant="ghost" label="수정" onClick={() => setDraft({ ...recipe, steps: recipe.steps.map((step) => ({ ...step })) })} />
          <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="삭제" onClick={() => remove(recipe)} />
        </div>
      ))}
      {draft ? (
        <div className="schedule-form">
          <TextInput label="이름" value={draft.name} onChange={(name) => setDraft({ ...draft, name })} placeholder="예: 버그 수정 흐름" />
          {draft.steps.map((step, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <VStack key={index} gap={1.5} className="recipe-step">
              <HStack gap={2} wrap="wrap" vAlign="end">
                <TextInput label={`${index + 1}단계 이름`} value={step.title} onChange={(title) => updateStep(index, { title })} placeholder="예: 조사" />
                <Button size="sm" variant="ghost" icon={<Icon name="arrowUp" size={14} />} label="위로" isDisabled={index === 0} onClick={() => setDraft({ ...draft, steps: [...draft.steps.slice(0, index - 1), step, draft.steps[index - 1], ...draft.steps.slice(index + 1)] })} />
                <Button size="sm" variant="ghost" icon={<Icon name="trash" size={14} />} label="단계 삭제" isDisabled={draft.steps.length === 1} onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, stepIndex) => stepIndex !== index) })} />
              </HStack>
              <TextArea label={`${index + 1}단계 요청`} isLabelHidden rows={3} value={step.prompt} onChange={(prompt) => updateStep(index, { prompt })} />
            </VStack>
          ))}
          <HStack gap={2} wrap="wrap">
            <Button variant="ghost" icon={<Icon name="plus" size={14} />} label="단계 추가" isDisabled={draft.steps.length >= RECIPE_STEPS_MAX} onClick={() => setDraft({ ...draft, steps: [...draft.steps, { title: '', prompt: '목표: {goal}\n\n' }] })} />
            <Button label="저장" isDisabled={!draft.name.trim() || !draft.steps.some((step) => step.prompt.trim())} onClick={saveDraft} />
            <Button variant="ghost" label="취소" onClick={() => setDraft(null)} />
          </HStack>
        </div>
      ) : (
        <Button size="sm" variant="ghost" icon={<Icon name="plus" size={14} />} label="레시피 추가" onClick={() => setDraft(emptyRecipe())} />
      )}
    </section>
  );
}

