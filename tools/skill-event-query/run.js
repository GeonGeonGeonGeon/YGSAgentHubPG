#!/usr/bin/env node
// 베이크된 스킬이벤트 JSON(MMOSkillEvents.json·SagaSkillEvents.json)에서 조건에 맞는 이벤트를 스킬별로 집계
// 사용: node run.js <json>... [--skill 목록] [--type 타입] [--where 조건]... [--over] [--mode events|skills|gaps|types] [--show 경로] [--json]
import fs from 'node:fs';
import path from 'node:path';

const USAGE = `사용: node run.js <json>... [옵션]
  --skill 목록       스킬 번호 a,b 또는 범위 a-b (쉼표로 섞어 씀)
  --type 타입|타입   SkillEventType (예 Attack|CreateProjectile)
  --where 조건       경로=값 · != · > · < · >= · <= · ~부분문자열 · ^앞부분 (여러 번 = AND, = · != 는 a|b 로 여러 값)
                     경로는 이벤트(Time·SkillEventType) → SkillEvent 안 → 스킬(SkillDuration) 순으로 찾음
                     예 Time>500 · AttackInfo.HitInfo.AttackReactionType=Down · $type~Projectile (배열은 아무 원소나 맞으면 일치)
                     !경로 = 그 필드 키가 없음 (빈 배열 [] 은 있음으로 봄. JSON 은 기본값 0·false 필드를 생략하므로 =0 대신 씀, 예 $type~MoveParabola 와 !TargetMoveDuration)
  --over             Time > SkillDuration 인 이벤트만 (길이 초과)
  --mode 모드        events(기본, 스킬별 일치 이벤트) · skills(스킬 한 줄씩: 길이·개수·시각) ·
                     gaps(스킬별 연속 일치 시각 간격 + 전체 분포, 같은 시각은 한 번) · types(타입별 이벤트·스킬 수, 파일별)
  --show a,b         events 출력에 붙일 필드 경로   --bucket N  gaps 분포를 N ms 구간으로 묶음
  --limit N          앞 N 개 스킬만 출력   --json  JSON 출력
종료 코드: 0 성공(일치 0개 포함) · 1 파일 읽기·JSON 해석 실패 · 2 입력 오류`;

function fail(code, msg) {
  process.stderr.write(msg + '\n');
  process.exit(code);
}

function parseArgs(argv) {
  const opt = { files: [], skills: null, types: null, where: [], over: false, mode: 'events', show: [], bucket: 0, limit: null, json: false };
  const need = (i, name) => { if (i >= argv.length || argv[i].startsWith('--')) fail(2, `${name} 뒤에 값이 필요함\n${USAGE}`); return argv[i]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--skill') opt.skills = parseSkills(need(++i, a));
    else if (a === '--type') opt.types = new Set(need(++i, a).split('|').map(s => s.trim()).filter(Boolean));
    else if (a === '--where') opt.where.push(parseCond(need(++i, a)));
    else if (a === '--over') opt.over = true;
    else if (a === '--mode') {
      opt.mode = need(++i, a);
      if (!['events', 'skills', 'gaps', 'types'].includes(opt.mode)) fail(2, `모르는 --mode: ${opt.mode}\n${USAGE}`);
    }
    else if (a === '--show') opt.show = need(++i, a).split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--bucket') opt.bucket = posNum(need(++i, a), a);
    else if (a === '--limit') opt.limit = posNum(need(++i, a), a);
    else if (a === '--json') opt.json = true;
    else if (a === '-h' || a === '--help') { process.stdout.write(USAGE + '\n'); process.exit(0); }
    else if (a.startsWith('--')) fail(2, `모르는 옵션: ${a}\n${USAGE}`);
    else opt.files.push(a);
  }
  if (!opt.files.length) fail(2, USAGE);
  return opt;
}

function posNum(v, name) {
  const n = Number(v);
  if (!(n > 0)) fail(2, `${name} 는 0 보다 큰 수여야 함: ${v}`);
  return n;
}

function parseSkills(s) {
  const ranges = [];
  for (const part of s.split(',').map(p => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) fail(2, `--skill 형식 오류: ${part} (a,b 또는 a-b)`);
    const lo = Number(m[1]), hi = m[2] ? Number(m[2]) : lo;
    ranges.push([Math.min(lo, hi), Math.max(lo, hi)]);
  }
  return ranges;
}

function parseCond(s) {
  const missing = /^!\s*([^=!<>~^]+)$/.exec(s);
  if (missing) return { path: missing[1].trim(), op: 'missing', value: '', text: s };
  const m = /^([^=!<>~^]+)(>=|<=|!=|=|>|<|~|\^)(.*)$/.exec(s);
  if (!m) fail(2, `--where 형식 오류: ${s}`);
  return { path: m[1].trim(), op: m[2], value: m[3].trim(), text: s };
}

