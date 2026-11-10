// 팔레트 동작의 단축키: 기본값(DEFAULT_SHORTCUTS) 위에 사용자가 팔레트에서 바꾼 값(서버 설정 settings.shortcuts)을 덮어씀
// settings.shortcuts 는 { 동작 id: 'Alt+Shift+X' 또는 'none'(키 없음) }. 항목이 없으면 기본값을 씀
// 지정할 수 있는 키는 Alt+글자·숫자, Alt+Shift+글자·숫자 (Ctrl 조합은 브라우저 단축키와 겹쳐 제외)

// 바꿀 수 있는 기본 단축키. 키는 bindingIdOf 의 저장 id
export const DEFAULT_SHORTCUTS = {
  palette: 'Alt+P',
  new: 'Alt+N',
  hub: 'Alt+H',
  unseen: 'Alt+U',
  'unseen-hub': 'Alt+Shift+U',
  'active-next': 'Alt+J',
  'active-prev': 'Alt+Shift+J',
  sidebar: 'Alt+B',
  'focus-input': 'Alt+I',
  complete: 'Alt+E',
  'complete-next': 'Alt+Shift+E',
  diff: 'Alt+V',
  'hub-conversation-picker': 'Alt+C',
  'hub-restart': 'Alt+Shift+R',
};
export const NO_SHORTCUT = 'none';

// 바꿀 수 없는 고정 키 (작업 패널 탭 전환, WorkPanel.jsx)
const RESERVED = new Set(['Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5']);

// 팔레트 항목 id 를 단축키 저장 id 로: 현재 작업 동작(current:)과 입력창 이동의 이름을 맞춤. 프로젝트 전환은 경로까지 포함
export function bindingIdOf(paletteId) {
  if (paletteId.startsWith('current:')) return paletteId.slice('current:'.length);
  if (paletteId === 'focus-prompt') return 'focus-input';
  return paletteId;
}

// 실제로 쓰는 단축키 { 동작 id: 'Alt+X' }. 사용자가 다른 동작에 준 키와 같은 기본값은 빠짐 (그 키를 넘겨준 것)
export function effectiveShortcuts(custom = {}) {
  const claimed = new Set(Object.values(custom).filter((combo) => combo !== NO_SHORTCUT));
  const result = {};
  for (const [id, combo] of Object.entries(DEFAULT_SHORTCUTS)) {
    if (!(id in custom) && !claimed.has(combo)) result[id] = combo;
  }
  for (const [id, combo] of Object.entries(custom)) {
    if (combo !== NO_SHORTCUT) result[id] = combo;
  }
  return result;
}

// 키 이벤트를 'Alt+Shift+X' 형태로. 지정할 수 없는 조합이면 null (한글 입력 상태에서도 되도록 키 위치(code)로 판별)
export function comboOfEvent(event) {
  if (!event.altKey || event.ctrlKey || event.metaKey) return null;
  const match = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code);
  if (!match) return null;
  return `Alt+${event.shiftKey ? 'Shift+' : ''}${match[1] ?? match[2]}`;
}

// 이 동작에 combo(NO_SHORTCUT 이면 키 없애기)를 지정할 수 있는지. 안 되면 이유 문장, 되면 null
// 다른 동작의 기본 키는 넘겨받을 수 있고(그 동작은 키가 없어짐), 사용자가 직접 준 키는 먼저 그 동작에서 바꿔야 함
// 팔레트 열기 키는 없애거나 빼앗을 수 없음 (팔레트를 못 열면 다시 바꿀 수 없으므로)
export function bindingProblem(combo, bindingId, custom) {
  if (combo === NO_SHORTCUT) return bindingId === 'palette' ? '명령 팔레트 열기는 키를 없앨 수 없습니다' : null;
  if (RESERVED.has(combo)) return `${combo} 는 작업 패널 탭 전환에 고정돼 있습니다`;
  const effective = effectiveShortcuts(custom);
  const owner = Object.keys(effective).find((id) => effective[id] === combo && id !== bindingId);
  if (owner === 'palette') return `${combo} 는 명령 팔레트 열기 키입니다. 팔레트 키를 먼저 바꾸세요`;
  if (owner && owner in custom) return `${combo} 는 다른 동작에 이미 지정돼 있습니다`;
  return null;
}

// 지정하면 기본 키를 잃는 동작 id (없으면 null). 팔레트 안내 문구용
export function displacedBy(combo, bindingId, custom) {
  const effective = effectiveShortcuts(custom);
  return Object.keys(effective).find((id) => effective[id] === combo && id !== bindingId) ?? null;
}

// 키 이벤트에 걸린 동작의 저장 id (없으면 null). effective 는 effectiveShortcuts 결과
export function bindingIdForEvent(event, effective) {
  const combo = comboOfEvent(event);
  if (!combo) return null;
  return Object.keys(effective).find((id) => effective[id] === combo) ?? null;
}
