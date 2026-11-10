// 현재 브랜치의 커밋을 최신 원격(fetch 한 upstream) 위로 리베이스하는 전용 도구. 푸시는 하지 않음
// 사용: node scripts/git-rebase.js [--repo 경로] [--remote origin] [--onto 브랜치] [--autostash] [--rebase-merges] [--dry-run]
//   이어서: --continue (충돌 해결·git add 뒤) / --abort (리베이스 취소) / --restore --yes (백업 브랜치로 되돌림) / --status
// 흐름: 저장소·상태 점검 → git fetch → 기준 브랜치 결정(--onto > 추적 브랜치 > 원격/현재 브랜치 > 원격 기본 브랜치)
//       → 앞섬·뒤처짐 표시(--dry-run 이면 충돌 예상까지만) → 백업 브랜치 rebase-backup/<브랜치>-<시각> 생성 → git rebase
// 종료 코드: 0 성공·할 일 없음, 1 실패·충돌·중단 필요, 2 잘못된 인자
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const BACKUP_PREFIX = 'rebase-backup/';
const FLAGS = {
  value: ['--repo', '--remote', '--onto'],
  bool: ['--autostash', '--rebase-merges', '--dry-run', '--continue', '--abort', '--restore', '--status', '--yes', '--help'],
};

function parseArgs(argv) {
  const opts = { remote: 'origin' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (FLAGS.value.includes(arg)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) fail(`${arg} 뒤에 값이 필요합니다.`, 2);
      opts[arg.slice(2)] = argv[(i += 1)];
    } else if (FLAGS.bool.includes(arg)) {
      opts[arg.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = true;
    } else {
      fail(`알 수 없는 옵션: ${arg} (--help 로 사용법 확인)`, 2);
    }
  }
  const modes = ['continue', 'abort', 'restore', 'status'].filter((m) => opts[m]);
  if (modes.length > 1) fail(`--${modes.join('·--')} 은 함께 쓸 수 없습니다.`, 2);
  return opts;
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function usage() {
  console.log(`현재 브랜치의 커밋을 최신 원격 위로 리베이스합니다 (푸시는 하지 않음).

  node scripts/git-rebase.js                    fetch → 백업 브랜치 생성 → 리베이스
  node scripts/git-rebase.js --dry-run          fetch 후 앞섬·뒤처짐과 충돌 예상만 표시 (변경 없음)
  node scripts/git-rebase.js --autostash        커밋 안 한 변경을 자동으로 보관했다가 되돌려 놓음
  node scripts/git-rebase.js --continue         충돌 해결 후 git add 한 뒤 이어서 진행
  node scripts/git-rebase.js --abort            진행 중인 리베이스 취소 (시작 전 상태로)
  node scripts/git-rebase.js --restore --yes    가장 최근 백업 브랜치 시점으로 현재 브랜치를 되돌림 (reset --hard)
  node scripts/git-rebase.js --status           저장소 상태·백업 브랜치 목록

옵션: --repo <경로> (기본: 현재 폴더), --remote <이름> (기본 origin), --onto <브랜치> (기준 원격 브랜치, 예: main),
      --rebase-merges (병합 커밋 유지. 기본은 병합 커밋을 풀어 선형으로 만듦)`);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  usage();
  process.exit(0);
}

function runGit(cwd, args, { inherit = false } = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.error) fail(`git 을 실행하지 못했습니다: ${result.error.message}`);
  return {
    ok: result.status === 0,
    status: result.status,
    out: (result.stdout || '').trim(),
    err: (result.stderr || '').trim(),
  };
}

const startDir = path.resolve(opts.repo || process.cwd());
if (!fs.existsSync(startDir)) fail(`폴더가 없습니다: ${startDir}`, 2);
const top = runGit(startDir, ['rev-parse', '--show-toplevel']);
if (!top.ok) fail(`git 저장소가 아닙니다: ${startDir}\n저장소 폴더에서 실행하거나 --repo <저장소 경로> 를 지정하세요.`);
const repo = path.resolve(top.out);
const git = (args, o) => runGit(repo, args, o);

const gitDir = path.resolve(repo, git(['rev-parse', '--git-dir']).out);
const isRebasing = () => fs.existsSync(path.join(gitDir, 'rebase-merge')) || fs.existsSync(path.join(gitDir, 'rebase-apply'));
const rebaseInProgress = isRebasing();
const currentBranch = () => git(['symbolic-ref', '--quiet', '--short', 'HEAD']).out;
const conflictedFiles = () => git(['diff', '--name-only', '--diff-filter=U']).out.split('\n').filter(Boolean);
const isDirty = () => git(['status', '--porcelain', '--untracked-files=no']).out !== '';

function printConflictHelp() {
  const files = conflictedFiles();
  console.error(`\n충돌이 발생했습니다${files.length ? ` (${files.length}개 파일)` : ''}:`);
  for (const file of files) console.error(`  - ${file}`);
  console.error(`
※ 여기서 멈춥니다. 이 도구는 충돌을 자동으로 해결하지 않습니다. (AI 가 실행했다면 임의로 병합하지 말고 사용자에게 이 내용을 알린 뒤 지시를 기다릴 것)

해결 방법
  1. 위 파일의 충돌 표시(<<<<<<<, =======, >>>>>>>)를 고치고 저장
  2. git add <고친 파일>
  3. node scripts/git-rebase.js --continue
되돌리려면: node scripts/git-rebase.js --abort`);
}