// 경로의 값들(배열을 지나면 원소마다 펼침). 없으면 빈 배열. flat=false 면 끝 값의 배열을 펼치지 않음(빈 배열 필드도 있음으로 셈)
function valuesAt(obj, keys, flat = true) {
  let cur = [obj];
  for (const k of keys) {
    const next = [];
    for (const v of cur) {
      if (Array.isArray(v) && !/^\d+$/.test(k)) { for (const el of v) if (el && typeof el === 'object' && k in el) next.push(el[k]); }
      else if (v && typeof v === 'object' && k in v) next.push(v[k]);
    }
    cur = next;
  }
  return flat ? cur.flatMap(v => (Array.isArray(v) ? v : [v])) : cur;
}

function lookup(skill, ev, p, flat = true) {
  const keys = p.split('.');
  for (const root of [ev, ev.SkillEvent, skill]) {
    const vals = valuesAt(root, keys, flat);
    if (vals.length) return vals;
  }
  return [];
}

const num = v => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : null);
const str = v => (v && typeof v === 'object' ? JSON.stringify(v) : String(v));

function test1(v, c) {
  if (c.op === '~') return str(v).toLowerCase().includes(c.value.toLowerCase());
  if (c.op === '^') return str(v).toLowerCase().startsWith(c.value.toLowerCase());
  if (c.op === '=' || c.op === '!=') {
    const hit = c.value.split('|').some(x => (num(v) !== null && num(x) !== null ? num(v) === num(x) : str(v).toLowerCase() === x.toLowerCase()));
    return c.op === '=' ? hit : !hit;
  }
  const a = num(v), b = num(c.value);
  if (a === null || b === null) return false;
  return c.op === '>' ? a > b : c.op === '<' ? a < b : c.op === '>=' ? a >= b : a <= b;
}

function matchCond(skill, ev, c) {
  if (c.op === 'missing') return lookup(skill, ev, c.path, false).length === 0;
  const vals = lookup(skill, ev, c.path);
  if (c.op === '!=') return vals.length > 0 && vals.every(v => test1(v, c)); // 경로가 없으면 일치 아님
  return vals.some(v => test1(v, c));
}

function loadFile(file) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF+/, '')); }
  catch (e) { fail(1, `JSON 을 읽지 못함: ${file} (${e.code || e.message})`); }
  if (!Array.isArray(data) || data.some(s => !s || !Array.isArray(s.SkillEvents))) fail(1, `스킬이벤트 JSON 형식이 아님(최상위가 [{SkillIndex,SkillDuration,SkillEvents}] 가 아님): ${file}`);
  return data;
}

const r1 = n => Math.round(n * 10) / 10;

