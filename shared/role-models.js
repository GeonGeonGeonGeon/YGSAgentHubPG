// 작업의 메인 모델(작업 AI)·검증 모델(검증 AI). 역할마다 AI(provider)와 모델 값('모델ID:effort' 또는 effort 만)을 고름
// 저장 형식 { main: { provider, model }, review: { provider, model } } (2026-11-13). 예전 형식 { claude, codex } 은
// Claude(또는 그 작업의 AI)가 작업하고 Codex 가 검증하던 값이라 그대로 역할로 옮겨 읽음
import { CODEX_LATEST_BY_FAMILY } from './latest-models.js';

export const ROLES = ['main', 'review'];
export const DEFAULT_ROLE_PROVIDERS = { main: 'claude', review: 'codex' };
// 새 작업 폼이 처음 고르는 모델 (메인 Opus·high, 검증 Codex 루나·high, 2026-11-24 요청. 이전엔 솔·high)
export const DEFAULT_ROLE_MODELS = { main: { provider: 'claude', model: 'opus:high' }, review: { provider: 'codex', model: `${CODEX_LATEST_BY_FAMILY.luna}:high` } };

const isRole = (value) => value && typeof value === 'object' && typeof value.provider === 'string';

// legacyMain: 예전 형식에서 작업 AI 였던 provider (예전 Codex 단독 작업은 'codex')
export function normalizeRoleModels(models, legacyMain = DEFAULT_ROLE_PROVIDERS.main) {
  const source = models && typeof models === 'object' ? models : {};
  if (ROLES.some((role) => isRole(source[role]))) {
    return Object.fromEntries(ROLES.map((role) => [role, {
      provider: isRole(source[role]) ? source[role].provider : DEFAULT_ROLE_PROVIDERS[role],
      model: typeof source[role]?.model === 'string' ? source[role].model : '',
    }]));
  }
  return {
    main: { provider: legacyMain, model: typeof source[legacyMain] === 'string' ? source[legacyMain] : '' },
    review: { provider: DEFAULT_ROLE_PROVIDERS.review, model: typeof source.codex === 'string' ? source.codex : '' },
  };
}
