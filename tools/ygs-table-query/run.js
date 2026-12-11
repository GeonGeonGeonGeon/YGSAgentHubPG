#!/usr/bin/env node
// YGSTable CSV 를 읽어 필터·조인·정렬한 뒤 표 또는 JSON 으로 출력
// 사용: node run.js <csv> [--join <csv> --on 왼쪽열[=오른쪽열] [--as 별칭]]... [--where 조건]... [--cols a,b] [--sort 열] [--desc] [--limit N] [--json]
import fs from 'node:fs';
import path from 'node:path';

const USAGE = `사용: node run.js <csv> [옵션]
  --where 조건      열=값 · 열!=값 · 열>값 · 열<값 · 열>=값 · 열<=값 · 열~부분문자열 (여러 번 = AND, = · != 는 a|b 로 여러 값)
  --join <csv>      다른 CSV 를 조인(내부 조인). 바로 뒤 --on 왼쪽열[=오른쪽열] (오른쪽 기본 Index), --as 별칭(기본 파일 이름)
  --cols a,b,c      출력 열(순서 그대로). 조인한 열은 표이름.열 (예 StatCodeTable.Attack)
  --sort 열 [--desc] 정렬(숫자면 숫자 비교)   --limit N 앞 N 행만   --json JSON 배열 출력
  --width N         표 출력 칸 최대 글자 수(기본 40, 0 = 자르지 않음)   --list-cols 열 이름만 출력
종료 코드: 0 성공 · 1 파일 읽기 실패 · 2 입력 오류(모르는 열·잘못된 옵션)`;

function fail(code, msg) {
  process.stderr.write(msg + '\n');
  process.exit(code);
}

function parseCsv(text) {
  text = text.replace(/^\uFEFF+/, '');
  const rows = [];
  let row = [], field = '', inQuote = false, i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuote = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuote = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); field = '';
      if (!(row.length === 1 && row[0] === '')) rows.push(row);
      row = [];
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function loadTable(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { fail(1, `CSV 를 읽지 못함: ${file} (${e.code || e.message})`); }
  const rows = parseCsv(text);
  if (!rows.length) fail(1, `빈 CSV: ${file}`);
  const header = rows[0].map(h => h.trim());
  return { header, rows: rows.slice(1).map(r => { const o = {}; header.forEach((h, k) => { o[h] = r[k] ?? ''; }); return o; }) };
}

function parseArgs(argv) {
  const opt = { file: null, joins: [], where: [], cols: null, sort: null, desc: false, limit: null, json: false, width: 40, listCols: false };
  const need = (i, name) => { if (i >= argv.length || argv[i].startsWith('--')) fail(2, `${name} 뒤에 값이 필요함\n${USAGE}`); return argv[i]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--join') opt.joins.push({ file: need(++i, a), on: null, as: null });
    else if (a === '--on' || a === '--as') {
      const j = opt.joins[opt.joins.length - 1];
      if (!j) fail(2, `${a} 는 --join 뒤에 써야 함`);
      j[a.slice(2)] = need(++i, a);
    } else if (a === '--where') opt.where.push(need(++i, a));
    else if (a === '--cols') opt.cols = need(++i, a).split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--sort') opt.sort = need(++i, a);
    else if (a === '--desc') opt.desc = true;
    else if (a === '--json') opt.json = true;
    else if (a === '--list-cols') opt.listCols = true;
    else if (a === '--limit' || a === '--width') {
      const n = Number(need(++i, a));
      if (!Number.isInteger(n) || n < 0) fail(2, `${a} 는 0 이상 정수`);
      opt[a.slice(2)] = n;
    } else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0); }
    else if (a.startsWith('--')) fail(2, `모르는 옵션: ${a}\n${USAGE}`);
    else if (!opt.file) opt.file = a;
    else fail(2, `CSV 경로는 하나만: ${a}`);
  }
  if (!opt.file) fail(2, USAGE);
  for (const j of opt.joins) if (!j.on) fail(2, `--join ${j.file} 에 --on 왼쪽열[=오른쪽열] 이 필요함`);
  return opt;
}

const isNum = v => v !== '' && v != null && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(String(v).trim());

