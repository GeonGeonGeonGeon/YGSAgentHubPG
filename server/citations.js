// 검증 인용 확인: Codex 지적이 가리킨 파일·줄·심볼이 실제로 있는지 허브가 직접 확인해 헛지적을 표시 (모델 호출 없음)
// 없는 파일(폴더까지 적은 경로), 파일 길이를 넘는 줄 번호, 가리킨 파일 어디에도 없는 심볼만 문제로 셈.
// 파일 이름만 적은 경로는 위치를 알 수 없어 확인하지 않음 (docs/guide/04-new-task.md `Claude 작업 → Codex 검증`)
import fs from 'node:fs';
import path from 'node:path';
import { findingBlocks } from '../shared/review-findings.js';

const FILE_EXTENSIONS = 'js|jsx|mjs|cjs|ts|tsx|json|md|cs|css|scss|html|py|ya?ml|shader|hlsl|cginc|prefab|unity|asset|txt|bat|ps1|vbs|csv|xml|uss|uxml';
// 경로 + 선택 줄 번호 (a/b.js:12, a/b.js:12-20, a/b.js#L12, a/b.js L12)
const PATH_PATTERN = new RegExp(`((?:[A-Za-z]:)?[\\w@.\\-\\\\/]*[\\w\\-]\\.(?:${FILE_EXTENSIONS}))(?![\\w])(?:(?::|#L|\\s+L)(\\d+)(?:[-~–](\\d+))?)?`, 'g');
// `이름`, `이름()`, `객체.메서드` (경로·명령·코드 조각이 아닌 식별자만)
const SYMBOL_PATTERN = /`([A-Za-z_$][\w$]*(?:[.:#]{1,2}[A-Za-z_$][\w$]*)*)(?:\(\))?`/g;
const SYMBOL_MIN_CHARS = 4;
const COMMON_WORDS = new Set(['true', 'false', 'null', 'undefined', 'this', 'return', 'await', 'async', 'const', 'function', 'import', 'export', 'default', 'error', 'string', 'number', 'object', 'class', 'void', 'public', 'private', 'static']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function readText(filePath, cache) {
  if (cache.has(filePath)) return cache.get(filePath);
  let text = null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size <= MAX_FILE_BYTES) text = fs.readFileSync(filePath, 'utf8');
    else if (stat.isFile()) text = '';
  } catch {
    text = null;
  }
  cache.set(filePath, text);
  return text;
}

// 상대 경로는 작업 폴더들(roots) 차례로. 찾으면 절대 경로, 없으면 null
function resolveCited(cited, roots) {
  const candidates = path.isAbsolute(cited) ? [cited] : roots.map((root) => path.resolve(root, cited));
  return candidates.find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }) ?? null;
}

const hasDirectory = (cited) => /[\\/]/.test(cited.replace(/^\.[\\/]/, ''));
const lineCount = (text) => (text ? text.split('\n').length : 0);

// 지적 하나의 글 → { problems: [문구], checked: 확인한 인용 수 }
export function checkFindingText(text, roots, cache = new Map()) {
  const problems = [];
  const files = [];
  let checked = 0;
  // URL(https://… 등)은 경로 정규식이 "s://…" 처럼 중간부터 잡을 수 있어 미리 지움
  const source = String(text).replace(/\b[A-Za-z][\w+.-]*:\/\/\S+/g, ' ');
  for (const match of source.matchAll(PATH_PATTERN)) {
    const cited = match[1].replace(/^[`'"(]+/, '');
    // 버전 문자열 제외
    if (/^\d+(\.\d+)+$/.test(cited)) continue;
    const resolved = resolveCited(cited, roots);
    if (!resolved) {
      if (hasDirectory(cited)) {
        checked += 1;
        problems.push(`없는 파일: ${cited}`);
      }
      continue;
    }
    checked += 1;
    const content = readText(resolved, cache);
    if (content === null) continue;
    files.push(content);
    const line = Number(match[2]);
    const total = lineCount(content);
    if (line && content && line > total) problems.push(`줄 범위 밖: ${cited}:${match[2]} (파일은 ${total}줄)`);
  }
  // 심볼은 이 지적이 가리킨(실제로 있는) 파일에서만 찾음. 가리킨 파일이 없으면 확인하지 않음
  if (files.length) {
    const symbols = [...new Set([...String(text).matchAll(SYMBOL_PATTERN)].map((match) => match[1]))]
      .filter((symbol) => symbol.length >= SYMBOL_MIN_CHARS && !COMMON_WORDS.has(symbol.toLowerCase()) && !/\.(?:[a-z]{1,4})$/.test(symbol));
    const missing = symbols.filter((symbol) => {
      const name = symbol.split(/[.:#]+/).at(-1);
      return !files.some((content) => content.includes(name));
    });
    checked += symbols.length;
    // 새로 만들라는 이름일 수 있어 가리킨 심볼이 모두 없을 때만 문제로 셈
    if (symbols.length && missing.length === symbols.length) problems.push(`가리킨 파일에 없는 심볼: ${missing.slice(0, 3).join(', ')}`);
  }
  return { problems, checked };
}

// Codex 답 → { findings: 지적 수, checked: 인용을 확인한 지적 수, suspects: [{ title, problems }] }. 통과·지적 없음이면 null
export function checkCitations(reviewText, roots) {
  const blocks = findingBlocks(reviewText);
  if (!blocks.length) return null;
  const cache = new Map();
  const validRoots = [...new Set(roots.filter(Boolean))];
  let checked = 0;
  const suspects = [];
  for (const block of blocks) {
    const result = checkFindingText(block.text, validRoots, cache);
    if (result.checked) checked += 1;
    if (result.problems.length) suspects.push({ title: block.title, problems: result.problems.slice(0, 4) });
  }
  return { findings: blocks.length, checked, suspects };
}

// 작업 AI 에게 피드백과 함께 넘길 안내 (헛지적 의심이 있을 때만)
export function citationNote(result) {
  if (!result?.suspects.length) return '';
  const lines = result.suspects.map((suspect) => `- ${suspect.title} → ${suspect.problems.join('; ')}`).join('\n');
  return `(허브가 지적이 가리킨 파일·줄·심볼을 확인했더니 ${result.suspects.length}개 지적의 근거가 실제 코드에 없습니다. 헛지적일 수 있으니 반영하기 전에 사실인지 확인하고, 근거가 없으면 반박하세요.)\n${lines}`;
}
