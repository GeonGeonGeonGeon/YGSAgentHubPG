// 지난 허브 관리 대화(Claude·Codex 짝)를 묶음으로. 옛 기록은 함께 생성된 것만 묶고, 상대 기록이 없으면 빈 칸으로 남긴다.
// includeCurrent: 지난 대화(retired)가 아닌 마지막 대화도 포함 (2026-11-13 허브 관리 대화 화면을 없애 모든 대화가 지난 기록이 됨, App.jsx 사이드바)
export function groupHubConversations(sessions, { includeCurrent = false } = {}) {
  const groups = [];
  const explicit = new Map();
  let legacy = null;
  for (const session of sessions.filter((item) => includeCurrent || item.retired).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    let group;
    if (session.hubConversationId) {
      group = explicit.get(session.hubConversationId);
      if (!group) {
        group = { id: session.hubConversationId, createdAt: session.createdAt, sessions: {} };
        explicit.set(group.id, group);
        groups.push(group);
      }
      legacy = null;
    } else {
      // 공통 ID 도입 전 + 새 대화는 같은 시각에 생성됨. 순번으로 짝지으면 한쪽만 남은 기록이 밀린다.
      if (!legacy || legacy.sessions[session.provider]
        || Date.parse(session.createdAt) - Date.parse(legacy.createdAt) > 1000) {
        legacy = { id: `legacy:${session.id}`, createdAt: session.createdAt, sessions: {} };
        groups.push(legacy);
      }
      group = legacy;
    }
    group.sessions[session.provider] = session;
  }
  return groups.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
