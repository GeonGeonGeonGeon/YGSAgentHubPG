#!/usr/bin/env node
// 주간보고 HTML 에 기간 내 커밋 해시가 전부 들어갔는지 git log 와 대조한다.
// 사용: node run.js --repo <레포> --html <HTML> [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--author 패턴|all] [--all] [--json]
// 종료 코드: 0 누락·중복·건수 불일치 없음, 1 불일치 있음, 2 입력·git 오류
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const USAGE = 'node run.js --repo <레포> --html <HTML> [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--author 패턴|all] [--all] [--json]';

function fail(message) {
  console.error(`오류: ${message}\n사용: ${USAGE}`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { all: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') opts.all = true;
    else if (a === '--json') opts.json = true;
    else if (['--repo', '--html', '--since', '--until', '--author'].includes(a)) {
      if (i + 1 >= argv.length) fail(`${a} 값이 없습니다`);
      opts[a.slice(2)] = argv[++i];
    } else fail(`알 수 없는 인자 ${a}`);
  }
  return opts;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function git(repo, args) {
  const safe = path.resolve(repo).replace(/\\/g, '/');
  return execFileSync('git', ['-c', `safe.directory=${safe}`, '-c', 'i18n.logOutputEncoding=UTF-8', '-C', repo, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.repo) fail('--repo 가 필요합니다');
  if (!opts.html) fail('--html 이 필요합니다');
  if (!fs.existsSync(opts.repo)) fail(`레포 폴더가 없습니다: ${opts.repo}`);
  if (!fs.existsSync(opts.html)) fail(`HTML 파일이 없습니다: ${opts.html}`);
  const html = fs.readFileSync(opts.html, 'utf8');
  const htmlSavedAt = fs.statSync(opts.html).mtimeMs;

  // 기간을 안 주면 HTML 의 "YYYY-MM-DD ~ YYYY-MM-DD" 를 쓴다
  const range = html.match(/(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/);
  const since = opts.since || (range && range[1]);
  const until = opts.until || (range && range[2]);
  if (!since || !until) fail('기간을 HTML 에서 찾지 못했습니다. --since·--until 을 주세요');
  if (!DATE_RE.test(since) || !DATE_RE.test(until)) fail('날짜는 YYYY-MM-DD 형식이어야 합니다');
  if (since > until) fail('--since 가 --until 보다 늦습니다');

  let author = opts.author;
  try {
    git(opts.repo, ['rev-parse', '--git-dir']);
    if (author === undefined) author = git(opts.repo, ['config', 'user.email']).trim();
  } catch (err) {
    if (author === undefined && err.status === 1) author = ''; // user.email 미설정
    else fail(`git 레포가 아닙니다: ${opts.repo} (${String(err.stderr || err.message).trim()})`);
  }
  if (author === 'all') author = '';

  const logArgs = ['log', '--no-merges', `--since=${since} 00:00:00`, `--until=${until} 23:59:59`,
    // --since/--until 는 커밋일(로컬 시간대) 기준이라 날짜 집계도 같은 커밋일로 맞춘다
    '--date=format-local:%Y-%m-%d', '--format=%H%x09%cd%x09%ct%x09%s'];
  if (opts.all) logArgs.push('--all');
  if (author) logArgs.push(`--author=${author}`);
  let out;
  try { out = git(opts.repo, logArgs); } catch (err) { fail(`git log 실패: ${String(err.stderr || err.message).trim()}`); }
  const commits = out.split('\n').filter(Boolean).map((line) => {
    const [hash, date, ct, ...rest] = line.split('\t');
    return { hash, date, committedAt: Number(ct) * 1000, subject: rest.join('\t') };
  });

  // HTML 안의 7~40자 16진 토큰 (앞뒤가 영숫자가 아닌 것)
  const tokens = [];
  for (const m of html.matchAll(/(?<![0-9A-Za-z])[0-9a-f]{7,40}(?![0-9A-Za-z])/g)) tokens.push(m[0]);
  const used = new Set();
  const missing = [];
  const duplicated = [];
  const byDate = {};
  for (const c of commits) {
    let n = 0;
    tokens.forEach((t, i) => { if (c.hash.startsWith(t)) { n++; used.add(i); } });
    const d = (byDate[c.date] ||= { git: 0, html: 0 });
    d.git++;
    if (n) d.html++;
    if (!n) missing.push({ ...c, afterHtml: c.committedAt > htmlSavedAt }); // 리포트 저장 뒤에 생긴 커밋
    else if (n > 1) duplicated.push({ ...c, count: n });
  }
  // 기간 커밋과 맞지 않는 해시 모양 토큰 (숫자만 있는 건 날짜·수치일 수 있어 제외)
  const unknown = [...new Set(tokens.filter((t, i) => !used.has(i) && /[a-f]/.test(t)))];

  const chip = html.match(/커밋\s*(?:<[^>]+>\s*)*(\d+)\s*(?:<\/[^>]+>\s*)*건/);
  const htmlCount = chip ? Number(chip[1]) : null;
  const countMismatch = htmlCount !== null && htmlCount !== commits.length;

  const result = {
    repo: opts.repo, html: opts.html, since, until, author: author || '(전체)', allBranches: opts.all,
    gitCount: commits.length, foundCount: commits.length - missing.length, htmlCount,
    byDate: Object.fromEntries(Object.entries(byDate).sort()),
    missing, duplicated, unknown,
    ok: !missing.length && !duplicated.length && !countMismatch,
  };

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const lines = [
      `기간 ${since} ~ ${until} · 작성자 ${result.author}${opts.all ? ' · 모든 브랜치' : ''} (병합 커밋 제외)`,
      `git 커밋 ${result.gitCount}건 · HTML 에 있는 커밋 ${result.foundCount}건 · 누락 ${missing.length}건 · 중복 ${duplicated.length}건`
        + (htmlCount === null ? ' · HTML 커밋 수 표기 없음' : ` · HTML 표기 ${htmlCount}건${countMismatch ? ' (불일치)' : ''}`),
      '커밋일별 (git / HTML):',
      ...Object.entries(result.byDate).map(([d, v]) => `  ${d}  ${v.git} / ${v.html}${v.git !== v.html ? '  ← 누락' : ''}`),
    ];
    if (missing.length) lines.push('누락 커밋:', ...missing.map((c) => `  ${c.hash.slice(0, 10)} ${c.date} ${c.subject}${c.afterHtml ? '  (HTML 저장 후 커밋)' : ''}`));
    if (duplicated.length) lines.push('여러 번 나온 커밋:', ...duplicated.map((c) => `  ${c.hash.slice(0, 10)} ${c.count}회 ${c.subject}`));
    if (unknown.length) lines.push(`기간 커밋과 맞지 않는 해시 모양 문자열 ${unknown.length}개 (기간 밖 커밋이거나 다른 값):`, `  ${unknown.join(' ')}`);
    lines.push(result.ok ? '결과: 일치' : '결과: 불일치');
    console.log(lines.join('\n'));
  }
  process.exit(result.ok ? 0 : 1);
}

main();
