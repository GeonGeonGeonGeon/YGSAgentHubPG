// 허브 폴더를 옆 폴더 YGSAgentHubPG 로 옮기는 일회성 스크립트 (원본은 지우지 않고 남김)
// 서버 중지 → 복사 → data 의 옛 경로 치환 → Claude·Codex 설정·바탕화면 바로가기 갱신 → 색인 갱신 → 새 폴더에서 서버 시작
// 실행: 허브 화면이 아닌 별도 명령 프롬프트에서  node C:\Users\Admin\Documents\AgentHubPG\scripts\move-hub.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const DST = path.join(path.dirname(SRC), 'YGSAgentHubPG');
const HOME = os.homedir();
const PORT = 4317;

const step = (message) => console.log(`\n== ${message}`);
const fail = (message) => {
  console.error(`\n중단: ${message}`);
  process.exit(1);
};
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', windowsHide: true, ...options });
const powershell = (script, env = {}) => run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { ...process.env, ...env } });
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Documents\AgentHubPG"·"Documents\\AgentHubPG"·"Documents/AgentHubPG"·"Documents-AgentHubPG"(Claude 폴더 이름) 모두 새 이름으로
const OLD_NAME = path.basename(SRC);
const NEW_NAME = path.basename(DST);
const OLD_PATH_RE = new RegExp(`(${escapeRe(path.basename(path.dirname(SRC)))}(?:[\\\\/]+|-))(${escapeRe(OLD_NAME)})(?![A-Za-z0-9_])`, 'gi');
const renamePaths = (text) => text.replace(OLD_PATH_RE, (_, head, name) => head + (name === name.toLowerCase() ? NEW_NAME.toLowerCase() : NEW_NAME));

if (fs.existsSync(DST) && fs.readdirSync(DST).some((name) => name !== '.git')) fail(`${DST} 에 .git 말고 다른 파일이 있습니다. .git 만 남기고 비운 뒤 다시 실행하세요`);

step(`서버 중지 (포트 ${PORT})`);
const listening = () => powershell(`if (Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }`).status === 0;
powershell(`Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`);
if (listening()) fail('서버를 멈추지 못했습니다. stop-hidden.vbs 나 서버 창을 닫고 다시 실행하세요');
// 원본 폴더의 코드그래프 데몬도 멈춰 색인 DB 를 쓰는 중에 복사하지 않게 함
for (const file of ['daemon.pid', 'writer.pid']) {
  const pid = Number.parseInt(fs.existsSync(path.join(SRC, '.codegraph', file)) ? fs.readFileSync(path.join(SRC, '.codegraph', file), 'utf8') : '', 10);
  if (pid > 0) run('taskkill', ['/PID', String(pid), '/T', '/F']);
}

step(`복사 ${SRC} → ${DST}`);
const copy = run('robocopy', [SRC, DST, '/E', '/R:1', '/W:1', '/NFL', '/NDL', '/NP', '/XF', 'daemon.pid', 'writer.pid'], { stdio: 'inherit' });
if (copy.status === null || copy.status >= 8) fail(`robocopy 실패 (종료 코드 ${copy.status})`);

step('data 안의 옛 폴더 경로 치환');
let changedFiles = 0;
const rewriteDir = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) rewriteDir(file);
    else if (/\.jsonl?$/i.test(entry.name)) {
      const text = fs.readFileSync(file, 'utf8');
      const next = renamePaths(text);
      if (next !== text) {
        fs.writeFileSync(file, next);
        changedFiles += 1;
      }
    }
  }
};
if (fs.existsSync(path.join(DST, 'data'))) rewriteDir(path.join(DST, 'data'));
console.log(`${changedFiles}개 파일 고침`);

step('Claude 대화 기록·메모리 폴더 복사 (~/.claude/projects)');
const claudeSlug = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');
const oldProject = path.join(HOME, '.claude', 'projects', claudeSlug(SRC));
const newProject = path.join(HOME, '.claude', 'projects', claudeSlug(DST));
if (fs.existsSync(oldProject)) {
  fs.cpSync(oldProject, newProject, { recursive: true, force: false });
  console.log(newProject);
} else console.log('없음 (건너뜀)');

