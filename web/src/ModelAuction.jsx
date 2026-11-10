import React, { useEffect, useState } from 'react';
import * as api from './api.js';

// 모델 견적 경매: 이 프로젝트·분야·목적의 지난 작업으로 Claude 모델별 예상 비용·성공률을 보여 주고 추천 모델을 고르게 함 (server/estimates.js)
// 자동 배정을 켜면 Claude 작업 모델을 비워 둔 작업은 서버가 만들 때 추천 모델로 배정 (options.modelAuction)
const FETCH_DELAY_MS = 400;
const percent = (value) => `${Math.round(value * 100)}%`;

export function ModelAuction({ project, category, purpose, models, setModel, auto, setAuto }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({});

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      setState((previous) => ({ ...previous, loading: true }));
      api.fetchEstimates({ project, category, purpose })
        .then((estimate) => active && setState({ estimate }))
        .catch((error) => active && setState({ error: error.message }));
    }, FETCH_DELAY_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [open, project, category, purpose]);

  const { estimate } = state;
  const workerModel = models.claude ?? '';
  return (
    <div className="model-auction">
      <div className="model-auction-row">
        <button type="button" className="group-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? '▾' : '▸'} 모델 견적
        </button>
        <label className="model-auction-auto" title="Claude 작업 모델을 비워 두면, 작업을 만들 때 지난 기록으로 추천한 모델을 배정합니다 (표본이 부족하면 목적별 기본 effort)">
          <input type="checkbox" checked={Boolean(auto)} onChange={(event) => setAuto(event.target.checked)} /> 견적으로 자동 배정
        </label>
        {auto && workerModel && <span className="form-hint">Claude 작업 모델을 직접 골라 자동 배정은 쓰지 않습니다</span>}
      </div>
      {open && (
        <div className="model-auction-body">
          {state.loading && !estimate && <p className="loading-text" role="status">견적 내는 중…</p>}
          {state.error && <p className="error-inline" role="alert">{state.error}</p>}
          {estimate && (
            <>
              <p className="form-hint">
                기준: {estimate.scope.label} 작업 {estimate.samples}건 (완료 1 · 지적 남음 0.5 · 실패 0, 성공률은 표본 보정값)
              </p>
              {estimate.models.length === 0
                ? <p className="form-hint">아직 견적을 낼 끝난 작업이 없습니다.</p>
                : (
                  <table className="stats-table model-auction-table">
                    <thead><tr><th>Claude 모델</th><th>작업 수</th><th>성공률</th><th>평균 비용</th><th>평균 턴</th><th /></tr></thead>
                    <tbody>
                      {estimate.models.map((model) => {
                        const recommended = estimate.recommended?.value === model.value;
                        return (
                          <tr key={model.value || 'default'} className={recommended ? 'recommended' : ''}>
                            <td>{model.label}{recommended && <strong> · 추천</strong>}</td>
                            <td>{model.samples}</td>
                            <td title={`실제 ${percent(model.rawRate)}`}>{percent(model.successRate)}</td>
                            <td>${model.avgCostUsd.toFixed(2)}</td>
                            <td>{model.avgTurns}</td>
                            <td>
                              {model.value && workerModel !== model.value
                                ? <button type="button" className="link-button" onClick={() => setModel('claude', model.value)}>이 모델로</button>
                                : model.value ? <span className="form-hint">선택됨</span> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              {estimate.recommended
                ? <p className="form-hint">추천: <strong>{estimate.recommended.label}</strong> — {estimate.recommended.reason} (성공률이 가장 높은 쪽과 5%p 이내면 더 싼 모델)</p>
                : estimate.models.length > 0 && <p className="form-hint">모델마다 끝난 작업이 2건 이상 있어야 추천합니다.</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
