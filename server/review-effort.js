// 변경 위험도별 검증 effort: Codex 검증 강도를 고르지 않은 작업(session.options.reviewEffortAuto)은 검증 때마다 이번 턴 변경의 위험도로 강도를 정함
// high: 큰 변경(파일 8개·변경 줄 300 이상) · 수정 금지 경로 · 허브 자동 확인 실패 · 파일 삭제 · 되돌리기 어려운 셸 명령 실행 · 위험 경로(설정·빌드·패킷·권한·DB) · 동기화·정밀 수정 목적
// low: 파일을 고치지 않음 · 문서만 고침 · 작은 변경(파일 2개·변경 줄 40 이하, 줄 수를 아는 경우)에 허브 자동 확인이 모두 통과
// 그 밖은 medium. 반영 확인(2회차)은 지난 지적 위치만 보므로 high 가 아니면 low
// 한계: 줄 수는 파일 도구 기록 기준이라 셸·에디터로 바꾼 파일(shell_change)은 줄 수를 몰라 작은 변경으로 보지 않음

export const LARGE_FILES = 8;
export const LARGE_LINES = 300;
export const SMALL_FILES = 2;
export const SMALL_LINES = 40;

const DOC_FILE = /(\.(md|txt|rst)$|(^|\/)docs?\/)/i;
const RISKY_PATH = /((^|\/)package(-lock)?\.json$|\.(csproj|sln|asmdef|sql)$|(^|\/)(ProjectSettings|\.github|migrations?)\/|(packet|protocol|network|auth|permission|security|crypto)[^/]*$)/i;

const toSlash = (value) => String(value ?? '').replace(/\\/g, '/');

// files: 이번 턴 변경 [{ path, status, added, removed, flags }] (changes.js listEdits·addReviewPoints)
// autoChecks: session.autoChecks [{ name, ok, skipped }], dangerCommands: 이번 턴 되돌리기 어려운 셸 명령 수
// 반환 { effort: 'low'|'medium'|'high', reason }
export function reviewEffortFor({ files = [], autoChecks = [], dangerCommands = 0, purpose = '', confirming = false }) {
  const lines = files.some((file) => file.added === null) ? null : files.reduce((sum, file) => sum + (file.added ?? 0) + (file.removed ?? 0), 0);
  const ran = autoChecks.filter((check) => !check.skipped);
  const failed = ran.filter((check) => !check.ok);
  const risky = files.filter((file) => RISKY_PATH.test(toSlash(file.path)));
  const high = [
    files.length >= LARGE_FILES && `파일 ${files.length}개`,
    lines !== null && lines >= LARGE_LINES && `변경 ${lines}줄`,
    files.some((file) => file.flags?.includes('protected')) && '수정 금지 경로',
    files.length > 0 && failed.length > 0 && `자동 확인 실패(${failed.map((check) => check.name).join(', ')})`,
    files.some((file) => file.status === 'D') && '파일 삭제',
    dangerCommands > 0 && `되돌리기 어려운 명령 ${dangerCommands}건`,
    risky.length > 0 && `위험 경로(${risky.slice(0, 2).map((file) => toSlash(file.path).split('/').pop()).join(', ')})`,
    files.length > 0 && purpose === 'sync' && '동기화·정밀 수정',
  ].filter(Boolean);
  if (high.length) return { effort: 'high', reason: high.join(' · ') };
  if (confirming) return { effort: 'low', reason: '반영 확인' };
  if (!files.length) return { effort: 'low', reason: '파일 변경 없음' };
  if (files.every((file) => DOC_FILE.test(toSlash(file.path)))) return { effort: 'low', reason: '문서만 변경' };
  if (files.length <= SMALL_FILES && lines !== null && lines <= SMALL_LINES && ran.length > 0 && !failed.length) {
    return { effort: 'low', reason: `작은 변경(${files.length}개 파일·${lines}줄) · 자동 확인 통과` };
  }
  return { effort: 'medium', reason: `보통 변경(${files.length}개 파일${lines !== null ? `·${lines}줄` : ''})` };
}
