import React, { useEffect } from 'react';
import { Selector } from '@astryxdesign/core/Selector';
import { latestModelSelection } from '../../shared/latest-models.js';

const EFFORT_IDS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
// 모델 칸 값: 'AI/모델ID' (모델 ID 를 비우면 그 AI 의 기본 모델). AI id 에는 '/' 가 없어 첫 '/' 로 나눔
const joinPick = (providerId, modelId) => `${providerId}/${modelId}`;
const splitPick = (pick) => [pick.slice(0, pick.indexOf('/')), pick.slice(pick.indexOf('/') + 1)];
const splitModel = (value) => (EFFORT_IDS.has(value) ? ['', value] : [value.split(':')[0], value.split(':')[1] ?? '']);
const combine = (modelId, effort) => (modelId ? `${modelId}${effort ? `:${effort}` : ''}` : effort);

// 메인·검증 모델 선택 두 칸 (Astryx Selector, 이름은 숨김 label). 감싸는 쪽이 이름 글자를 옆에 둠
// 모델 칸은 Claude·Codex 모델을 한 목록에서 고르고(AI 구분 없이), effort 칸은 고른 AI 의 effort. value/onChange: { provider, model }
// lockedProvider: 그 AI 의 모델만 보임 (작업 중 메인 모델 — 대화를 이어 가야 해 AI 를 바꿀 수 없음)
export function RoleModelSelect({ providers, value, onChange, ariaLabel, lockedProvider = null }) {
  const choices = providers.filter((option) => option.models?.length && (!lockedProvider || option.id === lockedProvider));
  const provider = choices.find((option) => option.id === value?.provider) ?? choices[0];
  const current = value?.provider === provider?.id ? value.model ?? '' : '';
  const latestValue = provider ? latestModelSelection(provider.id, current) : current;
  useEffect(() => {
    if (provider && (latestValue !== current || value?.provider !== provider.id)) onChange({ provider: provider.id, model: latestValue });
    // 같은 저장값은 다시 렌더링되어도 반복 저장하지 않는다.
  }, [provider?.id, value?.provider, current, latestValue]);
  if (!provider) return null;
  const [modelId, effort] = splitModel(latestValue);
  const effortsOf = (option, model) => option.models.filter(({ id }) => (model ? id.startsWith(`${model}:`) : EFFORT_IDS.has(id)))
    .map(({ id }) => (model ? id.slice(model.length + 1) : id));
  const effortChoices = effortsOf(provider, modelId);
  const changeModel = (pick) => {
    const [nextProviderId, nextModel] = splitPick(pick);
    const nextProvider = choices.find((option) => option.id === nextProviderId) ?? provider;
    // 고른 effort 는 새 모델(다른 AI 포함)에 있으면 유지, 없으면 그 모델의 기본 effort
    onChange({ provider: nextProvider.id, model: combine(nextModel, effortsOf(nextProvider, nextModel).includes(effort) ? effort : '') });
  };
  const modelOptions = choices.flatMap((option) => {
    const models = option.models.filter(({ id }) => !id.includes(':') && !EFFORT_IDS.has(id));
    const prefix = choices.length > 1 ? `${option.label} · ` : '';
    return [
      { value: joinPick(option.id, ''), label: `${prefix}기본 모델` },
      ...(option.id === provider.id && modelId && !models.some(({ id }) => id === modelId) ? [{ value: joinPick(option.id, modelId), label: `${prefix}${modelId}` }] : []),
      ...models.map((model) => ({ value: joinPick(option.id, model.id), label: `${prefix}${model.label.replace(/ · 기본 effort$/, '')}` })),
    ];
  });
  const effortOptions = [
    { value: '', label: '기본 effort' },
    ...(effort && !effortChoices.includes(effort) ? [{ value: effort, label: effort }] : []),
    ...effortChoices.map((id) => ({ value: id, label: id })),
  ];
  return (
    <>
      <Selector size="sm" label={`${ariaLabel} 모델`} isLabelHidden title="AI·모델" options={modelOptions} value={joinPick(provider.id, modelId)} onChange={changeModel} />
      <Selector size="sm" label={`${ariaLabel} effort`} isLabelHidden title="effort" options={effortOptions} value={effort}
        onChange={(next) => onChange({ provider: provider.id, model: combine(modelId, next) })} />
    </>
  );
}
