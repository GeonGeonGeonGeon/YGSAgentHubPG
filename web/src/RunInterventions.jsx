import React, { useState } from 'react';
import * as api from './api.js';

// 실행 중·실패 뒤 개입 도구: 찌르기 · 헛돌기 경고(server/stall.js) · 실패 원클릭 진단(server/failure-diagnosis.js) · 비용 상한 계속

// 찌르기: 실행 중인 작업의 지금 턴에 미리 정한 방향 지시를 바로 끼워 넣음 (SessionView 의 injectNow, 안 되면 대기열)
export const POKES = [
  { id: 'narrow', label: '범위 줄여', text: '(찌르기) 범위를 줄이세요. 지금 요청의 핵심 하나만 끝내고, 나머지는 최종 보고의 ## 남은 문제 에 적으세요.' },
  { id: 'test-first', label: '테스트 먼저', text: '(찌르기) 더 고치기 전에 지금까지 바꾼 부분을 테스트·빌드로 먼저 확인하고, 그 결과를 보고 다음 수정을 정하세요.' },
  { id: 'report-stop', label: '보고하고 멈춰', text: '(찌르기) 여기서 작업을 멈추세요. 파일을 더 고치지 말고 지금까지 한 일·확인한 것·남은 일을 최종 보고 형식으로 정리해 답하세요.' },
  { id: 'other-way', label: '다른 방법', text: '(찌르기) 지금 방법은 진척이 없습니다. 같은 시도를 반복하지 말고 원인을 다시 짚은 뒤 다른 방법으로 접근하세요.' },
];

export function PokeBar({ onPoke, disabled }) {
  return (
    <div className="poke-bar" role="group" aria-label="찌르기">
      <span className="poke-label" title="지금 실행 중인 턴에 방향 지시를 바로 끼워 넣습니다. 지금 턴에 넣을 수 없으면 대기열에 넣습니다">찌르기</span>
      {POKES.map((poke) => (
        <button key={poke.id} type="button" className="poke-button" disabled={disabled} title={poke.text} onClick={() => onPoke(poke)}>{poke.label}</button>
      ))}
    </div>
  );
}

// 헛돌기 경고: 같은 도구 호출·같은 오류 반복이나 오래 진척 없음을 서버가 감지하면 session.stall 로 옴
export function StallBanner({ stall, onPoke, onStop, disabled }) {
  return (
    <div className="action-banner action-banner-stall" role="alert">
      <p><strong>헛돌고 있는 것 같습니다.</strong> {stall.text}</p>
      <PokeBar onPoke={onPoke} disabled={disabled} />
      <div className="action-banner-buttons">
        <button className="danger-button" onClick={onStop}>중단</button>
      </div>
    </div>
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
        <button type="button" onClick={diagnose} disabled={busy} title="가벼운 모델(haiku)이 실행 기록을 읽고 원인 한 줄과 다음 행동을 제안합니다 (도구 없이 한 번 호출)">
          {busy ? '진단 중…' : '원인 진단'}
        </button>
        {errorMessage && <span className="error-inline" role="alert">{errorMessage}</span>}
      </>
    );
  }
  return (
    <div className="failure-diagnosis" role="status">
      <p><strong>진단:</strong> {diagnosis.cause}</p>
      <p><strong>제안:</strong> {DIAGNOSIS_ACTION_LABELS[diagnosis.action] ?? diagnosis.action}{diagnosis.suggestion ? ` — ${diagnosis.suggestion}` : ''}</p>
      <div className="action-banner-buttons">
        {diagnosis.action === 'retry' && <button className="primary-button" onClick={onRetry}>다시 시도</button>}
        {diagnosis.action !== 'retry' && diagnosis.suggestion && (
          <button className="primary-button" onClick={() => onUseSuggestion(diagnosis.suggestion)} title="제안한 지시를 아래 입력칸에 넣습니다. 고친 뒤 보내세요">
            {diagnosis.action === 'narrow' ? '범위 줄인 지시 넣기' : '보완한 지시 넣기'}
          </button>
        )}
        <button type="button" onClick={diagnose} disabled={busy}>{busy ? '진단 중…' : '다시 진단'}</button>
      </div>
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
    </div>
  );
}

// 비용 상한에 걸린 작업: 상한을 올리고 이어서 실행할지 물음 (session.budgetHit, POST /api/sessions/:id/budget)
export function BudgetBanner({ session }) {
  const hit = session.budgetHit;
  const [value, setValue] = useState(() => String(Math.max(1, Math.ceil((hit.limitUsd ?? 0) * 2))));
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
    <div className="action-banner action-banner-budget" role="alert">
      <p>
        <strong>비용 상한(${hit.limitUsd})에 도달했습니다.</strong>
        {' '}지금까지 ${Number(hit.spentUsd ?? 0).toFixed(2)} 사용. {hit.refused ? '이번 지시는 실행하지 않았습니다.' : '더 진행하려면 상한을 올리세요.'}
      </p>
      <div className="action-banner-buttons">
        <label className="budget-input" title="0 이면 상한을 없앱니다">새 상한 $
          <input type="number" min="0" step="0.5" value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
        <button className="primary-button" disabled={busy} onClick={() => apply(true)}>상한 올리고 계속</button>
        <button disabled={busy} onClick={() => apply(false)}>상한만 바꾸기</button>
      </div>
      {errorMessage && <p className="error-inline" role="alert">{errorMessage}</p>}
    </div>
  );
}
