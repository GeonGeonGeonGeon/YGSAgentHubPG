// 작업 AI 의 응답이 사용자에게 묻고 답을 기다리며 끝났는지 판별 (서버의 검증 건너뛰기·알림·자리 비움 모드가 같은 기준을 씀)

const TAG_BLOCKS = /<agenthub-[\w-]+>[\s\S]*?<\/agenthub-[\w-]+>/g;
const isStageLine = (line) => /^\s*WORK_STAGE:/.test(line);

// 진행 보고 태그·WORK_STAGE 줄을 뺀 본문
export function cleanAnswerText(text) {
  return (text ?? '').replace(TAG_BLOCKS, '').split('\n').filter((line) => !isStageLine(line)).join('\n').trim();
}

// 마지막 줄(진행 보고 태그·WORK_STAGE 줄 제외)이 물음표로 끝남
export function endsWithQuestion(text) {
  const lastLine = cleanAnswerText(text).split('\n').filter((line) => line.trim()).pop() ?? '';
  return /[?？]$/.test(lastLine.replace(/[\s*_`"'」)\]]+$/, ''));
}

// 질문이 든 마지막 문단 (빈 줄로 나눈 마지막 덩어리). 너무 길면 끝부분만
export function questionOf(text, maxChars = 800) {
  const blocks = cleanAnswerText(text).split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  const last = blocks.at(-1) ?? '';
  return last.length <= maxChars ? last : `…${last.slice(-maxChars)}`;
}

// 작업 AI(검증 AI 제외)의 마지막 응답
export const lastWorkerResult = (events) => (events ?? []).findLast((event) => event.kind === 'result' && !event.source) ?? null;

// 일반 작업이 완료 상태로 멈춰 사용자 답을 기다리는지 (완료 처리·보관·보류한 작업 제외)
export function isAwaitingAnswer(session, events = session.events) {
  return session.kind === 'single' && session.status === 'completed' && !session.closed && !session.archived && !session.held
    && endsWithQuestion(lastWorkerResult(events)?.text);
}
