// 새로 clone 한 허브의 첫 설정. setup.bat 이 npm install 뒤에 부름
// data/settings.json 이 없으면 settings.example.json 으로 만든다: {{HUB_DIR}} 를 이 폴더 경로로 바꾸고,
// 이 PC 에 없는 프로젝트 폴더는 뺀다 (없는 폴더가 남아 있으면 설정 화면에서 저장이 거부됨). 이미 있으면 건드리지 않음
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HUB_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const EXAMPLE = path.join(HUB_DIR, 'settings.example.json');
const SETTINGS = path.join(HUB_DIR, 'data', 'settings.json');

if (fs.existsSync(SETTINGS)) {
  console.log(`설정 파일이 이미 있어 그대로 둡니다: ${SETTINGS}`);
  process.exit(0);
}
if (!fs.existsSync(EXAMPLE)) {
  console.log('settings.example.json 이 없어 기본 설정으로 시작합니다 (설정 화면에서 프로젝트 경로를 등록하세요)');
  process.exit(0);
}

const settings = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
const local = (dir) => (dir === '{{HUB_DIR}}' ? HUB_DIR : dir);
const exists = (dir) => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};
const projectPaths = (settings.projectPaths ?? []).map(local);
const missing = projectPaths.filter((dir) => !exists(dir));
settings.projectPaths = projectPaths.filter(exists);
settings.projects = Object.fromEntries(Object.entries(settings.projects ?? {}).map(([dir, project]) => [local(dir), project]).filter(([dir]) => exists(dir)));
const defaultPath = local(settings.defaultProjectPath);
settings.defaultProjectPath = settings.projectPaths.includes(defaultPath) ? defaultPath : (settings.projectPaths[0] ?? null);

fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
fs.writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
console.log(`설정 파일을 만들었습니다: ${SETTINGS}`);
console.log(`등록된 프로젝트: ${settings.projectPaths.join(', ') || '없음'}`);
if (missing.length) console.log(`이 PC 에 없어 뺀 프로젝트 폴더: ${missing.join(', ')} (설정 화면에서 다시 등록하세요)`);
