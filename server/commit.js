import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withCommitPrefix } from '../shared/commit-style.js';
import { FALLBACK_IDENTITY, git } from './worktree.js';

// 변경 파일 탭의 '선택 커밋': 작업에서 AI 가 고친 파일만 골라 커밋 (다른 파일의 변경·스테이징은 그대로 둠)
// 경로는 항상 --literal-pathspecs 로 넘겨 [ * 같은 글자가 와일드카드로 해석되지 않게 함

const literal = (args) => ['--literal-pathspecs', ...args];
const toSlash = (value) => value.replace(/\\/g, '/');

async function repoOf(cwd) {
  let root;
  try {
    root = toSlash((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
  } catch {
    return null;
  }
  const branch = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim();
  return { root, branch: branch === 'HEAD' ? '(분리된 HEAD)' : branch };
}

// 저장소 기준 상대 경로. 저장소 밖이면 null
function relativeToRoot(root, cwd, filePath) {
  const relative = path.relative(root, path.resolve(cwd, filePath));
  return !relative || relative.startsWith('..') || path.isAbsolute(relative) ? null : toSlash(relative);
}

// 변경이 있는 경로만 { 경로: XY 코드 } 로 돌려줌 (변경 없음·무시된 파일은 빠짐)
async function statusOf(root, relPaths) {
  const states = new Map();
  if (!relPaths.length) return states;
  const output = await git(root, literal(['status', '--porcelain', '-z', '--untracked-files=all', '--', ...relPaths]));
  const entries = output.split('\0');
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    states.set(entry.slice(3).toLowerCase(), code);
    if (code[0] === 'R' || code[0] === 'C') index++; // 이름 바꾸기는 원래 경로가 다음 항목으로 따라옴
  }
  return states;
}

function stateName(code) {
  if (!code) return 'clean';
  if (code === '??' || code.includes('A')) return 'new';
  if (code.includes('D')) return 'deleted';
  return 'changed';
}

const RECENT_SUBJECTS = 30;

// 변경 목록의 파일마다 git 상태를 붙임. 저장소가 아니면 null
// repoDir: 저장소를 찾을 폴더 (작업 폴더가 저장소 루트의 위쪽일 때 '프로젝트 설정'의 Git 커밋 경로). 파일 경로는 계속 cwd 기준
// subjects: 최근 커밋 제목(병합 제외, 새 것부터). 커밋 메시지 초안을 같은 형식으로 만드는 데 씀 (shared/commit-style.js)
export async function gitStates(cwd, files, repoDir = cwd) {
  const repo = await repoOf(repoDir);
  if (!repo) return null;
  const rels = files.map((file) => relativeToRoot(repo.root, cwd, file.path));
  const [states, log] = await Promise.all([
    statusOf(repo.root, rels.filter(Boolean)),
    // 커밋이 없는 새 저장소면 실패하므로 빈 목록
    git(repo.root, ['log', '-n', String(RECENT_SUBJECTS), '--no-merges', '--format=%s']).catch(() => ''),
  ]);
  return {
    branch: repo.branch,
    root: repo.root,
    subjects: log.split('\n').map((line) => line.trim()).filter(Boolean),
    files: files.map((file, index) => (rels[index] ? stateName(states.get(rels[index].toLowerCase())) : 'outside')),
  };
}

// Unity 는 파일마다 .meta 를 만들고, 새 폴더에도 폴더 .meta 가 생김 → 같이 커밋해야 참조가 깨지지 않음
function metaCandidates(rel) {
  const candidates = [{ rel: `${rel}.meta`, onlyNew: false }];
  const parts = rel.split('/');
  for (let length = parts.length - 1; length >= 1; length--) candidates.push({ rel: `${parts.slice(0, length).join('/')}.meta`, onlyNew: true });
  return candidates;
}

// ── 부분 커밋: 파일 안에서 고른 줄만 커밋 (소스트리의 줄 단위 스테이징처럼) ──
// diff 는 latin1(바이트 그대로)로 받아 패치를 다시 만들 때 인코딩이 깨지지 않게 하고, 화면에 보낼 때만 utf8 로 풂
// 조각(hunk) id = 순번 + 원문 해시. 고른 뒤 파일이 바뀌면 id 가 안 맞아 커밋을 거부함
const DIFF_ARGS = ['-c', 'diff.noprefix=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '-U3', '--src-prefix=a/', '--dst-prefix=b/', 'HEAD'];
const HUNK_HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const decode = (raw) => Buffer.from(raw, 'latin1').toString('utf8');

const rawDiff = (root, rel) => git(root, literal([...DIFF_ARGS, '--', rel]), { encoding: 'latin1' });

// { header: [줄], hunks: [{ id, oldStart, newStart, head, body: [원문 줄] }] }. 바이너리·권한만 바뀐 파일은 hunks 가 빔
function parseDiff(output) {
  const lines = output.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const header = [];
  const hunks = [];
  let index = 0;
  while (index < lines.length && !lines[index].startsWith('@@')) header.push(lines[index++]);
  while (index < lines.length) {
    const match = HUNK_HEAD.exec(lines[index]);
    if (!match) throw new Error('diff 를 해석하지 못함');
    const head = lines[index++];
    let oldLeft = match[2] === undefined ? 1 : Number(match[2]);
    let newLeft = match[4] === undefined ? 1 : Number(match[4]);
    const body = [];
    // 줄 수만큼 읽음 ('\ No newline at end of file' 은 앞 줄에 붙은 표시)
    while (index < lines.length && (oldLeft > 0 || newLeft > 0 || lines[index].startsWith('\\'))) {
      const line = lines[index++];
      if (line.startsWith('\\')) { body.push(line); continue; }
      const sign = line[0] === '+' || line[0] === '-' ? line[0] : ' ';
      body.push(sign === ' ' ? ` ${line.slice(1)}` : line); // diff.suppressBlankEmpty 의 빈 문맥 줄
      if (sign !== '+') oldLeft--;
      if (sign !== '-') newLeft--;
    }
    const hash = crypto.createHash('sha1').update([head, ...body].join('\n'), 'latin1').digest('hex').slice(0, 12);
    hunks.push({ id: `${hunks.length}:${hash}`, oldStart: Number(match[1]), newStart: Number(match[3]), head, body });
  }
  return { header, hunks };
}

// 부분 커밋할 파일의 조각 목록 [{ id, head, lines: [{ sign, text, old, new, mine? }] }]. 수정된(추적 중인) 텍스트 파일만
// isMine(줄): 바뀐 줄(+/-)이 이 작업의 수정으로 보이는지 (index.js 가 작업 기준 blame 으로 판단)
export async function fileHunks(cwd, filePath, repoDir = cwd, { isMine } = {}) {
  const repo = await repoOf(repoDir);
  if (!repo) throw new Error('git 저장소가 아님');
  const rel = relativeToRoot(repo.root, cwd, filePath);
  if (!rel) throw new Error('저장소 밖의 파일');
  const code = (await statusOf(repo.root, [rel])).get(rel.toLowerCase());
  if (!code) throw new Error('git 에 바뀐 내용이 없음 (이미 커밋했거나 되돌림)');
  if (stateName(code) !== 'changed') throw new Error('새 파일·지운 파일은 줄을 고를 수 없음 (파일 전체로 커밋)');
  const { hunks } = parseDiff(await rawDiff(repo.root, rel));
  if (!hunks.length) throw new Error('줄 단위 변경이 없음 (바이너리이거나 권한만 바뀜)');
  return hunks.map((hunk) => {
    let oldNo = hunk.oldStart;
    let newNo = hunk.newStart;
    const lines = hunk.body.map((raw) => {
      const sign = raw[0];
      const text = decode(raw.slice(1)).replace(/\r$/, '');
      if (sign === '\\') return { sign, text };
      const line = { sign, text, old: sign === '+' ? null : oldNo, new: sign === '-' ? null : newNo };
      if (sign !== '+') oldNo++;
      if (sign !== '-') newNo++;
      if (sign !== ' ' && isMine) line.mine = Boolean(isMine(line));
      return line;
    });
    return { id: hunk.id, head: decode(hunk.head), lines };
  });
}

// 고른 줄만 남긴 조각: 안 고른 '+' 줄은 빼고 '-' 줄은 문맥으로 되돌림. 남은 변경이 없으면 null
// delta: 앞에서 적용한 조각들이 늘린 줄 수 (새 쪽 시작 줄 계산용, git apply 는 옛 쪽 기준으로 찾음)
function partialHunk(hunk, picked, delta) {
  const body = [];
  let oldCount = 0;
  let newCount = 0;
  let changes = 0;
  let keptPrevious = true;
  hunk.body.forEach((line, index) => {
    const sign = line[0];
    if (sign === '\\') {
      if (keptPrevious) body.push(line);
      return;
    }
    if (sign === '+' && !picked.has(index)) {
      keptPrevious = false;
      return;
    }
    keptPrevious = true;
    const kept = sign === '-' && !picked.has(index) ? ` ${line.slice(1)}` : line;
    body.push(kept);
    if (kept[0] !== '+') oldCount++;
    if (kept[0] !== '-') newCount++;
    if (kept[0] !== ' ') changes++;
  });
  if (!changes) return null;
  const newStart = hunk.oldStart + delta + (oldCount === 0 ? 1 : 0);
  return { text: [`@@ -${hunk.oldStart},${oldCount} +${newStart},${newCount} @@`, ...body].join('\n'), delta: newCount - oldCount };
}

// picks: [{ id, lines: [조각 안 줄 번호] }] → 고른 줄만 담은 패치(latin1 글) 또는 null
async function partialPatch(root, rel, picks) {
  const { header, hunks } = parseDiff(await rawDiff(root, rel));
  const byId = new Map(picks.map((pick) => [pick.id, new Set(pick.lines)]));
  if ([...byId.keys()].some((id) => !hunks.some((hunk) => hunk.id === id))) throw new Error(`${rel}: 줄을 고른 뒤 파일이 바뀜. 줄 고르기를 다시 여세요`);
  const texts = [];
  let delta = 0;
  for (const hunk of hunks) {
    const picked = byId.get(hunk.id);
    const part = picked && partialHunk(hunk, picked, delta);
    if (!part) continue;
    texts.push(part.text);
    delta += part.delta;
  }
  return texts.length ? `${[...header, ...texts].join('\n')}\n` : null;
}

// 사용자 git 이름·이메일 설정이 없을 때만 기본 서명으로 다시 시도 (훅 실패 등은 그대로 알림)
async function runCommit(root, args, options) {
  try {
    await git(root, args, options);
  } catch (error) {
    if (!/user\.(name|email)|identity|ident/i.test(error.message)) throw error;
    await git(root, [...FALLBACK_IDENTITY, ...args], options);
  }
}

// 같은 저장소의 커밋은 한 번에 하나씩 (HEAD·인덱스 잠금 충돌 방지, 이 서버 안에서만 보장)
const repoLocks = new Map();
function withRepoLock(root, task) {
  const key = root.toLowerCase();
  const run = (repoLocks.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
  repoLocks.set(key, run);
  return run.finally(() => {
    if (repoLocks.get(key) === run) repoLocks.delete(key);
  });
}

// 병합·체리픽·되돌리기·리베이스 진행 중이면 부분 커밋이 그 상태를 무시한 일반 커밋이 되므로 막음
const IN_PROGRESS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'];

// 진짜 인덱스를 복사한 임시 인덱스를 read-tree 로 HEAD 와 같게 하고(stat 정보는 남아 큰 저장소도 빠름, reset 과 달리 MERGE_HEAD 등을 건드리지 않음)
// 통째 파일은 add, 부분 파일은 고른 줄 패치를 apply --cached 해 커밋. 다른 파일의 스테이징은 섞이지 않음
// 커밋 뒤 진짜 인덱스는 커밋에 든 경로(훅이 추가한 것 포함)만 새 HEAD 로 맞춤 → 안 고른 줄은 작업 폴더의 남은 변경으로 보임
async function commitParts(root, wholePaths, partial, message) {
  const states = (await git(root, ['rev-parse', ...IN_PROGRESS.flatMap((name) => ['--git-path', name])])).split('\n').map((line) => line.trim()).filter(Boolean);
  if (states.some((state) => fs.existsSync(path.resolve(root, state)))) throw new Error('병합·체리픽·리베이스 진행 중에는 줄 골라 커밋할 수 없음 (끝내거나 취소한 뒤 다시)');
  const head = (await git(root, ['rev-parse', 'HEAD'])).trim();
  const indexPath = path.resolve(root, (await git(root, ['rev-parse', '--git-path', 'index'])).trim());
  const temp = path.join(os.tmpdir(), `agenthub-index-${process.pid}-${Date.now()}`);
  const env = { ...process.env, GIT_INDEX_FILE: temp };
  const committed = [];
  try {
    if (fs.existsSync(indexPath)) fs.copyFileSync(indexPath, temp);
    await git(root, ['read-tree', '--reset', 'HEAD'], { env });
    if (wholePaths.length) await git(root, literal(['add', '-A', '--', ...wholePaths]), { env });
    for (const { rel, picks } of partial) {
      const patch = await partialPatch(root, rel, picks);
      if (!patch) continue;
      fs.writeFileSync(`${temp}.patch`, patch, 'latin1');
      await git(root, ['apply', '--cached', '--whitespace=nowarn', `${temp}.patch`], { env });
      committed.push(rel);
    }
    if (!(await git(root, ['diff', '--cached', '--name-only'], { env })).trim()) throw new Error('고른 줄이 없어 커밋할 변경이 없음');
    // 그사이 밖에서 커밋했으면 이 커밋이 그 변경을 되돌리게 되므로 멈춤
    if ((await git(root, ['rev-parse', 'HEAD'])).trim() !== head) throw new Error('준비하는 사이 다른 커밋이 생김. 다시 시도하세요');
    await runCommit(root, ['commit', '-m', message], { env });
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmSync(`${temp}.patch`, { force: true });
  }
  // 여기부터는 이미 커밋됨: 실패해도 오류로 돌려주지 않고 경고로 알림
  let treePaths = [...wholePaths, ...committed];
  let indexWarning = '';
  try {
    treePaths = (await git(root, ['diff-tree', '-r', '--no-commit-id', '--name-only', '-z', 'HEAD'])).split('\0').filter(Boolean);
    await git(root, literal(['reset', '-q', '--', ...treePaths]));
  } catch (error) {
    indexWarning = `커밋은 됐지만 스테이징 정리에 실패함 (git reset -- <커밋한 파일> 로 직접 정리): ${error.message}`;
  }
  const ours = new Set([...wholePaths, ...committed].map((rel) => rel.toLowerCase()));
  return { committed, extraFiles: treePaths.filter((rel) => !ours.has(rel.toLowerCase())), indexWarning };
}

// files: [{ path }] (변경 목록의 표시 경로). 커밋한 파일·.meta·건너뛴 파일을 돌려줌
// parts: { 소문자 표시 경로: [{ id, lines }] } 가 있는 파일은 고른 줄만 커밋 (partialFiles)
export async function commitFiles(cwd, files, message, repoDir = cwd, parts = {}) {
  const repo = await repoOf(repoDir);
  if (!repo) throw new Error('git 저장소가 아니라 커밋할 수 없음');
  return withRepoLock(repo.root, () => commitInRepo(repo, cwd, files, withCommitPrefix(message), parts));
}

async function commitInRepo(repo, cwd, files, message, parts) {
  const entries = files.map((file) => ({ file, rel: relativeToRoot(repo.root, cwd, file.path) }));
  const inside = entries.filter((entry) => entry.rel);
  const metas = new Map();
  for (const { rel } of inside) for (const candidate of metaCandidates(rel)) metas.set(candidate.rel.toLowerCase(), candidate);
  const states = await statusOf(repo.root, [...inside.map((entry) => entry.rel), ...[...metas.values()].map((meta) => meta.rel)]);

  const toCommit = inside.filter((entry) => states.has(entry.rel.toLowerCase()));
  const metaPaths = [...metas.values()].filter((meta) => {
    const code = states.get(meta.rel.toLowerCase());
    return code && (!meta.onlyNew || code === '??');
  }).map((meta) => meta.rel);
  if (!toCommit.length) throw new Error('커밋할 변경이 없음 (이미 커밋했거나 원래대로 되돌린 파일)');

  const partial = toCommit.filter((entry) => parts[entry.file.path.toLowerCase()]);
  let committed = toCommit;
  let extra = { extraFiles: [], indexWarning: '' };
  if (partial.length) {
    const whole = toCommit.filter((entry) => !partial.includes(entry));
    const done = await commitParts(repo.root, [...whole.map((entry) => entry.rel), ...metaPaths], partial.map((entry) => ({ rel: entry.rel, picks: parts[entry.file.path.toLowerCase()] })), message);
    committed = [...whole, ...partial.filter((entry) => done.committed.includes(entry.rel))];
    extra = done;
  } else {
    const paths = [...toCommit.map((entry) => entry.rel), ...metaPaths];
    await git(repo.root, literal(['add', '-A', '--', ...paths]));
    // -- 경로를 주면 이미 스테이징된 다른 파일은 이 커밋에 들어가지 않음
    await runCommit(repo.root, literal(['commit', '-m', message, '--', ...paths]));
  }
  const hash = (await git(repo.root, ['rev-parse', '--short', 'HEAD'])).trim();
  return {
    hash,
    branch: repo.branch,
    files: committed.map((entry) => entry.file.path),
    partialFiles: partial.filter((entry) => committed.includes(entry)).map((entry) => entry.file.path),
    metaFiles: metaPaths,
    // 줄 고르기 커밋에서 훅이 더한 파일 (저장소 기준 경로), 커밋 뒤 스테이징 정리 실패 경고
    extraFiles: extra.extraFiles,
    indexWarning: extra.indexWarning,
    skipped: entries.filter((entry) => !entry.rel || !states.has(entry.rel.toLowerCase())).map((entry) => entry.file.path),
  };
}
