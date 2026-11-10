// 허브 자율 개선 루프 (통계 화면 `허브 자기 진단` 의 `자율 개선 루프`, /api/improve-loop)
// 한 바퀴 = 자기 진단 보고서 + 아이디어 백로그(docs/ideas.md 의 아직 구현 안 된 항목)를 받은 허브 관리 작업 하나.
// AI 가 개선 하나를 골라 바로 구현 → Codex 검증 → 사람이 결과를 완료 처리하면
// 루프가 켜져 있는 동안 다음 바퀴를 자동으로 만듦. 사람은 결과 완료 처리만 함 (계획 승인 관문은 2026-10-23 제거). 상태는 data/improve-loop.json
import fs from 'node:fs';
import path from 'node:path';

const HISTORY_MAX = 50;
const IDEAS_MAX_CHARS = 6000;

export const IMPROVE_PROMPT = `허브 자율 개선 루프의 한 바퀴입니다. 아래 자기 진단 보고서와 아이디어 백로그(아직 구현 안 된 항목)를 근거로, 이번 바퀴에서 구현할 개선을 딱 하나 고르세요.
- 고르는 기준: 보고서 수치로 효과가 확인되는 문제 > 구현 비용 대비 효과가 큰 아이디어. 지난 바퀴에서 한 것과 겹치지 않게 하세요.
- 고른 뒤 바로 구현하고, 최종 보고에 고른 이유(근거 수치·아이디어)·대상 파일·위험 요소·확인 방법을 함께 적으세요.
- 구현할 때는 README·docs/guide 해당 장, 시스템 지도(docs/maps)를 함께 갱신하고, 아이디어 백로그 항목을 구현했으면 docs/ideas.md 의 \`구현됨\` 으로 옮기세요.
- 서버(server/) 변경은 재시작해야 적용되므로 재시작하지 말고 최종 보고에 재시작 필요를 적으세요.`;

export function createImproveLoop({ dataDir, hubDir }) {
  const file = path.join(dataDir, 'improve-loop.json');
  const read = () => {
    try {
      return { active: false, round: 0, sessionId: null, history: [], ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch {
      return { active: false, round: 0, sessionId: null, history: [] };
    }
  };
  const write = (state) => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
    return state;
  };

  // docs/ideas.md 의 체크 안 된 항목만 (분류 제목 포함, 길면 앞부분)
  function pendingIdeas() {
    try {
      const lines = fs.readFileSync(path.join(hubDir, 'docs', 'ideas.md'), 'utf8').split('\n');
      const start = lines.findIndex((line) => line.startsWith('## 아직 구현 안 된'));
      const end = lines.findIndex((line, index) => index > start && line.startsWith('## ') && !line.startsWith('## 아직'));
      const picked = lines.slice(start === -1 ? 0 : start, end === -1 ? undefined : end).filter((line) => line.startsWith('###') || line.startsWith('- [ ]'));
      const text = picked.join('\n');
      return text.length > IDEAS_MAX_CHARS ? `${text.slice(0, IDEAS_MAX_CHARS)}\n...(이하 생략, 전체는 docs/ideas.md)` : text;
    } catch {
      return '(docs/ideas.md 를 읽지 못했습니다)';
    }
  }

  function roundPrompt(state, diagnosticsMarkdown) {
    const previous = state.history.slice(-5).map((entry) => `- ${entry.round}회차: ${entry.title}`).join('\n');
    return [IMPROVE_PROMPT, previous && `지난 바퀴:\n${previous}`, `## 자기 진단 보고서\n${diagnosticsMarkdown}`, `## 아이디어 백로그 (아직 구현 안 된 항목)\n${pendingIdeas()}`].filter(Boolean).join('\n\n');
  }

  // 새 바퀴를 만든 뒤 기록 (sessionId: 만든 작업)
  function recordRound(sessionId, title) {
    const state = read();
    const round = state.round + 1;
    return write({ ...state, active: true, round, sessionId, history: [...state.history, { round, sessionId, title, at: new Date().toISOString() }].slice(-HISTORY_MAX) });
  }

  const setActive = (active) => write({ ...read(), active: Boolean(active) });

  return { read, roundPrompt, recordRound, setActive };
}
