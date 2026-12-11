// 이 허브를 배포용 폴더(GeonAgentHubBase, GitHub 저장소)로 내보낸다. export-base.bat 이 부름
// 실행: node scripts/export-base.js [대상 폴더]   (기본 %USERPROFILE%\Desktop\GeonAgentHubBase)
// 배포본은 "새 프로젝트를 처음 시작하는 허브" 다: 공용 코드·안내서·지도는 그대로, 이 허브가 작업하며 쌓은 프로젝트 전용 데이터는 뺀다
// - 코드·문서·툴을 미러 복사한다: 내용이 바뀐 파일만 덮어쓰고, 허브에서 지운 파일은 대상에서도 지운다
// - 실행 데이터·의존성·빌드 결과·색인(EXCLUDED)과 개인·설계 문서·일회성 스크립트(PRIVATE)는 복사하지 않는다
// - 담당 상주 프로필은 허브 관리 작업 분야(hub- id, team: 허브) 것만, 기억에서 빠지는 툴·원본 프로젝트(YulGangS·Unity) 관련 줄을 걸러 내보낸다
// - 툴은 범용 툴(GENERIC_TOOLS)만, 등록부는 그 항목만 남기고 대상에 없는 담당에 묶인 툴은 모든 작업 공용(*)으로 바꾼다
// - 대상이 따로 관리하는 파일(TARGET_OWNED: README.md·.gitignore·.git 등)은 덮어쓰거나 지우지 않는다
// - data/settings.json 은 시크릿·프로젝트 경로·분야·화면 이름·내 프롬프트를 뺀 settings.example.json 으로 내보낸다 (scripts/setup.js 가 되돌림)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const DST = path.resolve(process.argv[2] || path.join(os.homedir(), 'Desktop', 'GeonAgentHubBase'));
const HUB_DIR_TOKEN = '{{HUB_DIR}}';

// 루트 기준 상대 경로(/ 구분). 폴더면 그 안 전부
const EXCLUDED = ['.git', 'node_modules', 'data', 'workspaces', '.codegraph', 'web/dist', 'scripts/export-base.js', 'export-base.bat'];
// 원본 허브 전용: 개인·설계 문서와 원본 폴더 경로가 박힌 일회성 스크립트
const PRIVATE = [
  'docs/personal', 'docs/project', 'docs/design', 'docs/cleanup-candidates.md', 'docs/YulGangS-guide.md', 'docs/backup-restore.md', 'tasks', 'results',
  'scripts/move-hub.js', 'scripts/migrate-hub-categories.js', 'scripts/migrate-hub-categories.test.js', 'scripts/backup-hub.bat', 'scripts/backup-yulgang.bat',
];
const PRIVATE_PATTERN = /^docs\/ideas[^/]*\.md$/;
// 내보낼 범용 툴 (그 밖의 tools/<이름>/ 은 원본 프로젝트 전용이라 뺌)
const GENERIC_TOOLS = ['batch-edit', 'md-mermaid-check', 'video-frame-extract', 'video-contact-sheet', 'frame-region-jitter', 'tool-thin-clone', 'report-commit-check'];
const RESIDENTS_DIR = 'docs/residents/';
const BASE_TEAM = '허브';
// 담당 기억에서 뺄 원본 프로젝트 전용 줄의 단어 (빠지는 툴 이름은 따로 더함)
const PRIVATE_WORDS = /yulgang|\bygs|unity|prefab|프리팹|offline-compile|오프라인 컴파일|assembly-csharp|csproj|\.controller|animator/i;
// 오류 덤프와 로컬 설정·시크릿 파일(.env, *.local.*, 키·인증서). 대상 쪽의 같은 이름 파일도 지우지 않음
const EXCLUDED_NAME = /\.stackdump$|^\.env(\..+)?$|\.local(\.|$)|\.(pem|key|pfx|p12)$/i;
// 설정 템플릿에서 값을 비울 키 이름 (notify.url 웹훅 주소는 따로 비움). 문자열·배열·객체 값 모두 비움
const SECRET_KEY = /token|secret|password|passwd|api[-_]?key|webhook|credential/i;
// 설정 템플릿에서 뺄 이 허브 전용 값 (없으면 서버 기본값: 분야는 상주 프로필, 화면 이름은 AgentHubPG)
const INSTANCE_SETTINGS = ['categories', 'appTitle'];
// 내보내기 대상 표시 파일: 이 파일이 있는 저장소에만 다시 내보냄 (대상 저장소에 함께 커밋, 내용은 고정)
const MARKER = '.agenthub-export';
const TARGET_OWNED = ['.git', 'README.md', '.gitignore', 'settings.example.json', MARKER, 'node_modules', 'data', 'workspaces', '.codegraph', 'web/dist'];

