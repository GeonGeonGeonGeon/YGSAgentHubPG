import { useEffect } from 'react';

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

// 대화상자 키보드 접근성: 열리면 안으로 포커스, Tab·Shift+Tab 은 대화상자 안에서만 순환, 닫히면 연 버튼으로 포커스 복귀
// active: 열려 있는지. containerRef: 대화상자 요소. initialFocusRef: 처음 포커스할 요소 (없으면 첫 조작 요소, 그것도 없으면 대화상자)
// Esc·방향키 등 다른 키 처리는 각 대화상자가 그대로 담당
export function useModalFocus(active, containerRef, initialFocusRef = null) {
  useEffect(() => {
    if (!active) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;
    const previouslyFocused = document.activeElement;
    // 비활성·숨겨진 요소는 Tab 순환에서 제외
    const focusables = () => [...container.querySelectorAll(FOCUSABLE)]
      .filter((element) => !element.disabled && !element.closest('[hidden]') && element.getClientRects().length > 0);

    (initialFocusRef?.current ?? focusables()[0] ?? container).focus();

    const handleKeyDown = (event) => {
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = items[0];
      const last = items.at(-1);
      const outside = !container.contains(document.activeElement) || document.activeElement === container;
      if (event.shiftKey && (document.activeElement === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    container.addEventListener('keydown', handleKeyDown);
    return () => {
      container.removeEventListener('keydown', handleKeyDown);
      // 대화상자를 연 요소가 아직 화면에 있으면 그리로 포커스 복귀
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [active]);
}
