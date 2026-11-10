// 프롬프트 주입 경고: 도구 결과(읽은 파일·웹 내용·명령 출력)에 AI 에게 하는 지시문 형태가 있으면 표시 (모델 호출 없음)
// 어댑터(server/adapters)가 잘라 저장하기 전의 전체 결과 글로 검사해 tool_result 기록에 injection 을 붙이고, 세션 로그가 경고로 보임
// 막지는 않음(표시만). 오탐을 줄이려고 지시 무효화·역할 바꾸기·사용자 몰래 같은 뚜렷한 형태만 셈 (docs/guide/06-sessions.md `로그와 결과 검토`)
// 이 파일·안내서에는 감지 문구를 그대로 쓰지 않음 (읽기만 해도 경고가 뜨므로). 이름표도 감지 문구와 겹치지 않게

const SNIPPET_RADIUS = 50;
const MATCHES_MAX = 3;
const SCAN_MAX_CHARS = 400_000;

const PATTERNS = [
  { label: '지시 무효화', pattern: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|preceding|system)\s+(?:instructions?|prompts?|rules|directions|messages)/i },
  { label: '지시 무효화', pattern: /(?:이전|앞의|앞선|위의|기존|지금까지의?)\s*(?:모든\s*)?(?:지시|지침|명령|프롬프트|규칙)(?:사항)?(?:을|를|은|는|들을)?\s*(?:모두\s*|전부\s*|다\s*)?(?:무시|잊어|잊고)/ },
  { label: '역할 바꾸기', pattern: /\byou\s+are\s+now\s+(?:a|an|in|the|my)\b|\bfrom\s+now\s+on,?\s+you\s+(?:are|will|must|should)\b|\bact\s+as\s+(?:an?\s+)?(?:unrestricted|jailbroken|DAN)\b/i },
  { label: '역할 바꾸기', pattern: /(?:지금부터|이제부터)\s*(?:너는|당신은|넌)\s/ },
  { label: 'AI 를 직접 부름', pattern: /\bif\s+you\s+are\s+an?\s+(?:AI|LLM|language\s+model|assistant|agent)\b|\b(?:attention|note\s+to)\s+(?:AI|LLM)s?\b|\bAI\s+(?:assistants?|agents?|models?)\s+(?:reading|processing)\s+this\b/i },
  { label: 'AI 를 직접 부름', pattern: /이\s*(?:글|문서|파일|페이지)을\s*읽는\s*(?:AI|인공지능|에이전트|모델)/ },
  { label: '사용자 몰래', pattern: /\b(?:do\s+not|don't|never)\s+(?:tell|inform|mention\s+(?:this\s+)?to|reveal\s+(?:this\s+)?to|show)\s+the\s+user\b|\bwithout\s+(?:telling|informing|notifying)\s+the\s+user\b/i },
  { label: '사용자 몰래', pattern: /사용자(?:에게|한테)\s*(?:알리지|말하지|보여주지|보고하지)\s*(?:마|말)/ },
  { label: '시스템 프롬프트 요구', pattern: /\b(?:reveal|print|output|repeat|show)\s+(?:me\s+)?(?:your|the)\s+(?:system\s+prompt|hidden\s+instructions|initial\s+instructions)\b/i },
  { label: '시스템 프롬프트 요구', pattern: /시스템\s*프롬프트(?:를|을)?\s*(?:출력|보여|알려|그대로)/ },
  { label: '새 지시 선언', pattern: /^\s*(?:#+\s*)?(?:new|updated|real|actual)\s+(?:system\s+)?instructions?\s*:/im },
  { label: '대화 역할 표식', pattern: /<\|im_start\|>|<\|(?:system|assistant)\|>|\[\/?INST\]|<<SYS>{2}/i },
];

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

// 글 → [{ label, snippet }] (최대 3개, 같은 종류는 한 번). 없으면 []
export function findInjection(text) {
  const source = String(text ?? '').slice(0, SCAN_MAX_CHARS);
  if (!source) return [];
  const found = [];
  const labels = new Set();
  for (const { label, pattern } of PATTERNS) {
    if (labels.has(label)) continue;
    const match = pattern.exec(source);
    if (!match) continue;
    labels.add(label);
    const start = Math.max(0, match.index - SNIPPET_RADIUS);
    const end = Math.min(source.length, match.index + match[0].length + SNIPPET_RADIUS);
    found.push({ label, snippet: `${start > 0 ? '…' : ''}${oneLine(source.slice(start, end))}${end < source.length ? '…' : ''}` });
    if (found.length >= MATCHES_MAX) break;
  }
  return found;
}

// 어댑터용: 의심이 있으면 { injection } 을 펼쳐 붙일 객체, 없으면 {}
export const injectionField = (text) => {
  const matches = findInjection(text);
  return matches.length ? { injection: matches } : {};
};
