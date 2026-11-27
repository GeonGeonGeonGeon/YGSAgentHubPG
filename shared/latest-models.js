// Codex 계열별 최신 모델 (2026-11-19 ~/.codex/models_cache.json 기준). 새 버전이 나오면 여기만 바꾸면 목록·저장값 이전이 함께 바뀜
export const CODEX_LATEST_BY_FAMILY = { sol: 'gpt-6.2-sol', astra: 'gpt-6.2-astra', terra: 'gpt-6.1-terra', luna: 'gpt-6-luna' };
// 저장된 이전 버전 선택도 계열별 최신 모델로 옮기되 effort 는 유지한다.
export function latestModelSelection(provider, value = '') {
  const [modelId, ...suffix] = value.split(':');
  let latestId = modelId;
  if (provider === 'claude') {
    latestId = /^claude-(opus|sonnet|haiku)-\d/.exec(modelId)?.[1] ?? modelId;
  } else if (provider === 'codex') {
    latestId = CODEX_LATEST_BY_FAMILY[/^gpt-\d+(?:\.\d+)?-(sol|astra|terra|luna)$/.exec(modelId)?.[1]] ?? modelId;
  }
  return [latestId, ...suffix].join(':');
}