function compare(a, b) {
  if (isNum(a) && isNum(b)) return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function main() {
  const opt = parseArgs(process.argv.slice(2));
  const base = loadTable(opt.file);
  const baseName = path.basename(opt.file).replace(/\.csv$/i, '');
  // 열 이름 → 행 객체 키. 기준 표 열은 그냥 이름, 조인 표 열은 별칭.열
  const columns = base.header.slice();
  const keyOf = new Map(columns.map(h => [h, h]));
  base.header.forEach(h => keyOf.set(`${baseName}.${h}`, h));
  let rows = base.rows;
  const aliases = new Set([baseName]);
  const resolve = (name, what) => {
    if (keyOf.has(name)) return keyOf.get(name);
    const hits = columns.filter(c => c.endsWith('.' + name));
    if (hits.length === 1) return hits[0];
    const why = hits.length > 1 ? `이름이 겹침(${hits.join(', ')}) — 표이름.열 로 쓰세요` : '없는 열';
    fail(2, `${what} 열 '${name}': ${why}\n열 목록: ${columns.join(', ')}`);
  };

  for (const j of opt.joins) {
    const t = loadTable(j.file);
    const alias = j.as || path.basename(j.file).replace(/\.csv$/i, '');
    if (aliases.has(alias)) fail(2, `조인 표 이름이 겹침: ${alias} — --as 로 다른 별칭을 주세요`);
    aliases.add(alias);
    const [left, right = 'Index'] = j.on.split('=').map(s => s.trim());
    const leftKey = resolve(left, '--on 왼쪽');
    if (!t.header.includes(right)) fail(2, `--on 오른쪽 열 '${right}' 이 ${alias} 에 없음\n열 목록: ${t.header.join(', ')}`);
    const index = new Map();
    for (const r of t.rows) {
      const k = String(r[right]).trim();
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(r);
    }
    const joined = [];
    for (const r of rows) {
      for (const m of index.get(String(r[leftKey]).trim()) || []) {
        const o = { ...r };
        for (const h of t.header) o[`${alias}.${h}`] = m[h];
        joined.push(o);
      }
    }
    for (const h of t.header) { columns.push(`${alias}.${h}`); keyOf.set(`${alias}.${h}`, `${alias}.${h}`); }
    rows = joined;
  }

  if (opt.listCols) { console.log(columns.join('\n')); return; }

  for (const w of opt.where) {
    const m = /^(.+?)(!=|>=|<=|=|>|<|~)(.*)$/.exec(w);
    if (!m) fail(2, `--where 형식 오류: ${w} (예 RarityType=Legend, Attack>=150)`);
    const key = resolve(m[1].trim(), '--where');
    const op = m[2], val = m[3].trim();
    const set = val.split('|').map(s => s.trim());
    const test = {
      '=': v => set.some(s => (isNum(v) && isNum(s) ? Number(v) === Number(s) : v === s)),
      '!=': v => !set.some(s => (isNum(v) && isNum(s) ? Number(v) === Number(s) : v === s)),
      '~': v => v.toLowerCase().includes(val.toLowerCase()),
    }[op] || (v => {
      if (!isNum(v) || !isNum(val)) return false;
      const d = Number(v) - Number(val);
      return op === '>' ? d > 0 : op === '<' ? d < 0 : op === '>=' ? d >= 0 : d <= 0;
    });
    rows = rows.filter(r => test(String(r[key] ?? '').trim()));
  }

  if (opt.sort) {
    const key = resolve(opt.sort, '--sort');
    rows = rows.slice().sort((a, b) => compare(a[key], b[key]) * (opt.desc ? -1 : 1));
  }
  if (opt.limit !== null) rows = rows.slice(0, opt.limit);

  const names = opt.cols || columns;
  const keys = names.map(n => resolve(n, '--cols'));

  if (opt.json) {
    const out = rows.map(r => {
      const o = {};
      names.forEach((n, k) => { const v = r[keys[k]]; o[n] = isNum(v) ? Number(v) : v; });
      return o;
    });
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const width = s => [...s].reduce((n, ch) => n + (/[\u1100-\u11FF\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1), 0);
  const clip = s => {
    s = String(s ?? '').replace(/\r?\n/g, '\\n');
    if (!opt.width || [...s].length <= opt.width) return s;
    return [...s].slice(0, opt.width - 1).join('') + '…';
  };
  const table = [names.map(clip), ...rows.map(r => keys.map(k => clip(r[k])))];
  const widths = names.map((_, k) => Math.max(...table.map(line => width(line[k]))));
  const fmt = line => line.map((c, k) => c + ' '.repeat(widths[k] - width(c))).join(' | ').trimEnd();
  console.log(fmt(table[0]));
  console.log(widths.map(w => '-'.repeat(w)).join('-+-'));
  for (const line of table.slice(1)) console.log(fmt(line));
  console.log(`(${rows.length}행)`);
}

main();
