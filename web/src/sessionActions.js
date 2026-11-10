import { useEffect, useRef, useSyncExternalStore } from 'react';

// 지금 화면(작업 화면·결과 카드·로그)이 실행할 수 있는 동작을 명령 팔레트와 단축키가 함께 쓰는 저장소
// 각 화면이 usePublishedActions 로 동작을 올리고, 화면이 사라지면 자동으로 내려감
const providers = new Map();
const listeners = new Set();
let snapshot = [];

const emit = () => {
  snapshot = [...providers.values()].flat();
  listeners.forEach((listener) => listener());
};
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// items: { id, label, hint?, shortcut?, run } 또는 false(없는 동작). 동작 목록(id·label)이 바뀔 때만 다시 올리고,
// run 은 항상 최신 렌더의 함수를 부름
export function usePublishedActions(key, items, enabled = true) {
  const list = enabled ? items.filter(Boolean) : [];
  const runsRef = useRef({});
  runsRef.current = Object.fromEntries(list.map((item) => [item.id, item.run]));
  const signature = list.map((item) => `${item.id}\u0001${item.label}\u0001${item.hint ?? ''}\u0001${item.shortcut ?? ''}`).join('\u0002');
  useEffect(() => {
    if (!list.length) return undefined;
    providers.set(key, list.map(({ id, label, hint, shortcut }) => ({ id, label, hint, shortcut, run: () => runsRef.current[id]?.() })));
    emit();
    return () => {
      providers.delete(key);
      emit();
    };
  }, [signature]);
}

export const usePublishedActionList = () => useSyncExternalStore(subscribe, () => snapshot);

// 단축키용: 지금 그 동작이 있으면 실행하고 true, 없으면 false
export function runPublishedAction(id) {
  const action = snapshot.find((candidate) => candidate.id === id);
  if (!action) return false;
  action.run();
  return true;
}

// 대화상자·팔레트가 닫히며 포커스를 되돌리는 동작이 끝난 뒤에 입력창으로 옮기기 위해 잠시 미룸
export const focusLater = (focus) => setTimeout(focus, 50);

// 다른 작업으로 옮긴 뒤 새 화면이 입력창에 포커스하도록 하는 한 번짜리 요청 (오래되면 무시)
let inputFocusRequestedAt = 0;
export const requestInputFocus = () => { inputFocusRequestedAt = performance.now(); };
export function consumeInputFocusRequest() {
  const requested = performance.now() - inputFocusRequestedAt < 10000;
  inputFocusRequestedAt = 0;
  return requested;
}

// 입력 중인 요소인지 (글자 키 단축키가 입력을 가로채지 않도록)
export function isTypingTarget(target) {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}
