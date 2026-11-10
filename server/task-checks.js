// 작업이 끝난 뒤 허브가 기록만으로 하는 점검 (모델 호출 없음, docs/guide/04-new-task.md `작업 자동화`)
// - 안내서·지도 갱신 누락: 허브 코드가 바뀌었는데 docs/guide·docs/maps 가 그대로 (허브 폴더 작업만)
// - 테스트 없는 로직 변경: 로직 파일만 바뀌고 테스트 파일·테스트/빌드 실행·허브 자동 확인 통과 근거가 없음
// - 최종 보고 길이 상한: 목적별 글자 수 상한 (지시문에 알리고, 넘으면 표시)
import path from 'node:path';
import { readMaps } from './maps.js';

// 경로 → 작업 폴더 기준 / 구분 상대 경로 (폴더 밖이면 절대 경로 그대로)
export function relativeTo(cwd, filePath) {
  const absolute = path.resolve(cwd, filePath);
  const relative = path.relative(cwd, absolute);
  return (relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : absolute).replace(/\\/g, '/');
}

// ── 안내서·지도 갱신 누락 ──
// 허브 화면·서버 코드 (README·docs 는 문서)
const HUB_CODE_PREFIXES = ['server/', 'web/src/', 'shared/', 'scripts/'];
const isHubCode = (file) => HUB_CODE_PREFIXES.some((prefix) => file.startsWith(prefix)) && !/\.test\.[cm]?jsx?$/.test(file);
const isGuideDoc = (file) => file === 'README.md' || file.startsWith('docs/guide/');

// changed: 작업 폴더 기준 상대 경로. maps: readMaps 결과 [{ name, paths }]
// → { code: [바뀐 코드], guide: 안내서 갱신 없음 여부, maps: [갱신 안 된 관련 지도 이름] } 또는 null(빠진 것 없음)
export function docsUpdateGap(changed, maps) {
  const code = changed.filter(isHubCode);
  if (!code.length) return null;
  const guide = !changed.some(isGuideDoc);
  const covers = (mapPath, file) => (mapPath.endsWith('/') ? file.startsWith(mapPath) : file === mapPath);
  const staleMaps = maps
    .filter((map) => code.some((file) => map.paths.some((mapPath) => covers(mapPath, file))))
    .filter((map) => !changed.includes(`docs/maps/${map.name}.md`))
    .map((map) => map.name);
  if (!guide && !staleMaps.length) return null;
  return { code: code.slice(0, 20), guide, maps: staleMaps };
}

export const docsGapFor = (projectDir, changed) => docsUpdateGap(changed, readMaps(projectDir));

export function docsGapText(gap) {
  const parts = [gap.guide && '안내서(README·docs/guide)', gap.maps.length && `시스템 지도(${gap.maps.join(', ')})`].filter(Boolean);
  return `허브 코드(${gap.code.slice(0, 5).join(', ')}${gap.code.length > 5 ? ' 외' : ''})를 고쳤는데 ${parts.join('·')}를 갱신하지 않았습니다`;
}

// ── 테스트 없는 로직 변경 ──
const LOGIC_EXTENSIONS = /\.(?:[cm]?jsx?|tsx?|cs|py|go|rs|java|kt|cpp|cc|c|h|hpp|lua|shader|hlsl|compute)$/i;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|Tests?|Editor\/Tests?)\/|[._-](?:test|spec|tests)\.[^/]+$|Tests?\.cs$/;
// 실행 기록 중 테스트·빌드·검사 명령으로 볼 것 (Bash·PowerShell 입력, Codex 명령)
const CHECK_COMMAND = /\b(?:npm(?:\.cmd)?\s+(?:run\s+)?(?:test|build|check|lint|typecheck)|node\s+(?:--test|[\w./\\-]*\.test\.[cm]?js)|npx\s+(?:vitest|jest|tsc|eslint|playwright)|vitest|jest|mocha|pytest|tsc\b|eslint|dotnet\s+(?:test|build)|msbuild|go\s+test|cargo\s+(?:test|check|build)|vite\s+build|map-check|-runTests|-executeMethod)/i;
const TOOL_WITH_COMMAND = /^(?:Bash|PowerShell|command_execution|shell)\b/;
const isLogicFile = (file) => LOGIC_EXTENSIONS.test(file) && !TEST_FILE.test(file);
const isTestFile = (file) => TEST_FILE.test(file);

// 실행 근거: 테스트·빌드 명령을 돌린 도구 기록 (작업 AI·검증 AI 모두), Unity 컴파일 등 MCP 확인 도구
export function hasCheckRun(events) {
  return events.some((event) => event.kind === 'tool' && typeof event.text === 'string'
    && ((TOOL_WITH_COMMAND.test(event.text) && CHECK_COMMAND.test(event.text)) || /mcp__\w*unity\w*__\w*(?:compile|test|refresh)/i.test(event.text)));
}

// changed: 상대 경로, events: 이번 지시의 기록, autoChecks: session.autoChecks
// → { files: [근거 없이 바뀐 로직 파일] } 또는 null
export function untestedLogic(changed, events, autoChecks = []) {
  const logic = changed.filter(isLogicFile);
  if (!logic.length) return null;
  if (changed.some(isTestFile)) return null;
  if (autoChecks.some((check) => check.ok && !check.skipped)) return null;
  if (hasCheckRun(events)) return null;
  return { files: logic.slice(0, 20), count: logic.length };
}

// ── 최종 보고 길이 상한 ──
// 목적별 상한(공백 포함 글자 수). 조사는 근거를 적어야 해 길게, 정밀 수정은 짧게
export const REPORT_LIMITS = { bug: 1500, feature: 2000, sync: 1200, investigate: 3000, general: 1500, quick: 600 };
// 넘었다고 표시하는 여유 (상한의 20%)
const REPORT_SLACK = 1.2;
export const reportLimitOf = (purpose) => REPORT_LIMITS[purpose] ?? REPORT_LIMITS.general;
export const reportLimitGuide = (limit) => `최종 보고는 공백 포함 ${limit}자 이내로 쓰세요 (이 작업 목적의 보고 길이 상한).`;
// chars: 보고 글자 수
export const reportOverLimit = (chars, limit) => Boolean(limit) && chars > limit * REPORT_SLACK;