function backupBranches(branch) {
  const escaped = branch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const pattern = new RegExp(`^${BACKUP_PREFIX.replace('/', '\\/')}${escaped}-\\d{8}-\\d{6}$`);
  return git(['for-each-ref', '--sort=-creatordate', '--format=%(refname:short)', `refs/heads/${BACKUP_PREFIX}*`])
    .out.split('\n').filter((name) => pattern.test(name));
}

function printCommits(title, range) {
  const lines = git(['log', '--oneline', '--no-decorate', '-n', '30', range]).out;
  const total = git(['rev-list', '--count', range]).out;
  console.log(`\n${title} (${total}개)`);
  if (lines) console.log(lines.split('\n').map((line) => `  ${line}`).join('\n'));
  if (Number(total) > 30) console.log(`  … 외 ${Number(total) - 30}개`);
}

function resolveUpstream(branch) {
  const exists = (ref) => git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).ok;
  if (opts.onto) {
    const ref = opts.onto.startsWith(`${opts.remote}/`) ? opts.onto : `${opts.remote}/${opts.onto}`;
    if (!exists(ref)) fail(`기준 브랜치를 찾지 못했습니다: ${ref}`);
    return { ref, reason: '--onto 지정' };
  }
  const tracking = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{upstream}`]);
  if (tracking.ok && exists(tracking.out)) return { ref: tracking.out, reason: '추적 브랜치' };
  if (exists(`${opts.remote}/${branch}`)) return { ref: `${opts.remote}/${branch}`, reason: '같은 이름의 원격 브랜치' };
  const head = git(['symbolic-ref', '--quiet', '--short', `refs/remotes/${opts.remote}/HEAD`]);
  if (head.ok && exists(head.out)) return { ref: head.out, reason: `${opts.remote} 의 기본 브랜치` };
  return fail(`기준 브랜치를 정하지 못했습니다. --onto <브랜치> 로 지정하세요. (예: --onto main)`);
}

function predictConflicts(upstream) {
  const result = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', upstream]);
  if (result.ok) return { known: true, files: [] };
  if (result.status !== 1) return { known: false, files: [] };
  // 첫 줄은 결과 트리 해시, 이어서 충돌 파일 이름들
  return { known: true, files: result.out.split('\n').slice(1).filter(Boolean) };
}

function showStatus() {
  const branch = currentBranch();
  console.log(`저장소: ${repo}`);
  console.log(`브랜치: ${branch || '(분리된 HEAD)'}${rebaseInProgress ? '  ※ 리베이스 진행 중' : ''}`);
  console.log(`커밋 안 한 변경: ${isDirty() ? '있음' : '없음'}`);
  if (rebaseInProgress) {
    const files = conflictedFiles();
    if (files.length) console.log(`충돌 파일:\n${files.map((f) => `  - ${f}`).join('\n')}`);
  }
  if (branch) {
    const backups = backupBranches(branch);
    console.log(`백업 브랜치: ${backups.length ? '' : '없음'}`);
    for (const name of backups.slice(0, 5)) console.log(`  - ${name}`);
  }
}

function runContinue() {
  if (!rebaseInProgress) fail('진행 중인 리베이스가 없습니다.');
  if (conflictedFiles().length) {
    printConflictHelp();
    fail('\n아직 충돌이 남아 있습니다. 해결하고 git add 한 뒤 다시 실행하세요.');
  }
  // 커밋 메시지 편집기를 열지 않고 기존 메시지 그대로 이어감
  const result = git(['-c', 'core.editor=true', 'rebase', '--continue'], { inherit: true });
  if (!result.ok) {
    if (isRebasing()) printConflictHelp();
    process.exit(1);
  }
  console.log('\n리베이스를 마쳤습니다. 결과를 확인한 뒤 필요하면 `git push --force-with-lease` 로 올리세요.');
}

function runRestore() {
  if (rebaseInProgress) fail('리베이스 진행 중입니다. 먼저 --continue 또는 --abort 를 하세요.');
  const branch = currentBranch();
  if (!branch) fail('분리된 HEAD 에서는 되돌릴 수 없습니다.');
  const [backup] = backupBranches(branch);
  if (!backup) fail(`${branch} 의 백업 브랜치가 없습니다.`);
  const target = git(['rev-parse', '--short', backup]).out;
  console.log(`${branch} 을(를) 백업 ${backup} (${target}) 시점으로 되돌립니다.`);
  if (isDirty()) fail('커밋 안 한 변경이 있어 되돌리지 않습니다. 커밋하거나 보관(git stash)한 뒤 다시 실행하세요.');
  if (!opts.yes) {
    console.log('이 작업은 현재 브랜치의 커밋을 되돌립니다(reset --hard). 진행하려면 --yes 를 붙이세요.');
    process.exit(1);
  }
  if (!git(['reset', '--hard', backup], { inherit: true }).ok) process.exit(1);
  console.log('되돌렸습니다.');
}

function runRebase() {
  if (rebaseInProgress) {
    showStatus();
    fail('\n이미 리베이스가 진행 중입니다. --continue 로 이어가거나 --abort 로 취소하세요.');
  }
  const branch = currentBranch();
  if (!branch) fail('분리된 HEAD 상태입니다. 브랜치로 이동(git switch <브랜치>)한 뒤 다시 실행하세요.');
  if (git(['ls-files', '--unmerged']).out) fail('병합되지 않은 파일이 있습니다. 먼저 해결하세요.');
  const dirty = isDirty();
  if (dirty && !opts.autostash) {
    fail('커밋 안 한 변경이 있습니다. 커밋하거나, --autostash 로 자동 보관 후 진행하세요.');
  }

  console.log(`저장소: ${repo}\n브랜치: ${branch}${dirty ? '  (커밋 안 한 변경 → 자동 보관)' : ''}`);
  console.log(`\n${opts.remote} 에서 최신 내용을 가져옵니다 (git fetch)…`);
  if (!git(['fetch', opts.remote, '--prune'], { inherit: true }).ok) fail('fetch 에 실패했습니다. 원격 이름·네트워크·인증을 확인하세요.');

  const { ref: upstream, reason } = resolveUpstream(branch);
  console.log(`\n기준: ${upstream} (${reason})`);
  const [ahead, behind] = git(['rev-list', '--left-right', '--count', `HEAD...${upstream}`]).out.split(/\s+/).map(Number);
  if (!(ahead >= 0 && behind >= 0)) fail('앞섬·뒤처짐을 계산하지 못했습니다.');
  console.log(`내 커밋 ${ahead}개 앞섬 · 원격 새 커밋 ${behind}개 뒤처짐`);
  if (ahead) printCommits('리베이스할 내 커밋', `${upstream}..HEAD`);
  if (behind) printCommits('가져올 최신 커밋', `HEAD..${upstream}`);

  if (!behind) {
    console.log('\n이미 최신입니다. 리베이스할 내용이 없습니다.');
    return;
  }
  if (ahead && git(['rev-list', '--merges', '--count', `${upstream}..HEAD`]).out !== '0' && !opts.rebaseMerges) {
    console.log('\n※ 내 커밋 중 병합 커밋이 있습니다. 기본 리베이스는 병합 커밋을 풀어 선형 이력으로 바꿉니다. 유지하려면 --rebase-merges.');
  }

  const prediction = ahead ? predictConflicts(upstream) : { known: true, files: [] };
  if (!prediction.known) {
    console.log('\n충돌 예상: 확인하지 못함 (git 2.38 이상이 필요하거나 공통 조상이 없음)');
  } else if (prediction.files.length) {
    console.log(`\n충돌 예상 파일 (${prediction.files.length}개, 병합 기준 추정이라 실제와 다를 수 있음):`);
    for (const file of prediction.files) console.log(`  - ${file}`);
  } else {
    console.log('\n충돌 예상: 없음');
  }

  if (opts.dryRun) {
    console.log('\n--dry-run 이라 여기서 멈춥니다. 저장소는 바뀌지 않았습니다 (fetch 제외).');
    return;
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const backup = `${BACKUP_PREFIX}${branch}-${stamp}`;
  const made = git(['branch', backup, 'HEAD']);
  if (!made.ok) fail(`백업 브랜치를 만들지 못했습니다: ${made.err}`);
  console.log(`\n백업 브랜치: ${backup}`);

  const args = ['rebase', ...(opts.autostash ? ['--autostash'] : []), ...(opts.rebaseMerges ? ['--rebase-merges'] : []), upstream];
  console.log(`git ${args.join(' ')}\n`);
  const result = git(args, { inherit: true });
  if (!result.ok) {
    if (isRebasing()) printConflictHelp();
    else console.error('\n리베이스가 시작되지 못했거나 실패했습니다. 위 git 메시지를 확인하세요.');
    console.error(`\n처음 상태로 복구: --abort (진행 중일 때) 또는 --restore --yes (백업 ${backup})`);
    process.exit(1);
  }

  console.log(`\n리베이스를 마쳤습니다. ${upstream} 위로 내 커밋 ${ahead}개를 올렸습니다.`);
  console.log(`문제가 있으면 \`node scripts/git-rebase.js --restore --yes\` 로 백업(${backup}) 시점으로 되돌릴 수 있습니다.`);
  if (ahead) console.log('이미 푸시한 브랜치면 이력이 바뀌었으므로 올릴 때 `git push --force-with-lease` 가 필요합니다 (이 도구는 푸시하지 않음).');
}

if (opts.status) showStatus();
else if (opts.continue) runContinue();
else if (opts.abort) {
  if (!rebaseInProgress) fail('진행 중인 리베이스가 없습니다.');
  if (!git(['rebase', '--abort'], { inherit: true }).ok) process.exit(1);
  console.log('리베이스를 취소하고 시작 전 상태로 돌아갔습니다.');
} else if (opts.restore) runRestore();
else runRebase();
