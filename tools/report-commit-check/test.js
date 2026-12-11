// report-commit-check 테스트: 임시 git 레포와 HTML 을 만들어 대조 결과·종료 코드를 확인한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'report-commit-check-'));
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);

function git(args, env = {}) {
  return execFileSync('git', ['-c', `safe.directory=${repo.replace(/\\/g, '/')}`, '-C', repo, ...args], {
    encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function commit(subject, when, author = 'Me <me@example.com>') {
  const [name, email] = author.match(/^(.*) <(.*)>$/).slice(1);
  fs.writeFileSync(path.join(repo, `${when.replace(/\D/g, '')}.txt`), subject + '\n'); // 커밋마다 다른 파일 (병합 충돌 방지)
  git(['add', '.']);
  const date = `${when} +0900`;
  git(['commit', '-q', '-m', subject], {
    GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email,
    GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
  });
  return git(['rev-parse', 'HEAD']);
}

function run(args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function writeHtml(name, body, mtime) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, `<html><head><style>:root{--bg:#f6f7f9;--accent:#2f6feb}</style></head><body>${body}</body></html>`);
  if (mtime) fs.utimesSync(file, mtime, mtime);
  return file;
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`통과: ${name}`);
}

try {
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'me@example.com']);
  git(['config', 'user.name', 'Me']);
  const before = commit('기간 전 커밋', '2026-11-06 10:00:00');
  const a = commit('첫째 날 작업', '2026-11-07 09:00:00');
  const b = commit('첫째 날 둘째 작업', '2026-11-07 18:00:00');
  commit('다른 사람 커밋', '2026-11-08 10:00:00', 'Other <other@example.com>');
  git(['checkout', '-q', '-b', 'side']);
  const s = commit('곁가지 작업', '2026-11-09 11:00:00');
  git(['checkout', '-q', 'main']);
  const c = commit('메인 작업', '2026-11-09 12:00:00');
  git(['merge', '-q', '--no-ff', '-m', '병합 커밋', 'side'], {
    GIT_AUTHOR_DATE: '2026-11-09 13:00:00 +0900', GIT_COMMITTER_DATE: '2026-11-09 13:00:00 +0900',
  });
  const late = commit('마지막 날 늦은 커밋', '2026-11-13 23:30:00');
  const after = commit('기간 뒤 커밋', '2026-11-14 00:30:00');
  // 기간 2026-11-07 ~ 2026-11-13, 작성자 me: a, b, s, c, late (병합·Other·before·after 제외) = 5건
  const mine = [a, b, s, c, late];
  const savedAt = new Date('2026-11-13T15:00:00Z'); // 2026-11-14 00:00 KST

  check('전부 들어 있으면 종료 0, 기간은 HTML 에서 읽음', () => {
    const rows = mine.map((h) => `<tr><td class="hash">${h.slice(0, 10)}</td></tr>`).join('');
    const html = writeHtml('ok.html', `<h1>주간 (2026-11-07 ~ 2026-11-13)</h1><span>커밋 <b>5</b>건</span><table>${rows}</table>`, savedAt);
    const r = run(['--repo', repo, '--html', html, '--json']);
    assert.equal(r.code, 0, r.err || r.out);
    const j = JSON.parse(r.out);
    assert.equal(j.since, '2026-11-07');
    assert.equal(j.until, '2026-11-13');
    assert.equal(j.author, 'me@example.com');
    assert.equal(j.gitCount, 5);
    assert.equal(j.foundCount, 5);
    assert.equal(j.htmlCount, 5);
    assert.deepEqual(j.byDate, {
      '2026-11-07': { git: 2, html: 2 }, '2026-11-09': { git: 2, html: 2 }, '2026-11-13': { git: 1, html: 1 },
    });
    assert.deepEqual(j.missing, []);
    assert.deepEqual(j.unknown, []);
    assert.equal(j.ok, true);
    const text = run(['--repo', repo, '--html', html]);
    assert.equal(text.code, 0);
    assert.match(text.out, /결과: 일치/);
  });

  check('누락·중복·기간 밖 해시·커밋 수 불일치를 찾고 종료 1', () => {
    const body = `<p>2026-11-07 ~ 2026-11-13</p><span>커밋 <b>4</b>건</span>`
      + `<td>${a.slice(0, 10)}</td><td>${b.slice(0, 7)}</td><td>${b}</td><td>${c.slice(0, 12)}</td><td>${before.slice(0, 10)}</td>`;
    const html = writeHtml('bad.html', body, new Date('2026-11-13T05:00:00Z')); // 11-13 14:00 KST, late 커밋보다 이전
    const r = run(['--repo', repo, '--html', html, '--json']);
    assert.equal(r.code, 1, r.err || r.out);
    const j = JSON.parse(r.out);
    assert.deepEqual(j.missing.map((m) => m.hash).sort(), [s, late].sort());
    assert.equal(j.missing.find((m) => m.hash === late).afterHtml, true);
    assert.equal(j.missing.find((m) => m.hash === s).afterHtml, false);
    assert.deepEqual(j.duplicated.map((d) => [d.hash, d.count]), [[b, 2]]);
    assert.deepEqual(j.unknown, [before.slice(0, 10)].filter((t) => /[a-f]/.test(t)));
    assert.equal(j.htmlCount, 4);
    assert.deepEqual(j.byDate['2026-11-09'], { git: 2, html: 1 });
    const text = run(['--repo', repo, '--html', html]);
    assert.equal(text.code, 1);
    assert.match(text.out, /누락 커밋:/);
    assert.match(text.out, /마지막 날 늦은 커밋 {2}\(HTML 저장 후 커밋\)/);
    assert.match(text.out, /HTML 표기 4건 \(불일치\)/);
  });

  check('--since·--until·--author all 로 범위와 작성자 지정', () => {
    const html = writeHtml('range.html', `<td>${a.slice(0, 10)}</td><td>${b.slice(0, 10)}</td>`);
    const r = run(['--repo', repo, '--html', html, '--since', '2026-11-07', '--until', '2026-11-08', '--author', 'all', '--json']);
    const j = JSON.parse(r.out);
    assert.equal(j.gitCount, 3); // a, b, Other
    assert.equal(j.missing.length, 1);
    assert.equal(j.missing[0].subject, '다른 사람 커밋');
    assert.equal(r.code, 1);
    const other = run(['--repo', repo, '--html', html, '--since', '2026-11-08', '--until', '2026-11-08', '--author', 'other@', '--json']);
    assert.equal(JSON.parse(other.out).gitCount, 1);
  });

  check('--all 은 다른 브랜치 커밋도 포함', () => {
    git(['checkout', '-q', '-b', 'extra', before]);
    const e = commit('다른 브랜치 커밋', '2026-11-10 10:00:00');
    git(['checkout', '-q', 'main']);
    const html = writeHtml('all.html', `<p>2026-11-10 ~ 2026-11-10</p>`);
    assert.equal(JSON.parse(run(['--repo', repo, '--html', html, '--json']).out).gitCount, 0);
    const j = JSON.parse(run(['--repo', repo, '--html', html, '--all', '--json']).out);
    assert.deepEqual(j.missing.map((m) => m.hash), [e]);
  });

  check('작성일과 커밋일이 다르면 기간·날짜 집계 모두 커밋일 기준', () => {
    git(['checkout', '-q', '-b', 'rebased', before]);
    fs.writeFileSync(path.join(repo, 'rebased.txt'), 'x\n');
    git(['add', '.']);
    git(['commit', '-q', '-m', '작성일 11-20 커밋일 11-21'], {
      GIT_AUTHOR_DATE: '2026-11-20 10:00:00 +0900', GIT_COMMITTER_DATE: '2026-11-21 10:00:00 +0900',
    });
    const r = git(['rev-parse', 'HEAD']);
    git(['checkout', '-q', 'main']);
    const html = writeHtml('rebased.html', `<td>${r.slice(0, 10)}</td>`);
    const on21 = JSON.parse(run(['--repo', repo, '--html', html, '--all', '--since', '2026-11-21', '--until', '2026-11-21', '--json']).out);
    assert.equal(on21.gitCount, 1);
    assert.deepEqual(on21.byDate, { '2026-11-21': { git: 1, html: 1 } });
    const on20 = JSON.parse(run(['--repo', repo, '--html', html, '--all', '--since', '2026-11-20', '--until', '2026-11-20', '--json']).out);
    assert.equal(on20.gitCount, 0);
  });

  check('입력 오류는 종료 2', () => {
    const html = writeHtml('plain.html', '<p>기간 표기 없음</p>');
    const notRepo = fs.mkdtempSync(path.join(tmp, 'plain-'));
    const cases = [
      [],
      ['--repo', repo],
      ['--repo', repo, '--html', path.join(tmp, '없는.html')],
      ['--repo', repo, '--html', html],
      ['--repo', repo, '--html', html, '--since', '2026/11/07', '--until', '2026-11-13'],
      ['--repo', repo, '--html', html, '--since', '2026-11-14', '--until', '2026-11-13'],
      ['--repo', notRepo, '--html', html, '--since', '2026-11-07', '--until', '2026-11-13'],
      ['--repo', repo, '--html', html, '--bogus'],
    ];
    for (const args of cases) {
      const r = run(args);
      assert.equal(r.code, 2, `${args.join(' ')} → ${r.code} ${r.out}`);
      assert.match(r.err, /오류:/);
    }
  });

  console.log(`모두 통과 (${passed}개)`);
} catch (err) {
  console.error(`실패: ${err.stack || err}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
