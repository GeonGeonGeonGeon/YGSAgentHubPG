// 저장된 이전 버전 선택도 계열별 최신 모델로 옮기되 effort 는 유지한다.
export function latestModelSelection(provider, value = '') {
  const [modelId, ...suffix] = value.split(':');
  let latestId = modelId;
  if (provider === 'claude') {
    latestId = /^claude-(opus|sonnet|haiku)-\d/.exec(modelId)?.[1] ?? modelId;
  } else if (provider === 'codex' && ['gpt-6-sol', 'gpt-5.6-sol'].includes(modelId)) {
    latestId = 'gpt-6.1-sol';
  }
  return [latestId, ...suffix].join(':');
}
