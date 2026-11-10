// 휴대폰 알림: 작업 완료·실패·사용자 확인 대기를 웹훅으로 보냄 (설정 notify.url)
// Discord 웹훅(discord.com/api/webhooks)은 JSON { content }, 그 밖(ntfy.sh/<토픽> 등)은 본문 글자 + Title 헤더로 POST
// 실패해도 작업 흐름에는 영향 없음 (오류는 콘솔에만)
const TIMEOUT_MS = 10_000;
const BODY_MAX_CHARS = 1500;

export const NOTIFY_EVENTS = ['completed', 'failed', 'waiting'];

export function sanitizeNotify(notify) {
  const url = typeof notify?.url === 'string' ? notify.url.trim().slice(0, 500) : '';
  return {
    url: /^https?:\/\//i.test(url) ? url : '',
    ...Object.fromEntries(NOTIFY_EVENTS.map((name) => [name, notify?.[name] !== false])),
  };
}

const isDiscord = (url) => /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(url);

// title: 한 줄 제목, body: 본문. 보낼 곳이 없으면 아무것도 하지 않고 false
export async function sendNotification(notify, { title, body = '' }) {
  if (!notify?.url) return false;
  const text = body.length > BODY_MAX_CHARS ? `${body.slice(0, BODY_MAX_CHARS)}…` : body;
  const request = isDiscord(notify.url)
    ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: `**${title}**${text ? `\n${text}` : ''}`.slice(0, 1990) }) }
    // HTTP 헤더는 ASCII 만 안전해 제목은 RFC 2047 형식으로 (ntfy 가 해석함)
    : { headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: `=?UTF-8?B?${Buffer.from(title).toString('base64')}?=` }, body: text || title };
  try {
    const response = await fetch(notify.url, { method: 'POST', ...request, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return true;
  } catch (error) {
    console.error(`알림 전송 실패: ${error.message}`);
    throw error;
  }
}
