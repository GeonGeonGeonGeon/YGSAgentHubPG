import fs from 'node:fs';
import path from 'node:path';
import { checkClis } from './health.js';

// 서버 시작 때 Claude Code·Codex CLI 가 npm 최신 버전인지 하루 한 번까지 확인
// 결과는 data/update-check.json 에 남겨 같은 날 재시작하면 다시 조회하지 않고 저장된 결과를 씀
const PACKAGES = {
  claude: { label: 'Claude Code', npm: '@anthropic-ai/claude-code', command: 'claude update' },
  codex: { label: 'Codex CLI', npm: '@openai/codex', command: 'npm install -g @openai/codex@latest' },
};
const REGISTRY_TIMEOUT_MS = 10_000;

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// "2.0.14 (Claude Code)", "codex-cli 0.46.0" 에서 버전만 추출
function parseVersion(text) {
  return String(text ?? '').match(/\d+\.\d+\.\d+(?:-[\w.]+)?/)?.[0] ?? null;
}

// 숫자 부분(major.minor.patch)만 비교. 사전 배포 꼬리표는 무시
function isOlder(installed, latest) {
  const a = installed.split(/[.-]/).slice(0, 3).map(Number);
  const b = latest.split(/[.-]/).slice(0, 3).map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index];
  }
  return false;
}

async function latestVersion(npmName) {
  const response = await fetch(`https://registry.npmjs.org/${npmName}/latest`, { signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`npm 레지스트리 응답 ${response.status}`);
  return (await response.json()).version;
}

export function readUpdateCheck(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'update-check.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function runCheck() {
  const clis = await checkClis();
  const tools = await Promise.all(clis.map(async (cli) => {
    const info = PACKAGES[cli.id];
    const installed = cli.available ? parseVersion(cli.version) : null;
    if (!info || !installed) return { id: cli.id, label: info?.label ?? cli.id, installed, error: cli.error ?? '설치 버전을 읽지 못함' };
    try {
      const latest = await latestVersion(info.npm);
      return { id: cli.id, label: info.label, installed, latest, outdated: isOlder(installed, latest), command: info.command };
    } catch (error) {
      return { id: cli.id, label: info.label, installed, error: error.message };
    }
  }));
  return { date: localDate(), checkedAt: new Date().toISOString(), tools };
}

// 오늘 이미 (조회에 성공한) 확인 결과가 있으면 그대로 반환. 모두 실패했으면 다음 시작 때 다시 시도하도록 저장하지 않음
export async function checkUpdatesDaily(dataDir) {
  const previous = readUpdateCheck(dataDir);
  if (previous?.date === localDate()) return previous;
  const result = await runCheck();
  if (result.tools.some((tool) => tool.latest)) {
    fs.writeFileSync(path.join(dataDir, 'update-check.json'), `${JSON.stringify(result, null, 2)}\n`);
  }
  return result;
}