const fail = (message) => {
  console.error(`중단: ${message}`);
  process.exit(1);
};
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const under = (rel, list) => list.some((item) => rel === item || rel.startsWith(`${item}/`));

if (samePath(SRC, DST)) fail('대상 폴더가 허브 폴더와 같습니다');
if (!fs.existsSync(DST)) fail(`대상 폴더가 없습니다: ${DST} (GitHub 저장소를 먼저 clone 하세요)`);
// 미러 복사는 원본에 없는 대상 파일을 지우므로, 엉뚱한 폴더를 지정했을 때를 막는다:
// git 저장소이고, 표시 파일(MARKER)이 있거나 막 clone 한 상태(.git·README.md·.gitignore 만)여야 함
if (!fs.existsSync(path.join(DST, '.git'))) fail(`대상이 git 저장소가 아닙니다: ${DST}`);
const FRESH_CLONE = new Set(['.git', 'README.md', '.gitignore']);
const MARKER_TEXT = 'AgentHubPG export target (scripts/export-base.js)\n';
const markerFile = path.join(DST, MARKER);
// Windows 의 git(core.autocrlf)이 CRLF 로 체크아웃해도 같은 표시로 봄
const marked = fs.existsSync(markerFile) && fs.readFileSync(markerFile, 'utf8').replace(/\r\n/g, '\n') === MARKER_TEXT;
if (!marked && fs.readdirSync(DST).some((name) => !FRESH_CLONE.has(name))) {
  fail(`대상에 내보내기 표시 파일(${MARKER})이 없고 다른 파일이 있습니다: ${DST}. 배포용 저장소를 막 clone 한 폴더를 지정하세요`);
}
if (!marked) fs.writeFileSync(markerFile, MARKER_TEXT);

// ── 상주 프로필·툴 등록부 변환 ──
const teamOf = (text) => text.match(/^team:[ \t]*(.*)$/m)?.[1].trim() ?? '';
const privateTools = fs.existsSync(path.join(SRC, 'tools'))
  ? fs.readdirSync(path.join(SRC, 'tools'), { withFileTypes: true }).filter((entry) => entry.isDirectory() && !GENERIC_TOOLS.includes(entry.name)).map((entry) => entry.name)
  : [];
// 기억 절(## 기억 아래)의 목록 줄 중 원본 프로젝트 전용 줄을 빼고, 줄이 모두 빠진 ### 소제목도 지움
function cleanResident(text) {
  const lines = text.split('\n');
  const memoryAt = lines.findIndex((line) => line.trim() === '## 기억');
  if (memoryAt < 0) return text;
  const isPrivate = (line) => PRIVATE_WORDS.test(line) || privateTools.some((name) => line.includes(name));
  const kept = lines.slice(memoryAt + 1).filter((line) => !(line.startsWith('- ') && isPrivate(line)));
  const body = kept.filter((line, index) => !line.startsWith('### ') || kept.slice(index + 1).find((next) => next.startsWith('- ') || next.startsWith('### '))?.startsWith('- '));
  return [...lines.slice(0, memoryAt + 1), ...body].join('\n');
}
const residentIds = new Set();
// 대상에 없는 담당에 묶인 툴은 모든 작업 공용(*)으로
const portableTool = (tool) => (tool.category === '*' || residentIds.has(tool.category) ? tool : { ...tool, category: '*', project: '*' });
function cleanRegistry(text) {
  const registry = JSON.parse(text);
  registry.tools = (registry.tools ?? []).filter((tool) => GENERIC_TOOLS.includes(tool.name)).map(portableTool);
  return `${JSON.stringify(registry, null, 2)}\n`;
}
// 툴 폴더의 tool.json 도 같게 (툴 제작 작업이 다시 등록할 때 이 값을 읽음)
const cleanManifest = (text) => `${JSON.stringify(portableTool(JSON.parse(text)), null, 2)}\n`;

