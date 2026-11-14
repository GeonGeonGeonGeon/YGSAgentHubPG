import React from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { DEFAULT_SHORTCUTS, bindingIdOf } from './customShortcuts.js';

// 단축키를 추가·변경하면 이 목록과 README 의 단축키 설명도 함께 고침
// 행: [고정 키, 설명] 또는 { id: 바꿀 수 있는 단축키의 동작 id, text: 설명 } (키는 지금 쓰는 값으로 표시)
const SECTIONS = [
  {
    title: '어디서나',
    rows: [
      { id: 'palette', text: '명령 팔레트: 작업 제목과 동작(현재 작업의 완료 처리·중단·다시 시도 등)을 검색해 Enter 로 실행' },
      ['팔레트에서 Ctrl+Enter', '선택한 동작의 단축키 바꾸기 (Alt+글자·숫자, Shift 가능. Backspace 키 없음, Delete 기본값으로). 다른 동작의 기본 키를 고르면 그 동작은 키가 없어짐. 서버 설정에 저장돼 브라우저를 바꿔도 유지'],
      { id: 'new', text: '새 작업: 허브를 뺀 맨 위 프로젝트(사이드바 순서)의 새 작업 입력창 (실행은 안 함)' },
      { id: 'hub', text: 'AgentHubPG(허브) 새 작업 입력창 (실행은 안 함)' },
      { id: 'restart', text: '빌드 + 서버 재시작 (확인 창을 거침, 재시작하면 실행 중인 작업도 중단)' },
      { id: 'unseen', text: '다음 검토 필요 작업 열기 (사이드바 검토 필요 목록에서 지금 작업 바로 아래로, 끝에서 처음으로 순환)' },
      { id: 'active-next', text: '다음 진행 중 작업 (사이드바 맨 위 지금 실행 중 → 대기 순서)' },
      { id: 'active-prev', text: '이전 진행 중 작업' },
      ['Alt+↑ / Alt+↓', '목록의 이전·다음 작업'],
      ['[ / ]', '작업 로그에서 이전·다음 지시(턴 카드)로 이동 (입력 중이 아닐 때)'],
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
      ['j / k', '로그 아래·위로 스크롤 (입력 중이 아닐 때)'],
      ['g / G', '로그 맨 위·맨 아래로'],
      ['Alt+PageUp / Alt+PageDown', '로그 한 화면씩 위·아래로 (입력창에 있어도 동작)'],
      ['Alt+Home / Alt+End', '로그 맨 위·맨 아래로 (입력창에 있어도 동작)'],
      ['Alt+[ / Alt+]', '로그에서 이전·다음 메시지(내 요청·AI 답변)로 이동 (입력창에 있어도 동작)'],
      ['Enter / Shift+Enter', '입력창에서 전송 / 줄바꿈'],
      ['Ctrl+Enter', '작업 화면 입력창: 이 작업에 보내지 않고 같은 프로젝트·모델·옵션의 새 작업으로 즉시 실행 (이 화면은 그대로, 토스트 열기로 이동)'],
      ['Alt+Shift+Enter', 'Claude 실행 중 입력창의 지시를 대기열 대신 지금 턴에 바로 반영 (`지금 반영` 버튼과 같음)'],
    ],
  },
  {
    title: '팔레트에서만 있는 동작',
    rows: [
      ['다시 시도 · 작업 중단 · 대기 취소', '현재 작업이 그 상태일 때만 나타남 (중단·취소는 확인 창을 거침)'],
      ['대기 지시 지금 보내기 · 수정 · 취소', '대기 지시가 있을 때만 나타남'],
      ['결과 복사 · 결과 요약 접기 · 도구 실행 기록 펼치기', '결과 요약(홈 검토 데스크)·로그가 보일 때만 나타남'],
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
// Astryx Dialog: Esc·바깥 누름 닫기, 포커스 가둠·복귀는 Dialog 가 맡음 (? 로 닫기만 직접). 부모(App)가 열 때만 그림 (ConfirmDialog.jsx 참고)
// 키 이름은 'Alt+↑ / Alt+↓' 같은 자유 형식이라 Astryx Kbd(+ 로 키를 나눔) 대신 허브 kbd 그대로
export function ShortcutHelp({ shortcuts, customShortcuts, actions, onClose }) {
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
    <Dialog
      isOpen
      onOpenChange={(open) => { if (!open) onClose(); }}
      width="min(640px, calc(var(--vw) - 32px))"
      maxHeight="calc(var(--vh) - 48px)"
      aria-label="단축키 도움말"
      className="shortcut-help"
      onKeyDown={(event) => {
        if (event.key === '?') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <Layout
        header={<DialogHeader title="단축키" />}
        content={(
          <LayoutContent>
            <VStack gap={3}>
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
              <Text as="p" type="supporting">파란 테두리는 팔레트에서 바꾼 키입니다. 한글 입력 상태에서도 동작합니다. 변경 파일·설정·확인 창·팔레트가 열려 있으면 단축키는 동작하지 않습니다. 허브 좌우 구역에서 로그 스크롤 키는 마지막으로 클릭·입력한 구역에 적용됩니다 (처음엔 왼쪽).</Text>
            </VStack>
          </LayoutContent>
        )}
        footer={(
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              {/* 예전처럼 처음 포커스는 닫기 단추 (Enter 로 바로 닫힘) */}
              <Button variant="primary" label="닫기 (Esc)" data-autofocus="" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        )}
      />
    </Dialog>
  );
}