step('~/.claude.json 프로젝트 항목 복사');
const claudeJson = path.join(HOME, '.claude.json');
const projectKey = (dir) => dir.replace(/\\/g, '/');
if (fs.existsSync(claudeJson)) {
  const config = JSON.parse(fs.readFileSync(claudeJson, 'utf8'));
  if (config.projects?.[projectKey(SRC)] && !config.projects[projectKey(DST)]) {
    fs.copyFileSync(claudeJson, `${claudeJson}.bak-move-hub`);
    config.projects[projectKey(DST)] = config.projects[projectKey(SRC)];
    fs.writeFileSync(`${claudeJson}.tmp-move-hub`, JSON.stringify(config, null, 2));
    fs.renameSync(`${claudeJson}.tmp-move-hub`, claudeJson);
    console.log(`추가함 (백업 ${claudeJson}.bak-move-hub)`);
  } else console.log('이미 있거나 옛 항목 없음 (건너뜀)');
}

step('Codex 신뢰 폴더 추가 (~/.codex/config.toml)');
const codexToml = path.join(HOME, '.codex', 'config.toml');
const trustHeader = `[projects.${JSON.stringify(DST)}]`;
if (fs.existsSync(codexToml) && !fs.readFileSync(codexToml, 'utf8').includes(trustHeader)) {
  fs.appendFileSync(codexToml, `\n${trustHeader}\ntrust_level = "trusted"\n`);
  console.log('추가함');
} else console.log('이미 있거나 파일 없음 (건너뜀)');

step('바탕화면 바로가기 대상 변경');
const shortcut = powershell(
  "$desktop = [Environment]::GetFolderPath('Desktop'); $shell = New-Object -ComObject WScript.Shell; $re = [regex]::Escape($env:MOVE_SRC); " +
    "Get-ChildItem -LiteralPath $desktop -Filter *.lnk | ForEach-Object { $s = $shell.CreateShortcut($_.FullName); " +
    "if ($s.TargetPath -imatch \"^$re(\\\\|$)\") { $s.TargetPath = $s.TargetPath -ireplace \"^$re\", $env:MOVE_DST; $s.WorkingDirectory = $s.WorkingDirectory -ireplace \"^$re\", $env:MOVE_DST; $s.IconLocation = $s.IconLocation -ireplace \"^$re\", $env:MOVE_DST; $s.Save(); $_.Name } }",
  { MOVE_SRC: SRC, MOVE_DST: DST },
);
console.log(shortcut.stdout.trim() || '대상 바로가기 없음');

step('코드그래프 색인 갱신');
const sync = run('cmd', ['/c', 'codegraph', 'sync', DST], { stdio: 'inherit' });
if (sync.status !== 0) console.log(`codegraph sync 실패 (코드 ${sync.status}). 새 폴더에서 codegraph index 를 직접 실행하세요`);

step('새 폴더에서 서버 시작');
spawn('cmd.exe', ['/c', `start "${NEW_NAME}" "${path.join(DST, 'start.bat')}"`], { cwd: DST, detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
// npm start 가 화면을 빌드한 뒤 서버를 띄우므로 최대 3분 기다림
const deadline = Date.now() + 180_000;
while (!listening() && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
if (!listening()) fail(`새 서버가 3분 안에 포트 ${PORT} 에서 뜨지 않았습니다. 열린 ${NEW_NAME} 창의 오류를 확인하세요 (옛 폴더는 그대로 있어 옛 start.bat 으로 되돌릴 수 있음)`);
console.log(`\n완료. 새 서버가 http://127.0.0.1:${PORT} 에서 실행 중입니다. 화면이 정상인지 확인한 뒤 옛 폴더 ${SRC} 와 ${oldProject} 를 직접 지우세요.`);
