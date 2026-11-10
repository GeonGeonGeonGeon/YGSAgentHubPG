// 하위 작업 수정 범위(options.paths): 작업 폴더 기준 상대 경로(하위 폴더·파일). 서버 스케줄러와 화면이 함께 씀
// 범위가 없으면 작업 공간 전체를 잡은 것으로 봄 (예전처럼 하나씩)
export const SCOPE_PATHS_MAX = 20;
const SCOPE_PATH_MAX_CHARS = 200;

// 비교용 정규화: 구분자 '/', 앞 './'·'/' 와 끝 '/' 제거, 소문자 (Windows 는 대소문자 구분 없음). 틀리면 { error }
export function normalizeScopePath(raw) {
  if (typeof raw !== 'string') return { error: '경로는 문자열' };
  const text = raw.trim().replace(/\\/g, '/');
  if (!text) return { error: '빈 경로' };
  if (text.length > SCOPE_PATH_MAX_CHARS) return { error: `경로가 ${SCOPE_PATH_MAX_CHARS}자를 넘음: ${text.slice(0, 40)}…` };
  if (/^[a-zA-Z]:/.test(text) || text.startsWith('//')) return { error: `작업 폴더 기준 상대 경로만 가능: ${text}` };
  if (/[*?<>|"]/.test(text)) return { error: `와일드카드·특수문자는 쓸 수 없음: ${text}` };
  const segments = text.split('/').filter((segment) => segment && segment !== '.');
  if (segments.includes('..')) return { error: `.. 는 쓸 수 없음: ${text}` };
  if (!segments.length) return { error: `작업 폴더 전체는 범위로 쓸 수 없음 (범위를 비우면 전체): ${text}` };
  return { path: segments.join('/') };
}

// 목록 검사·정규화·중복 제거. 비었으면 { paths: [] } (전체). 틀리면 { error }
export function normalizeScopePaths(list) {
  if (list === undefined || list === null) return { paths: [] };
  if (!Array.isArray(list)) return { error: 'paths 는 문자열 배열' };
  if (list.length > SCOPE_PATHS_MAX) return { error: `paths 는 ${SCOPE_PATHS_MAX}개 이하` };
  const paths = [];
  for (const raw of list) {
    const normalized = normalizeScopePath(raw);
    if (normalized.error) return normalized;
    if (!paths.includes(normalized.path)) paths.push(normalized.path);
  }
  return { paths };
}

const containsPath = (outer, inner) => inner === outer || inner.startsWith(`${outer}/`);
const lower = (paths) => paths.map((item) => item.toLowerCase());

// 두 범위가 겹치는지. 어느 한쪽이라도 범위가 없으면(전체) 겹침
export function scopesOverlap(first = [], second = []) {
  if (!first.length || !second.length) return true;
  const a = lower(first);
  const b = lower(second);
  return a.some((left) => b.some((right) => containsPath(left, right) || containsPath(right, left)));
}

// 작업 폴더 기준 상대 경로(정규화된 것)가 범위 안인지
export function inScope(paths, relativePath) {
  if (!paths.length) return true;
  const target = relativePath.toLowerCase();
  return lower(paths).some((scope) => containsPath(scope, target));
}
