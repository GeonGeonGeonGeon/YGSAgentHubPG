// Codex 검증 답 읽기: 통과 판정과 지적 항목별 재현 방법 (서버 검증 흐름·화면 공용)
// 감사 지침(server/index.js auditGuide)이 지적마다 "재현:" 줄(명령·입력·확인 절차)을 쓰게 하고,
// 재현 방법이 없거나 "재현: 없음" 인 지적은 낮은 신뢰로 표시 (docs/guide/04-new-task.md `Claude 작업 → Codex 검증`)

// 답의 첫 줄(비어 있지 않은 줄)이 정확히 "문제 없음" 이면 통과. Markdown 장식·따옴표·끝 마침표만 허용
// "문제 없음이 아닙니다" 처럼 뒤에 말이 이어지면 통과로 보지 않음
export function reviewPassed(text) {
  const firstLine = (text ?? '').split('\n').find((line) => line.trim()) ?? '';
  return firstLine.replace(/^[\s#>*_`"'「]+|[\s*_`"'」.!。]+$/g, '').replace(/\s+/g, ' ') === '문제 없음';
}

// 맨 앞(들여쓰기 1칸 이하)의 목록 기호·번호로 시작하는 줄이 지적 하나의 시작. 2칸 이상 들여쓴 목록은 그 지적의 세부
// 목록이 하나도 없으면 소제목(## ~ ####)을 지적의 시작으로 봄
const ITEM_START = /^ ?(?:[-*+•]|\d+[.)])\s+/;
const HEADING_START = /^#{2,4}\s+\S/;
// "재현: …", "- **재현**: …", "재현 방법: …"
const REPRO_LINE = /^\s*(?:[-*+•]\s*)?(?:\*\*|__)?재현(?:\s*방법)?(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*(.*)$/;
const NO_REPRO = /^[`(\s]*(?:없음|없습니다|불가|불가능|해당 없음|확인 못 함|n\/a|none|-)[`)\s.。]*$/i;
const TITLE_MAX_CHARS = 160;

const plain = (line) => line.replace(ITEM_START, '').replace(/^#+\s*/, '').replace(/\*\*|__|`/g, '').trim();

// 코드 블록 밖의 줄만 [줄, 코드 안 여부]
function markCode(lines) {
  let inCode = false;
  return lines.map((line) => {
    const fence = /^\s*```/.test(line);
    if (fence) inCode = !inCode;
    return [line, inCode || fence];
  });
}

// 답 → { passed, findings: [{ title, repro }], withRepro, withoutRepro }
// repro 는 재현 방법 글(없으면 null). 목록 형식이 아니면 답 전체를 지적 하나로 봄
// 지적 항목 나누기 (parseFindings·findingBlocks 공용). lines 는 그 지적의 원문 줄 전부
function collectItems(source) {
  const items = [];
  let current = null;
  const marked = markCode(source.split('\n'));
  const startPattern = marked.some(([line, code]) => !code && ITEM_START.test(line) && !REPRO_LINE.test(line)) ? ITEM_START : HEADING_START;
  for (const [line, inCode] of marked) {
    const repro = !inCode && line.match(REPRO_LINE);
    if (repro && current) {
      current.reproLines.push(repro[1]);
      current.lines.push(line);
      current.collecting = true;
      continue;
    }
    if (!inCode && startPattern.test(line)) {
      current = { title: plain(line), reproLines: [], lines: [line], collecting: false };
      items.push(current);
      continue;
    }
    current?.lines.push(line);
    // "재현:" 다음 줄들(코드 블록 등)은 그 재현 방법의 이어지는 내용
    if (current?.collecting && line.trim()) current.reproLines.push(line.replace(/^```.*$/, '').trim());
  }
  if (!items.length && source.trim()) {
    const lines = source.split('\n');
    const reproIndex = lines.findIndex((line) => REPRO_LINE.test(line));
    items.push({
      title: plain(lines.find((line) => line.trim()) ?? ''),
      reproLines: reproIndex >= 0 ? [lines[reproIndex].match(REPRO_LINE)[1], ...lines.slice(reproIndex + 1)] : [],
      lines,
    });
  }
  return items;
}

// 지적별 원문 [{ title, text }] (검증 인용 확인 server/citations.js 가 지적마다 가리킨 파일·줄·심볼을 찾음). 통과면 []
export function findingBlocks(text) {
  const source = String(text ?? '');
  if (reviewPassed(source)) return [];
  return collectItems(source).map((item) => ({ title: item.title.length > TITLE_MAX_CHARS ? `${item.title.slice(0, TITLE_MAX_CHARS)}…` : item.title, text: item.lines.join('\n') }));
}

export function parseFindings(text) {
  const source = String(text ?? '');
  if (reviewPassed(source)) return { passed: true, findings: [], withRepro: 0, withoutRepro: 0 };
  const items = collectItems(source);
  const findings = items.map((item) => {
    const repro = item.reproLines.map((line) => line.trim()).filter(Boolean).join('\n').trim();
    return {
      title: item.title.length > TITLE_MAX_CHARS ? `${item.title.slice(0, TITLE_MAX_CHARS)}…` : item.title,
      repro: repro && !NO_REPRO.test(repro) ? repro : null,
    };
  });
  const withRepro = findings.filter((finding) => finding.repro).length;
  return { passed: false, findings, withRepro, withoutRepro: findings.length - withRepro };
}

// 작업 AI 에게 피드백을 넘길 때 붙이는 안내 (재현 방법 없는 지적이 있을 때만)
export function lowConfidenceNote(parsed) {
  if (!parsed || parsed.passed || !parsed.withoutRepro) return '';
  const titles = parsed.findings.filter((finding) => !finding.repro).map((finding) => `- ${finding.title}`).join('\n');
  return `(재현 방법이 없는 지적 ${parsed.withoutRepro}개는 낮은 신뢰입니다. 그대로 반영하기 전에 코드로 사실인지 먼저 확인하고, 확인되지 않으면 반박하세요.)\n${titles}`;
}
