import React, { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import * as api from './api.js';

// 실행 중·실패 뒤 개입 도구: 헛돌기 경고(server/stall.js) · 실패 원클릭 진단(server/failure-diagnosis.js) · 비용 상한 계속

// 헛돌기 경고: 같은 도구 호출·같은 오류 반복이나 오래 진척 없음을 서버가 감지하면 session.stall 로 옴
export function StallBanner({ stall, onStop }) {
  return (
    <Banner
      className="stall-banner"
      status="warning"
      role="alert"
      title="헛돌고 있는 것 같습니다."
      description={stall.text}
      endContent={<Button size="sm" variant="destructive" label="중단" onClick={onStop} />}
      collapsible={false}
    />
  );
}

const DIAGNOSIS_ACTION_LABELS = { retry: '같은 지시로 다시 시도', narrow: '범위를 줄여 다시', clarify: '지시를 보완해 다시' };

// 실패 배너 안의 원클릭 진단: haiku 가 기록을 읽고 원인 한 줄 + 다음 행동. 범위 줄이기·지시 보완이면 고쳐 보낼 지시를 입력칸에 넣어 줌
export function FailureDiagnosis({ session, onRetry, onUseSuggestion }) {
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const diagnosis = session.failureDiagnosis;
  const diagnose = async () => {
    setBusy(true);
    setErrorMessage('');
    try {
      await api.diagnoseFailure(session.id);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setBusy(false);
    }
  };
  if (!diagnosis) {
    return (
      <>
        <Button size="sm" label={busy ? '진단 중…' : '원인 진단'} isDisabled={busy} onClick={diagnose}
          tooltip="가벼운 모델(haiku)이 실행 기록을 읽고 원인 한 줄과 다음 행동을 제안합니다 (도구 없이 한 번 호출)" />
        {errorMessage && <span className="error-inline" role="alert">{errorMessage}</span>}
      </>
    );
  }
  return (
    <div className="failure-diagnosis" role="status">
      <p><strong>진단:</strong> {diagnosis.cause}</p>
      <p><strong>제안:</strong> {DIAGNOSIS_ACTION_LABELS[diagnosis.action] ?? diagnosis.action}{diagnosis.suggestion ? ` — ${diagnosis.suggestion}` : ''}</p>
      <div className="banner-actions">
        {diagnosis.action === 'retry' && <Button size="sm" variant="primary" label="다시 시도" onClick={onRetry} />}
        {diagnosis.action !== 'retry' && diagnosis.suggestion && (
          <Button size="sm" variant="primary" label={diagnosis.action === 'narrow' ? '범위 줄인 지시 넣기' : '보완한 지시 넣기'}
            tooltip="제안한 지시를 아래 입력칸에 넣습니다. 고친 뒤 보내세요" onClick={() => onUseSuggestion(diagnosis.suggestion)} />
        )}
        <Button size="sm" label={busy ? '진단 중…' : '다시 진단'} isDisabled={busy} onClick={diagnose} />
      </div>
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
    </div>
  );
}

// 비용 상한에 걸린 작업: 상한을 올리고 이어서 실행할지 물음 (session.budgetHit, POST /api/sessions/:id/budget)
export function BudgetBanner({ session }) {
  const hit = session.budgetHit;
  const [value, setValue] = useState(() => Math.max(1, Math.ceil((hit.limitUsd ?? 0) * 2)));
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const apply = async (resume) => {
    setBusy(true);
    setErrorMessage('');
    try {
      await api.setBudget(session.id, Number(value), resume);
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Banner
      status="warning"
      role="alert"
      title={`비용 상한($${hit.limitUsd})에 도달했습니다.`}
      description={`지금까지 $${Number(hit.spentUsd ?? 0).toFixed(2)} 사용. ${hit.refused ? '이번 지시는 실행하지 않았습니다.' : '더 진행하려면 상한을 올리세요.'}`}
      collapsible={false}
    >
      <div className="banner-actions banner-actions-bottom">
        <NumberInput size="sm" width={140} label="새 상한 ($)" labelTooltip="0 이면 상한을 없앱니다" min={0} step={0.5} value={value} onChange={setValue} />
        <Button size="sm" variant="primary" label="상한 올리고 계속" isDisabled={busy} onClick={() => apply(true)} />
        <Button size="sm" label="상한만 바꾸기" isDisabled={busy} onClick={() => apply(false)} />
      </div>
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
    </Banner>
  );
}
