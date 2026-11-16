import React, { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import * as api from './api.js';

// 🛠 설정 화면의 자동화 묶음: 실행 자동화(한도 보류·자동 재시도·이어하기·자동 확인·승인·종합 보고) · 휴대폰 알림
// save(patch): SettingsPage 의 저장 (불러온 설정 전체에 덮어 PUT)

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

export function AutomationSection({ settings, save }) {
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
