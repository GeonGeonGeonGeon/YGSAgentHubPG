import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_SHORTCUTS, NO_SHORTCUT, bindingIdOf, bindingProblem, comboOfEvent, displacedBy } from './customShortcuts.js';
import { useModalFocus } from './useModalFocus.js';

const MAX_RESULTS = 40;

// Alt+P 명령 팔레트: 동작을 검색해 실행 (작업 목록은 넣지 않음, 작업 찾기는 사이드바 제목 검색)
// actions: { id, label, hint?, shortcut?(바꿀 수 없는 고정 키), run }
// shortcuts: 지금 쓰는 단축키(effectiveShortcuts), customShortcuts: 사용자가 바꾼 값(settings.shortcuts)
export function CommandPalette({ actions, shortcuts, customShortcuts, onSaveShortcut, onClose }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [capture, setCapture] = useState(null);
  const [notice, setNotice] = useState('');
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  useModalFocus(true, dialogRef, inputRef);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text) => words.every((word) => text.toLowerCase().includes(word));
  const items = actions
    .filter((action) => matches(`${action.label} ${action.hint ?? ''}`))
    .map((action) => ({ key: `action:${action.id}`, ...action }))
    .slice(0, MAX_RESULTS);

  const activeItem = items[activeIndex] ?? null;
  useEffect(() => setActiveIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const choose = (item) => {
    if (!item) return;
    onClose();
    item.run();
  };
  // 항목 옆 단축키: 바꿀 수 있는 키(기본값 또는 바꾼 값)가 있으면 그것, 없으면 고정 키(item.shortcut)
  const shortcutOf = (item) => shortcuts[bindingIdOf(item.id)] ?? item.shortcut;
  const isChanged = (item) => bindingIdOf(item.id) in customShortcuts;
  const labelOfBinding = (bindingId) => actions.find((action) => bindingIdOf(action.id) === bindingId)?.label ?? bindingId;

  // 단축키 바꾸기 상태: 다음에 누르는 Alt 조합을 capture 동작의 단축키로 저장 (Backspace 키 없음, Delete 기본값으로, Esc 취소)
  // combo: 'Alt+X', NO_SHORTCUT, null(기본값으로)
  const saveShortcut = async (item, combo) => {
    const bindingId = bindingIdOf(item.id);
    const displaced = combo && combo !== NO_SHORTCUT ? displacedBy(combo, bindingId, customShortcuts) : null;
    try {
      await onSaveShortcut(bindingId, combo);
      setCapture(null);
      setNotice(combo === NO_SHORTCUT || (!combo && !DEFAULT_SHORTCUTS[bindingId])
        ? `‘${item.label}’ 단축키를 없앴습니다`
        : !combo
          ? `‘${item.label}’ 단축키를 기본값 ${DEFAULT_SHORTCUTS[bindingId]} 로 되돌렸습니다`
          : `‘${item.label}’ 단축키를 ${combo} 로 바꿨습니다${displaced ? ` (‘${labelOfBinding(displaced)}’ 은 이제 키 없음)` : ''}`);
    } catch (error) {
      setNotice(`저장하지 못했습니다: ${error.message}`);
    }
  };
  const handleCaptureKey = (event) => {
    event.preventDefault();
    if (['Alt', 'Shift', 'Control', 'Meta'].includes(event.key)) return;
    if (event.key === 'Escape') {
      setCapture(null);
      setNotice('');
      return;
    }
    const bindingId = bindingIdOf(capture.id);
    if (event.key === 'Backspace' || event.key === 'Delete') {
      // 기본 키가 있는 동작의 Backspace 는 키 없음으로 저장, 그 밖에는 바꾼 값을 지워 기본값(없으면 키 없음)으로
      const combo = event.key === 'Backspace' && DEFAULT_SHORTCUTS[bindingId] ? NO_SHORTCUT : null;
      const problem = combo && bindingProblem(combo, bindingId, customShortcuts);
      if (problem) setNotice(problem);
      else saveShortcut(capture, combo);
      return;
    }
    const combo = comboOfEvent(event.nativeEvent);
    if (!combo) {
      setNotice('Alt+글자·숫자 (Shift 가능) 조합만 지정할 수 있습니다');
      return;
    }
    const problem = bindingProblem(combo, bindingId, customShortcuts);
    if (problem) setNotice(problem);
    else saveShortcut(capture, combo);
  };
  const handleKeyDown = (event) => {
    if (event.nativeEvent.isComposing) {
      if (capture) event.preventDefault();
      return;
    }
    if (capture) {
      handleCaptureKey(event);
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      const item = items[activeIndex];
      if (!item) return;
      setCapture(item);
      setNotice('');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (items.length ? (index + 1) % items.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (items.length ? (index - 1 + items.length) % items.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(items[activeIndex]);
    }
  };

  return (
    <div className="dialog-backdrop palette-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="dialog palette"
        role="dialog"
        aria-modal="true"
        aria-label="명령 팔레트"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          onChange={(event) => { if (!capture) setQuery(event.target.value); }}
          placeholder="동작 검색 (↑↓ 이동, Enter 실행, Esc 닫기)"
          aria-label="동작 검색"
          aria-controls="palette-list"
          aria-activedescendant={items[activeIndex] ? `palette-${activeIndex}` : undefined}
        />
        <div className="palette-body">
        <ul id="palette-list" ref={listRef} className="palette-list" role="listbox">
          {items.length === 0 && <li className="palette-empty">일치하는 동작이 없습니다</li>}
          {items.map((item, index) => (
            <li
              key={item.key}
              id={`palette-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className="palette-item"
              onMouseMove={() => setActiveIndex(index)}
              onClick={() => choose(item)}
            >
              <span className="palette-kind">동작</span>
              <span className="palette-label">{item.label}</span>
              {shortcutOf(item) && (
                <kbd className={`palette-shortcut${isChanged(item) ? ' palette-shortcut-custom' : ''}`} title={isChanged(item) ? '내가 바꾼 단축키' : '기본 단축키'}>{shortcutOf(item)}</kbd>
              )}
            </li>
          ))}
        </ul>
        {/* 오른쪽 미리보기 칸: 고른 동작의 설명·단축키. 좁은 화면에서는 숨김 */}
        <aside className="palette-preview" aria-label="고른 항목 미리보기">
          {activeItem && (
            <>
              <p className="palette-preview-status">동작</p>
              <h4 className="palette-preview-title">{activeItem.label}</h4>
              {activeItem.hint && <p className="palette-preview-text">{activeItem.hint}</p>}
              <p className="palette-preview-label">단축키</p>
              <p className="palette-preview-text">{shortcutOf(activeItem) ? <kbd className="palette-shortcut">{shortcutOf(activeItem)}</kbd> : '없음'} · Ctrl+Enter 로 바꾸기</p>
            </>
          )}
        </aside>
        </div>
        <p className="palette-footer" role="status">
          {capture
            ? `‘${capture.label}’ 에 쓸 키를 누르세요 (Alt+글자·숫자, Shift 가능 · Backspace 키 없음 · Delete 기본값으로 · Esc 취소)${notice ? ` — ${notice}` : ''}`
            : notice || 'Ctrl+Enter: 선택한 동작의 단축키 바꾸기'}
        </p>
      </div>
    </div>
  );
}
