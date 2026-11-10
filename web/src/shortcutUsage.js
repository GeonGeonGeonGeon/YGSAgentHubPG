// 단축키·팔레트 동작 사용 횟수 (이 브라우저의 localStorage 에 저장, 통계 화면의 `단축키 사용` 표에서 확인)
// 자주 쓰는 동작은 단축키로 지정하고 안 쓰는 단축키는 정리하기 위한 기록. 서버로 보내지 않음
const STORAGE_KEY = 'shortcutUsage';

// 집계 대상 동작. id 는 키 입력과 팔레트 실행이 같은 동작이면 같게 둬서 한 줄로 합쳐 보이게 함
// shortcut 은 바꿀 수 없는 고정 키. 팔레트에서 바꿀 수 있는 키는 통계 표가 effectiveShortcuts 로 보여 줌(id 는 customShortcuts.js bindingIdOf 와 같음)
// 고정 키도 바꿀 수 있는 키도 없는 항목은 팔레트로만 실행할 수 있는 동작
export const USAGE_ITEMS = [
  { id: 'palette', label: '명령 팔레트 열기' },
  { id: 'new', label: '새 작업' },
  { id: 'hub', label: '허브 관리 대화' },
  { id: 'unseen', label: '다음 검토 필요 작업 열기' },
  { id: 'unseen-hub', label: '새 답변이 있는 허브 관리 대화 열기' },
  { id: 'active-next', label: '다음 진행 중 작업 열기' },
  { id: 'active-prev', label: '이전 진행 중 작업 열기' },
  { id: 'move', label: '목록의 이전·다음 작업', shortcut: 'Alt+↑ / Alt+↓' },
  { id: 'sidebar', label: '작업 목록 접기·펼치기' },
  { id: 'focus-input', label: '입력창으로 이동' },
  { id: 'filter', label: '목록 제목 검색', shortcut: '/' },
  { id: 'tab', label: '작업 패널 탭 전환', shortcut: 'Alt+1 ~ 5' },
  { id: 'help', label: '단축키 도움말', shortcut: '?' },
  { id: 'log-scroll', label: '로그 스크롤·맨 위/아래', shortcut: 'j / k / g / G' },
  { id: 'complete', label: '완료 처리' },
  { id: 'complete-next', label: '완료 처리하고 다음 검토 필요 작업 열기' },
  { id: 'diff', label: '변경 파일 보기' },
  { id: 'reopen', label: '완료 처리 취소' },
  { id: 'retry', label: '다시 시도' },
  { id: 'stop', label: '작업 중단' },
  { id: 'cancel-pending', label: '대기 중인 작업 취소' },
  { id: 'send-queued', label: '대기 지시 지금 보내기' },
  { id: 'edit-queued', label: '대기 지시 수정' },
  { id: 'cancel-queued', label: '대기 지시 취소' },
  { id: 'copy-result', label: '결과 복사' },
  { id: 'toggle-summary', label: '결과 요약 접기·펼치기' },
  { id: 'toggle-full-result', label: '결과 전문 보기·접기' },
  { id: 'toggle-history', label: '작업 기록 보기·접기' },
  { id: 'toggle-tools', label: '도구 실행 기록 펼치기·접기' },
  { id: 'log-bottom', label: '로그 맨 아래로' },
  { id: 'project-settings', label: '프로젝트 설정 열기' },
  { id: 'project-switch', label: '프로젝트 전환' },
  { id: 'home', label: '홈 열기' },
  { id: 'stats', label: '통계 열기' },
  { id: 'settings', label: '설정 열기' },
  { id: 'panel', label: '작업 패널 접기·펼치기' },
];

// 팔레트 항목 id 를 집계 id 로: 현재 작업 동작(current:), 프로젝트 전환, 입력창 이동의 이름을 맞춤
export function usageIdOfPaletteAction(paletteId) {
  if (paletteId.startsWith('current:')) return paletteId.slice('current:'.length);
  if (paletteId.startsWith('project:')) return 'project-switch';
  if (paletteId === 'focus-prompt') return 'focus-input';
  return paletteId;
}

function readAll() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (stored && typeof stored === 'object' && stored.items) return stored;
  } catch {
    // 손상된 기록은 새로 시작
  }
  return { since: new Date().toISOString(), items: {} };
}

// via: 'key'(단축키 입력) 또는 'palette'(팔레트에서 실행). 저장 실패(용량·차단)는 화면 동작에 영향 없게 무시
export function recordUsage(id, via) {
  try {
    const all = readAll();
    const item = all.items[id] ?? { key: 0, palette: 0, last: null };
    item[via] = (item[via] ?? 0) + 1;
    item.last = new Date().toISOString();
    all.items[id] = item;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // 기록만 건너뜀
  }
}

export const readUsage = readAll;

// 팔레트 동작을 팔레트로 많이 실행한 순으로 정렬 (같은 횟수는 원래 순서 유지, 단축키로만 쓴 횟수는 제외). 지금 작업 화면의 동작(current:)은 계속 맨 앞 묶음
// 검색어가 없을 때 자주 쓰는 동작이 위에 오고, 검색어가 있어도 일치한 동작 사이의 순서에 반영됨
export function rankByUsage(actions) {
  const { items } = readAll();
  // 프로젝트 전환은 표에는 한 줄로 합치지만 순서는 프로젝트마다 따로 셈 (App 이 `project:<경로>` 로도 기록)
  const total = (action) => items[action.id.startsWith('project:') ? action.id : usageIdOfPaletteAction(action.id)]?.palette ?? 0;
  const byUsage = (list) => list
    .map((action, index) => ({ action, index, count: total(action) }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map(({ action }) => action);
  const isCurrent = (action) => action.id.startsWith('current:');
  return [...byUsage(actions.filter(isCurrent)), ...byUsage(actions.filter((action) => !isCurrent(action)))];
}

export function resetUsage() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 기록만 건너뜀
  }
}
