import React from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Popover } from '@astryxdesign/core/Popover';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Icon } from './icons.jsx';
import { useStoredState } from './util.js';

// 작업 화면의 읽기 설정 (2026-11-13 옛 허브 관리 대화 화면의 `보기` 메뉴·`결과만 보기` 를 모든 작업 화면 머리로 옮김)
// 값은 브라우저 `hub:view` 에 저장하고 CSS 변수(--hub-fs·--hub-lh·--hub-measure)로 작업 화면에 적용 (ui2-hub.css)
const FONT_SIZES = { small: ['작게', '13px'], normal: ['보통', ''], large: ['크게', '15.5px'], xlarge: ['아주 크게', '17px'] };
const LINE_HEIGHTS = { tight: ['좁게', '1.45'], normal: ['보통', ''], loose: ['넓게', '1.9'] };
// 기본(normal) = 화면 전체 (2026-11-13, 예전 기본은 78자). 예전에 저장된 'full' 은 normal 로 읽음
const MEASURES = { narrow: ['좁게 (64자)', '64ch'], medium: ['보통 (78자)', '78ch'], wide: ['넓게 (100자)', '100ch'], normal: ['화면 전체', ''] };
const DEFAULT_VIEW = { fontSize: 'normal', lineHeight: 'normal', measure: 'normal', resultsOnly: false };

// 대화가 이만큼 길어지면 이어서 새 작업을 권장. 매 호출마다 맥락 전체가 다시 처리되어 사용량이 커짐
const LONG_CONTEXT_TOKENS = 80_000;
const LONG_CONVERSATION_TURNS = 12;
// 맥락 크기가 없는 예전 Codex 기록은 마지막 응답 한 턴의 입력 합계(턴 안 모든 호출)로 대신 판단하므로 기준을 따로 둠
const LONG_CODEX_INPUT_TOKENS = 400_000;
export const isLongConversation = (session) => (session?.contextTokens ?? 0) >= LONG_CONTEXT_TOKENS
  || (!session?.contextTokens && (session?.lastInputTokens ?? 0) >= LONG_CODEX_INPUT_TOKENS)
  || (session?.turnCount ?? 0) >= LONG_CONVERSATION_TURNS;

// 보기 메뉴의 한 줄: 이름 + 고르는 즉시 바뀌는 단추 묶음 (Astryx SegmentedControl, ←→ 로 바꿈)
function ViewChoice({ name, choices, value, onChange }) {
  return (
    <div className="hub-view-choice">
      <span aria-hidden="true">{name}</span>
      <SegmentedControl size="sm" label={name} value={value} onChange={onChange}>
        {Object.entries(choices).map(([key, [label]]) => <SegmentedControlItem key={key} value={key} label={label} />)}
      </SegmentedControl>
    </div>
  );
}

// → { view, style(작업 화면에 줄 CSS 변수), controls(머리줄의 `결과만 보기`·`보기` 메뉴) }
export function useChatView() {
  const [stored, setStored] = useStoredState('hub:view', DEFAULT_VIEW);
  const view = { ...DEFAULT_VIEW, ...stored };
  if (view.measure === 'full') view.measure = 'normal';
  const change = (patch) => setStored((previous) => ({ ...DEFAULT_VIEW, ...previous, ...patch }));
  const style = {
    ...(FONT_SIZES[view.fontSize]?.[1] && { '--hub-fs': FONT_SIZES[view.fontSize][1] }),
    ...(LINE_HEIGHTS[view.lineHeight]?.[1] && { '--hub-lh': LINE_HEIGHTS[view.lineHeight][1] }),
    ...(MEASURES[view.measure]?.[1] && { '--hub-measure': MEASURES[view.measure][1] }),
  };
  const controls = (
    <>
      {/* Astryx CheckboxInput 은 title 을 받지 않아 설명은 감싼 칸의 title 로 */}
      <span className="hub-header-check" title="지시·최종 답·검증 메시지·오류만 보이고 작업 과정·중간 설명·단계 안내는 숨깁니다 (검색 중에는 전체)">
        <CheckboxInput size="sm" label="결과만 보기" value={view.resultsOnly} onChange={(checked) => change({ resultsOnly: checked })} />
      </span>
      <Popover
        label="읽기 설정"
        placement="below"
        alignment="end"
        isModal={false}
        content={(
          <div className="hub-view-menu">
            <ViewChoice name="글자 크기" choices={FONT_SIZES} value={view.fontSize} onChange={(fontSize) => change({ fontSize })} />
            <ViewChoice name="줄간격" choices={LINE_HEIGHTS} value={view.lineHeight} onChange={(lineHeight) => change({ lineHeight })} />
            <ViewChoice name="본문 폭" choices={MEASURES} value={view.measure} onChange={(measure) => change({ measure })} />
          </div>
        )}
      >
        <Button size="sm" variant="secondary" label="보기" tooltip="글자 크기·줄간격·본문 폭" endContent={<Icon name="chevronDown" size={12} />} />
      </Popover>
    </>
  );
  return { view, style, controls };
}