function main() {
  const opt = parseArgs(process.argv.slice(2));
  const label = f => path.basename(f, path.extname(f));
  const multi = opt.files.length > 1;
  const inSkill = idx => !opt.skills || opt.skills.some(([lo, hi]) => idx >= lo && idx <= hi);
  const evOk = (skill, ev) =>
    (!opt.types || opt.types.has(ev.SkillEventType)) &&
    (!opt.over || Number(ev.Time) > Number(skill.SkillDuration)) &&
    opt.where.every(c => matchCond(skill, ev, c));

  let totalSkills = 0, totalEvents = 0;
  const hits = []; // {file, SkillIndex, SkillDuration, events:[ev]}
  const types = {}; // type -> file -> {events, skills:Set}
  const perFileCounts = []; // 입력 순서별 {skills, events} (같은 이름 파일이 여러 번 와도 따로 셈)
  for (const f of opt.files) {
    const fc = { skills: 0, events: 0 };
    perFileCounts.push(fc);
    const data = loadFile(f);
    for (const skill of data) {
      if (!inSkill(Number(skill.SkillIndex))) continue;
      totalSkills++;
      const evs = skill.SkillEvents.filter(ev => evOk(skill, ev)).sort((a, b) => Number(a.Time) - Number(b.Time));
      if (!evs.length) continue;
      totalEvents += evs.length;
      fc.skills++; fc.events += evs.length;
      hits.push({ file: label(f), SkillIndex: skill.SkillIndex, SkillDuration: skill.SkillDuration, events: evs });
      for (const ev of evs) {
        const t = (types[ev.SkillEventType] ??= {});
        const c = (t[label(f)] ??= { events: 0, skills: new Set() });
        c.events++; c.skills.add(skill.SkillIndex);
      }
    }
  }
  const shown = opt.limit ? hits.slice(0, opt.limit) : hits;
  const perFile = multi ? opt.files.map((f, i) => ` · ${label(f)} 스킬 ${perFileCounts[i].skills}개·이벤트 ${perFileCounts[i].events}개`).join('') : '';
  const summary = `파일 ${opt.files.length}개 · 대상 스킬 ${totalSkills}개 중 ${hits.length}개 일치 · 이벤트 ${totalEvents}개${perFile}` + (shown.length < hits.length ? ` (앞 ${shown.length}개 스킬만 출력)` : '');
  const out = [];
  const name = h => (multi ? `[${h.file}] ` : '') + h.SkillIndex;
  const overText = (h, ev) => (Number(ev.Time) > Number(h.SkillDuration) ? `  길이 초과 +${r1(ev.Time - h.SkillDuration)}` : '');
  const showText = (h, ev) => opt.show.map(p => `${p}=${lookup(h, ev, p).map(str).join('|') || '-'}`).join('  ');

  if (opt.mode === 'events') {
    if (opt.json) return print({ summary, skills: shown.map(h => ({ file: h.file, SkillIndex: h.SkillIndex, SkillDuration: h.SkillDuration, events: h.events.map(ev => ({ Time: ev.Time, SkillEventType: ev.SkillEventType, over: Number(ev.Time) > Number(h.SkillDuration), ...(opt.show.length ? { show: Object.fromEntries(opt.show.map(p => [p, lookup(h, ev, p)])) } : {}) })) })) });
    for (const h of shown) {
      out.push(`${name(h)}  길이 ${h.SkillDuration}  (일치 ${h.events.length})`);
      for (const ev of h.events) out.push(`  ${String(ev.Time).padStart(8)}  ${ev.SkillEventType.padEnd(18)}${showText(h, ev) ? '  ' + showText(h, ev) : ''}${overText(h, ev)}`);
    }
  } else if (opt.mode === 'skills') {
    const rows = shown.map(h => ({ file: h.file, SkillIndex: h.SkillIndex, SkillDuration: h.SkillDuration, count: h.events.length, times: h.events.map(ev => ev.Time), types: [...new Set(h.events.map(ev => ev.SkillEventType))] }));
    if (opt.json) return print({ summary, skills: rows });
    for (const r of rows) out.push(`${(multi ? `[${r.file}] ` : '') + r.SkillIndex}  길이 ${r.SkillDuration}  ${r.count}개  ${r.types.join(',')}  @ ${r.times.join(',')}`);
  } else if (opt.mode === 'gaps') {
    const dist = new Map();
    const rows = [];
    for (const h of hits) {
      const times = [...new Set(h.events.map(ev => Number(ev.Time)))].sort((a, b) => a - b);
      const gaps = times.slice(1).map((t, i) => r1(t - times[i]));
      if (!gaps.length) continue;
      for (const g of gaps) {
        const k = opt.bucket ? Math.floor(g / opt.bucket) * opt.bucket : g;
        dist.set(k, (dist.get(k) || 0) + 1);
      }
      rows.push({ file: h.file, SkillIndex: h.SkillIndex, SkillDuration: h.SkillDuration, times, gaps });
    }
    const all = rows.flatMap(r => r.gaps).sort((a, b) => a - b);
    const stats = all.length ? { count: all.length, min: all[0], median: all[Math.floor((all.length - 1) / 2)], max: all[all.length - 1] } : { count: 0 };
    const distArr = [...dist].sort((a, b) => a[0] - b[0]).map(([gap, count]) => ({ gap, count }));
    const rowsShown = opt.limit ? rows.slice(0, opt.limit) : rows;
    if (opt.json) return print({ summary, stats, distribution: distArr, skills: rowsShown });
    for (const r of rowsShown) out.push(`${(multi ? `[${r.file}] ` : '') + r.SkillIndex}  길이 ${r.SkillDuration}  간격 ${r.gaps.join(',')}  @ ${r.times.join(',')}`);
    out.push('', `간격 ${stats.count}개` + (stats.count ? ` · 최소 ${stats.min} · 중앙 ${stats.median} · 최대 ${stats.max}` : '') + ` (간격 있는 스킬 ${rows.length}개)`);
    for (const d of distArr) out.push(`  ${String(opt.bucket ? `${d.gap}~${r1(d.gap + opt.bucket)}` : d.gap).padStart(12)} ms  ${d.count}`);
  } else {
    const files = opt.files.map(label);
    const rows = Object.entries(types).map(([type, per]) => ({ type, files: Object.fromEntries(files.map(fl => [fl, { events: per[fl]?.events || 0, skills: per[fl]?.skills.size || 0 }])) }))
      .sort((a, b) => Object.values(b.files).reduce((s, x) => s + x.events, 0) - Object.values(a.files).reduce((s, x) => s + x.events, 0));
    if (opt.json) return print({ summary, types: rows });
    out.push(`${'타입'.padEnd(20)}${files.map(fl => `${fl} 이벤트/스킬`.padStart(28)).join('')}`);
    for (const r of rows) out.push(`${r.type.padEnd(20)}${files.map(fl => `${r.files[fl].events}/${r.files[fl].skills}`.padStart(28)).join('')}`);
  }
  out.push('', summary);
  process.stdout.write(out.join('\n') + '\n');
}

function print(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

main();
