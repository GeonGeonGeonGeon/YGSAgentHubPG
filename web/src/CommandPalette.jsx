import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter, LayoutHeader } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { DEFAULT_SHORTCUTS, NO_SHORTCUT, bindingIdOf, bindingProblem, comboOfEvent, displacedBy } from './customShortcuts.js';

const MAX_RESULTS = 40;

// Alt+P 명령 팔레트: 동작을 검색해 실행 (작업 목록은 넣지 않음, 작업 찾기는 사이드바 제목 검색)
// actions: { id, label, hint?, shortcut?(바꿀 수 없는 고정 키), run }
// shortcuts: 지금 쓰는 단축키(effectiveShortcuts), customShortcuts: 사용자가 바꾼 값(settings.shortcuts)
// Astryx Dialog: 포커스 가둠·바깥 누름 닫기·연 요소로 포커스 복귀는 Dialog 가 맡음. 부모(App)가 열 때만 그림 (ConfirmDialog.jsx 참고)
export function CommandPalette({ actions, shortcuts, customShortcuts, onSaveShortcut, onClose }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [capture, setCapture] = useState(null);
  const [notice, setNotice] = useState('');
  const inputRef = useRef(null);
  const listRef = useRef(null);
  // 처음 포커스는 검색칸: Dialog 가 showModal 한 뒤(자식 effect 가 먼저 돎) 옮김.
  // TextInput 의 hasAutoFocus 는 showModal 전에 포커스를 옮겨 Dialog 가 '연 요소' 를 검색칸으로 잘못 기억하므로 쓰지 않음
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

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

  // Esc 는 handleKeyDown 이 먼저 처리(단축키 지정 중이면 취소)하고 preventDefault 해 Dialog 의 Esc 닫기가 물러남. onOpenChange(false) 는 바깥 누름에서 옴
  // 화면 위쪽 고정(12vh): 검색 결과 수에 따라 높이가 바뀌어도 검색칸이 움직이지 않게. Astryx 여백(margin: auto)은 legacy 층 CSS 로 못 덮어 style 로 지정
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => { if (!open) onClose(); }}
      width="min(900px, calc(var(--vw) - 32px))"
      aria-label="명령 팔레트"
      style={{ marginTop: '12vh' }}
      onKeyDown={handleKeyDown}
    >
      <Layout
        header={(
          <LayoutHeader hasDivider>
            <TextInput
              ref={inputRef}
              label="동작 검색"
              isLabelHidden
              value={query}
              onChange={(value) => { if (!capture) setQuery(value); }}
              placeholder="동작 검색 (↑↓ 이동, Enter 실행, Esc 닫기)"
              aria-controls="palette-list"
              aria-activedescendant={items[activeIndex] ? `palette-${activeIndex}` : undefined}
            />
          </LayoutHeader>
        )}
        content={(
          <LayoutContent padding={0}>
            {/* 목록은 aria-activedescendant 로 ↑↓ 하는 직접 만든 listbox 라 그대로 둠 */}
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
          </LayoutContent>
        )}
        footer={(
          <LayoutFooter hasDivider padding={0}>
            <p className="palette-footer" role="status">
              {capture
                ? `‘${capture.label}’ 에 쓸 키를 누르세요 (Alt+글자·숫자, Shift 가능 · Backspace 키 없음 · Delete 기본값으로 · Esc 취소)${notice ? ` — ${notice}` : ''}`
                : notice || 'Ctrl+Enter: 선택한 동작의 단축키 바꾸기'}
            </p>
          </LayoutFooter>
        )}
      />
    </Dialog>
  );
}