// 허브 쪽 복사 대상 파일 목록 (상대 경로 → { from, transform })
const sourceFiles = new Map();
const walkSource = (dir, relDir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (under(rel, EXCLUDED) || under(rel, TARGET_OWNED) || under(rel, PRIVATE) || PRIVATE_PATTERN.test(rel) || EXCLUDED_NAME.test(entry.name)) continue;
    if (rel.startsWith('tools/') && entry.isDirectory() && !GENERIC_TOOLS.includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSource(full, rel);
    else if (!entry.isFile()) continue;
    else if (rel.startsWith(RESIDENTS_DIR) && rel.endsWith('.md')) {
      // 허브 관리 작업 분야(hub- id)이면서 팀이 허브인 것만 (c-… 는 팀이 허브여도 다른 프로젝트 작업 분야)
      if (!entry.name.startsWith('hub-') || teamOf(fs.readFileSync(full, 'utf8')) !== BASE_TEAM) continue;
      residentIds.add(entry.name.slice(0, -3));
      sourceFiles.set(rel, { from: full, transform: cleanResident });
    } else sourceFiles.set(rel, { from: full, transform: rel === 'tools/registry.json' ? cleanRegistry : /^tools\/[^/]+\/tool\.json$/.test(rel) ? cleanManifest : null });
  }
};
walkSource(SRC, '');

let copied = 0;
let unchanged = 0;
for (const [rel, { from, transform }] of sourceFiles) {
  const to = path.join(DST, rel);
  const data = transform ? Buffer.from(transform(fs.readFileSync(from, 'utf8'))) : fs.readFileSync(from);
  if (fs.existsSync(to) && fs.readFileSync(to).equals(data)) {
    unchanged += 1;
    continue;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, data);
  copied += 1;
}

// 대상에만 남은 파일·빈 폴더 지우기 (대상 소유 항목은 그대로)
const removed = [];
const walkTarget = (dir, relDir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (under(rel, TARGET_OWNED) || EXCLUDED_NAME.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTarget(full, rel);
      if (!fs.readdirSync(full).length) fs.rmdirSync(full);
    } else if (!sourceFiles.has(rel)) {
      fs.rmSync(full, { force: true });
      removed.push(rel);
    }
  }
};
walkTarget(DST, '');

// 설정 템플릿: 시크릿·이 허브 전용 값을 지우고, 등록 프로젝트는 허브 폴더({{HUB_DIR}})만 남김
const settingsFile = path.join(SRC, 'data', 'settings.json');
let settingsNote = '허브 data/settings.json 이 없어 settings.example.json 을 만들지 않음';
if (fs.existsSync(settingsFile)) {
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  const hubProject = Object.entries(settings.projects ?? {}).find(([dir]) => samePath(dir, SRC))?.[1];
  settings.projectPaths = [HUB_DIR_TOKEN];
  settings.defaultProjectPath = HUB_DIR_TOKEN;
  settings.projects = hubProject ? { [HUB_DIR_TOKEN]: hubProject } : {};
  settings.prompts = [];
  for (const key of INSTANCE_SETTINGS) delete settings[key];
  if (settings.notify) settings.notify.url = '';
  const scrubbed = [];
  const scrub = (value, where) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (SECRET_KEY.test(key) && (typeof child === 'string' ? child : child && typeof child === 'object')) {
        value[key] = typeof child === 'string' ? '' : Array.isArray(child) ? [] : {};
        scrubbed.push(`${where}${key}`);
      } else scrub(child, `${where}${key}.`);
    }
  };
  scrub(settings, '');
  fs.writeFileSync(path.join(DST, 'settings.example.json'), `${JSON.stringify(settings, null, 2)}\n`);
  settingsNote = `settings.example.json 갱신 (알림 웹훅 주소${scrubbed.length ? `·${scrubbed.join(', ')}` : ''} 비움, 프로젝트는 허브 폴더 {{HUB_DIR}} 만)`;
}

console.log(`내보내기 완료: ${SRC} → ${DST}`);
console.log(`복사 ${copied}개, 그대로 ${unchanged}개, 삭제 ${removed.length}개${removed.length ? `: ${removed.slice(0, 20).join(', ')}${removed.length > 20 ? ' …' : ''}` : ''}`);
console.log(`상주 프로필 ${residentIds.size}개 (${[...residentIds].join(', ')}), 범용 툴 ${GENERIC_TOOLS.length}개`);
console.log(settingsNote);
console.log('GitHub 에 올리려면 대상 폴더에서 git add -A → git commit → git push 를 실행하세요');
