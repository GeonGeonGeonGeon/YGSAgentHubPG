import React, { useEffect } from 'react';
import { latestModelSelection } from '../../shared/latest-models.js';

export const ADD_MODEL_VALUE = '__add_model__';

export function ModelSelect({ provider, value = '', onChange, defaultLabel = '기본값', ariaLabel = provider.label, onAddModel }) {
  const models = provider.models ?? [];
  const latestValue = latestModelSelection(provider.id, value);
  useEffect(() => {
    if (latestValue !== value) onChange(latestValue);
    // 같은 저장값은 다시 렌더링되어도 반복 저장하지 않는다.
  }, [value, latestValue]);
  const effortIds = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  const [modelId, effort = ''] = effortIds.has(latestValue) ? ['', latestValue] : latestValue.split(':');
  const modelChoices = models.filter(({ id }) => !id.includes(':') && !effortIds.has(id));
  const effortChoices = models.filter(({ id }) => modelId ? id.startsWith(`${modelId}:`) : effortIds.has(id))
    .map(({ id }) => ({ id: modelId ? id.slice(modelId.length + 1) : id }));
  const combine = (nextModel, nextEffort) => nextModel ? `${nextModel}${nextEffort ? `:${nextEffort}` : ''}` : nextEffort;
  const changeModel = (nextModel) => {
    const combined = combine(nextModel, effort);
    onChange(models.some(({ id }) => id === combined) ? combined : nextModel);
  };
  return (
    <>
      <select value={modelId} aria-label={`${ariaLabel} 모델`} title="모델·버전" onChange={(event) => event.target.value === ADD_MODEL_VALUE ? onAddModel?.() : changeModel(event.target.value)}>
        <option value="">{defaultLabel}</option>
        {modelId && !modelChoices.some(({ id }) => id === modelId) && <option value={modelId}>{modelId}</option>}
        {modelChoices.map((model) => <option key={model.id} value={model.id}>{model.label.replace(/ · 기본 effort$/, '')}</option>)}
        {onAddModel && <option value={ADD_MODEL_VALUE}>＋ 모델 ID 추가…</option>}
      </select>
      <select value={effort} aria-label={`${ariaLabel} effort`} title="effort" onChange={(event) => onChange(combine(modelId, event.target.value))}>
        <option value="">기본 effort</option>
        {effort && !effortChoices.some(({ id }) => id === effort) && <option value={effort}>{effort}</option>}
        {effortChoices.map(({ id }) => <option key={id} value={id}>{id}</option>)}
      </select>
    </>
  );
}
