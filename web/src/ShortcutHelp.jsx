import React, { useRef } from 'react';
import { DEFAULT_SHORTCUTS, bindingIdOf } from './customShortcuts.js';
import { useModalFocus } from './useModalFocus.js';

// 단축키를 추가·변경하면 이 목록과 README 의 단축키 설명도 함께 고침
// 행: [고정 키, 설명] 또는 { id: 바꿀 수 있는 단축키의 동작 id, text: 설명 } (키는 지금 쓰는 값으로 표시)
const SECTIONS = [
  {
    title: '어디서나',
    rows: [
      { id: 'palette', text: '명령 팔레트: 작업 제목과 동작(현재 작업의 완료 처리·중단·다시 시도 등)을 검색해 Enter 로 실행' },
      ['팔레트에서 Ctrl+Enter', '선택한 동작의 단축키 바꾸기 (Alt+글자·숫자, Shift 가능. Backspace 키 없음, Delete 기본값으로). 다른 동작의 기본 키를 고르면 그 동작은 키가 없어짐. 서버 설정에 저장돼 브라우저를 바꿔도 유지'],
      { id: 'new', text: '새 작업' },
      { id: 'hub', text: '허브 관리 대화' },
      { id: 'unseen', text: '다음 검토 필요 작업 열기 (사이드바 검토 필요 목록에서 지금 작업 바로 아래로, 끝에서 처음으로 순환, 허브 관리 대화 제외)' },
      { id: 'unseen-hub', text: '새 답변이 있는 허브 관리 대화 열기' },
      { id: 'active-next', text: '다음 진행 중 작업 (사이드바 맨 위 지금 실행 중 → 대기 순서)' },
      { id: 'active-prev', text: '이전 진행 중 작업' },
      ['Alt+↑ / Alt+↓', '목록의 이전·다음 작업'],
      { id: 'hub-conversation-picker', text: '허브 화면에서 `대화 선택` 목록 열기 (Enter 로 선택)' },
      ['Alt+↑ / Alt+↓ (허브)', '허브 화면에서는 작업 대신 더 최근·더 이전 허브 대화로 바로 이동 (맨 위가 현재 대화)'],
      { id: 'hub-restart', text: '허브 화면에서 빌드 + 서버 재시작 (확인 창을 거침, 재시작하면 응답 중인 대화도 중단)' },
      { id: 'sidebar', text: '작업 목록 접기·펼치기' },
      { id: 'focus-input', text: '입력창으로 이동 (작업 화면은 추가 지시, 새 작업·홈은 요청 입력)' },
      ['/', '목록 제목 검색창으로 이동'],
      ['?', '이 도움말 열기'],
      ['Esc', '입력창에서 벗어남 (대화상자·팔레트는 닫기)'],
    ],
  },
  {
    title: '작업 화면',
    rows: [
      { id: 'complete', text: '완료 처리' },
      { id: 'complete-next', text: '완료 처리하고 다음 검토 필요 작업 열기 (입력창까지 포커스)' },
      { id: 'diff', text: '변경 파일 보기' },
      ['Alt+1 ~ 5', '작업 패널 탭 전환'],
      ['j / k', '로그 아래·위로 스크롤 (입력 중이 아닐 때)'],
      ['g / G', '로그 맨 위·맨 아래로'],
      ['Alt+PageUp / Alt+PageDown', '로그 한 화면씩 위·아래로 (입력창에 있어도 동작)'],
      ['Alt+Home / Alt+End', '로그 맨 위·맨 아래로 (입력창에 있어도 동작)'],
      ['Alt+[ / Alt+]', '로그에서 이전·다음 메시지(내 요청·AI 답변)로 이동 (입력창에 있어도 동작)'],
      ['Enter / Shift+Enter', '입력창에서 전송 / 줄바꿈 (허브는 Ctrl+Enter 가 새 대화로 즉시 실행)'],
      ['Alt+Shift+Enter', 'Claude 실행 중 입력창의 지시를 대기열 대신 지금 턴에 바로 반영 (`지금 반영` 버튼과 같음)'],
    ],
  },
  {
    title: '팔레트에서만 있는 동작',
    rows: [
      ['다시 시도 · 작업 중단 · 대기 취소', '현재 작업이 그 상태일 때만 나타남 (중단·취소는 확인 창을 거침)'],
      ['대기 지시 지금 보내기 · 수정 · 취소', '대기 지시가 있을 때만 나타남'],
      ['결과 복사 · 결과 요약 접기 · 작업 기록 보기 · 도구 실행 기록 펼치기', '결과 요약·로그가 보일 때만 나타남'],
    ],
  },
  {
    title: '목록·변경 파일',
    rows: [
      ['↑ ↓ Home End', '목록에서 포커스 이동 (Enter 로 열기, P 로 고정)'],
      ['↑ ↓ / Esc', '변경 파일 뷰어에서 파일 이동 / 닫기'],
    ],
  },
];

// shortcuts: 지금 쓰는 단축키(effectiveShortcuts). customShortcuts: 사용자가 바꾼 값. actions: 지금 팔레트 동작 (기본값이 없는 동작에 준 키의 이름 표시용)
export function ShortcutHelp({ shortcuts, customShortcuts, actions, onClose }) {
  const dialogRef = useRef(null);
  useModalFocus(true, dialogRef);
  const toRow = (row) => (Array.isArray(row)
    ? { keys: row[0], text: row[1], changed: false }
    : { keys: shortcuts[row.id] ?? '키 없음', text: row.text, changed: row.id in customShortcuts });
  // 기본값이 없는 동작(결과 복사·프로젝트 전환 등)에 준 키
  const extraRows = Object.entries(shortcuts)
    .filter(([id]) => !DEFAULT_SHORTCUTS[id])
    .map(([id, combo]) => ({ keys: combo, text: actions.find((action) => bindingIdOf(action.id) === id)?.label ?? id, changed: true }));
  const sections = [
    ...SECTIONS.map((section) => ({ title: section.title, rows: section.rows.map(toRow) })),
    ...(extraRows.length ? [{ title: '내가 키를 준 동작', rows: extraRows }] : []),
  ];
  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="dialog dialog-wide shortcut-help"
        role="dialog"
        aria-modal="true"
        aria-label="단축키 도움말"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' || event.key === '?') {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <h3>단축키</h3>
        {sections.map((section) => (
          <section key={section.title}>
            <h4>{section.title}</h4>
            <dl>
              {section.rows.map((row) => (
                <div key={`${row.keys}:${row.text}`}>
                  <dt><kbd className={`palette-shortcut${row.changed ? ' palette-shortcut-custom' : ''}`}>{row.keys}</kbd></dt>
                  <dd>{row.text}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="form-hint">파란 테두리는 팔레트에서 바꾼 키입니다. 한글 입력 상태에서도 동작합니다. 변경 파일·설정·확인 창·팔레트가 열려 있으면 단축키는 동작하지 않습니다. 허브 좌우 구역에서 로그 스크롤 키는 마지막으로 클릭·입력한 구역에 적용됩니다 (처음엔 왼쪽).</p>
        <div className="dialog-buttons"><button className="primary-button" onClick={onClose}>닫기 (Esc)</button></div>
      </div>
    </div>
  );
}
