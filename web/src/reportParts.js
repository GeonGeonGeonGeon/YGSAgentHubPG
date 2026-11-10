// 결과 보고 글을 보고 구역(결론·변경 사항·검증 결과·남은 문제 …)으로 나눔. 결과 요약 카드가 구역마다 색 띠·아이콘·복사·목차를 붙이는 데 씀
// 구역 시작 줄: 소제목(#), 빈 줄 뒤 굵은 글씨로 시작하는 짧은 줄(**바꾼 점** / **바꾼 점**: …), 보고 형식 이름으로 시작하는 맨 앞 목록 항목(- **바꾼 점**: …)
// 코드 블록 안은 나누지 않음. 구역 머리 줄은 그 구역 글에 남겨 원래 모양 그대로 그림

const SECTION_KINDS = [
  ['conclusion', /^(결론|요약)$/],
  ['change', /^(바꾼 점|변경 사항|변경 내용|수정 사항|변경한 파일)$/],
  ['verify', /^(확인한 내용|검증 결과|검증|테스트|테스트 결과)$/],
  ['review', /^(Codex|Claude) 검증$/],
  ['warn', /^(남은 문제|남은 일|주의|위험|한계)$/],
  ['cause', /^(원인|문제 원인)$/],
  ['note', /^(참고|메모)$/],
];
const LIST_LEAD_NAMES = ['결론', '바꾼 점', '변경 사항', '확인한 내용', '검증 결과', 'Codex 검증', 'Claude 검증', '검증', '남은 문제', '원인', '참고'];
const FENCE = /^\s*```/;
const HEADING = /^#{1,6}\s+(.+?)\s*#*$/;
const BOLD_LEAD = /^\*\*([^*]{1,30})\*\*\s*(.*)$/;
const LIST_LEAD = new RegExp(`^[-*+]\\s+(?:\\*\\*)?(${LIST_LEAD_NAMES.join('|')})(?:\\*\\*)?\\s*(?:[:：]|$)`);
const NOTHING_LEFT = /^(?:[-*+]\s*)?(?:없음|없습니다|해당 없음|남은 문제 없음)[.。]?$/;

const cleanLabel = (text) => text.replace(/\*\*/g, '').replace(/^\d+[.)]\s*/, '').replace(/[:：]\s*$/, '').trim();
const kindOf = (label) => SECTION_KINDS.find(([, pattern]) => pattern.test(label))?.[0] ?? 'other';

function leadLabel(line, previousBlank) {
  const heading = line.match(HEADING);
  if (heading) return cleanLabel(heading[1]);
  const bold = previousBlank && line.match(BOLD_LEAD);
  // 굵은 글씨 뒤에 본문이 이어지면 일반 강조일 수 있어, 비었거나 콜론이 오거나 보고 형식 이름일 때만
  if (bold && (!bold[2] || /^[:：]/.test(bold[2]) || kindOf(cleanLabel(bold[1])) !== 'other')) return cleanLabel(bold[1]);
  const listed = line.match(LIST_LEAD);
  return listed ? listed[1] : null;
}

// 구역 본문(머리 줄 이름 뺀 나머지)이 "없음" 뿐이면 남은 문제 강조·이어할 일 버튼을 붙이지 않음
function isEmptyBody(text) {
  const body = partPlainText({ text }).split('\n').map((line) => line.trim()).filter(Boolean);
  return body.length === 0 || (body.length === 1 && NOTHING_LEFT.test(body[0]));
}

// → [{ label, kind, text, empty }]. 구역 머리가 하나도 없으면 label 없는 한 덩어리
export function splitReport(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const parts = [];
  let current = { label: null, lines: [] };
  let inFence = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) inFence = !inFence;
    const previousBlank = index === 0 || !lines[index - 1].trim();
    const label = !inFence && !FENCE.test(line) ? leadLabel(line, previousBlank) : null;
    if (label) {
      if (current.lines.some((entry) => entry.trim())) parts.push(current);
      current = { label, lines: [line] };
    } else {
      current.lines.push(line);
    }
  });
  if (current.lines.some((entry) => entry.trim())) parts.push(current);
  if (parts.length <= 1 && !parts[0]?.label) return [{ label: null, kind: 'plain', text: lines.join('\n').trim(), empty: false }];
  return parts.map((part) => {
    const label = part.label ?? '결론';
    const kind = part.label ? kindOf(label) : 'conclusion';
    const partText = part.lines.join('\n').trim();
    return { label, kind, text: partText, empty: Boolean(part.label) && isEmptyBody(partText) };
  });
}

// 구역 글을 이어할 일·새 작업 지시용 평문으로: 머리 줄의 이름·목록 기호·굵은 표시를 걷어냄
export function partPlainText(part) {
  const [head, ...rest] = part.text.split('\n');
  const headRest = head.replace(HEADING, '').replace(LIST_LEAD, '').replace(BOLD_LEAD, '$2').replace(/^[:：]\s*/, '').trim();
  return [headRest, ...rest].join('\n').replace(/\*\*/g, '').trim();
}
