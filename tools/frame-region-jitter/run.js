// 프레임 폴더(녹화 영상에서 뽑은 f_<초>.jpg 등)에서 지정 영역들의 프레임별 이동량(첫 프레임 기준, 서브픽셀)을 추적해
// 영역별 떨림 통계(범위·표준편차·고주파 RMS·프레임 간 이동)와 이동량 CSV, 영역 확대 타일 PNG 를 만듦 (Windows 전용)
// node tools/frame-region-jitter/run.js <프레임 폴더> --region [이름=]x,y,w,h [--region ...] [--search 픽셀] [--window 프레임] [--scale 배] [--cols 열] [--out 폴더]
// 추적·타일은 track.ps1(System.Drawing + C# SSD 탐색, 포물선 보간), 통계는 여기서 계산
// 종료 0 성공·1 이미지 처리 실패·2 입력 오류(영역이 이미지 밖·프레임 크기 다름 포함)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const TRACK_PS1 = path.join(DIR, 'track.ps1');
const MAX_FRAMES = 1000;
const MAX_TILE_PX = 16000;
const TABLE_MAX_FRAMES = 60;
const IMAGE_RE = /\.(jpe?g|png|bmp)$/i;
const USAGE = '사용법: node tools/frame-region-jitter/run.js <프레임 폴더> --region [이름=]x,y,w,h [--region ...] [--search 픽셀] [--window 프레임] [--scale 배] [--cols 열] [--out 폴더]';

function fail(msg) {
  console.error(msg);
  console.error(USAGE);
  process.exit(2);
}

// Git Bash 경로(/c/Users/...)가 셸 변환 없이 들어와도 C:\Users\... 로 읽음
function toWinPath(p) {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return path.resolve(m ? `${m[1].toUpperCase()}:${m[2] || '\\'}` : p);
}

function parseArgs(argv) {
  const opts = { dir: null, regions: [], search: 6, window: 5, scale: 4, cols: null, out: null };
  const ints = { '--search': ['search', 1, 50], '--window': ['window', 3, 101], '--scale': ['scale', 1, 32], '--cols': ['cols', 1, 50] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      if (opts.dir) fail(`프레임 폴더는 하나만 줄 수 있음: ${a}`);
      opts.dir = a;
      continue;
    }
    const v = argv[++i];
    if (v === undefined) fail(`${a} 값이 없음`);
    if (a === '--out') { opts.out = v; continue; }
    if (a === '--region') {
      const m = /^(?:([\w가-힣-]{1,40})=)?(.+)$/.exec(v);
      const n = m[2].split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
      if (n.length !== 4 || !n.every(Number.isInteger)) fail(`--region 은 [이름=]x,y,w,h 정수 4개 (이름은 영문·숫자·한글·_- 40자): ${v}`);
      const [x, y, w, h] = n;
      if (x < 0 || y < 0 || w < 4 || h < 4) fail(`--region 은 x·y 0 이상, w·h 4 이상: ${v}`);
      const name = m[1] || `r${opts.regions.length + 1}`;
      if (opts.regions.some((r) => r.name === name)) fail(`영역 이름 중복: ${name}`);
      opts.regions.push({ name, x, y, w, h });
      continue;
    }
    const spec = ints[a];
    if (!spec) fail(`알 수 없는 옵션: ${a}`);
    const [key, min, max] = spec;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) fail(`${a} 는 ${min}~${max} 정수: ${v}`);
    opts[key] = n;
  }
  if (!opts.dir) fail('프레임 폴더가 없음');
  if (!opts.regions.length) fail('--region 이 하나 이상 필요');
  if (opts.window % 2 === 0) fail(`--window 는 홀수: ${opts.window}`);
  return opts;
}

// f_002.300.jpg (video-frame-extract 출력) → 2.3초, 그 밖은 파일 이름을 라벨로
function frameLabel(file) {
  const m = /^f_(\d+(?:\.\d+)?)\.[^.]+$/i.exec(file);
  return m ? { label: `${Number(m[1]).toFixed(3)}s`, time: Number(m[1]) } : { label: path.parse(file).name, time: null };
}

const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const std = (a) => { const m = mean(a); return rms(a.map((v) => v - m)); };
const f2 = (v) => v.toFixed(2);
// 쉼표·따옴표·줄바꿈이 든 칸은 따옴표로 감싸고 안의 따옴표는 두 번
const csvCell = (v) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

// 가운데 이동평균(끝에서는 있는 프레임만)을 뺀 나머지 = 고주파 성분
function highPass(a, win) {
  const half = (win - 1) / 2;
  return a.map((v, i) => v - mean(a.slice(Math.max(0, i - half), Math.min(a.length, i + half + 1))));
}

if (process.platform !== 'win32') fail('Windows 전용 (System.Drawing 사용)');
const opts = parseArgs(process.argv.slice(2));
const dir = toWinPath(opts.dir);
if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail(`프레임 폴더 없음: ${dir}`);
const files = fs.readdirSync(dir).filter((f) => IMAGE_RE.test(f) && !/^tile_/i.test(f))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (files.length < 2) fail(`이미지(jpg·png·bmp)가 2장 이상 필요: ${dir} (${files.length}장)`);
if (files.length > MAX_FRAMES) fail(`프레임이 ${MAX_FRAMES}장을 넘음 (${files.length}장): 간격을 늘려 다시 추출하세요`);
const frames = files.map((f) => ({ file: path.join(dir, f), ...frameLabel(f) }));

const n = frames.length;
const cols = Math.min(opts.cols ?? Math.min(n, 8), n);
const rows = Math.ceil(n / cols);
// 타일이 너무 크면 배율을 낮춤
const widest = Math.max(...opts.regions.map((r) => r.w * cols));
const tallest = Math.max(...opts.regions.map((r) => r.h * rows));
const scale = Math.min(opts.scale, Math.floor(MAX_TILE_PX / widest), Math.floor(MAX_TILE_PX / tallest));
if (scale < 1) fail(`타일이 ${MAX_TILE_PX}px 를 넘음: 영역을 줄이거나 --cols 를 조정하세요`);

const out = opts.out ? toWinPath(opts.out) : path.join(os.tmpdir(), 'frame-region-jitter', path.basename(dir));
fs.mkdirSync(out, { recursive: true });
for (const r of opts.regions) r.tile = path.join(out, `tile_${r.name}.png`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-region-jitter-'));
let code;
try {
  code = main();
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);

function main() {
  const spec = path.join(tmp, 'spec.txt');
  fs.writeFileSync(spec, [`${opts.search} ${scale} ${cols}`,
    ...opts.regions.map((r) => `region ${r.name} ${r.x} ${r.y} ${r.w} ${r.h} ${r.tile}`),
    ...frames.map((f) => `frame ${f.file}|${f.label}`)].join('\n'), 'utf8');
  const p = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', TRACK_PS1, '-Spec', spec],
    { encoding: 'utf8', timeout: 30 * 60_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const lines = (p.stdout || '').split(/\r?\n/);
  const err = (p.stderr || '').trim() || p.error?.message || `powershell 종료 코드 ${p.status}`;
  console.log(`프레임 폴더: ${dir} (${n}장)`);
  if (p.status === 3) { console.error(err); return 2; }
  if (p.error || p.status !== 0 || !lines.includes('done')) { console.error(`추적 실패: ${err}`); return 1; }

  const size = lines.find((l) => l.startsWith('size='))?.slice(5);
  const track = opts.regions.map(() => []);
  for (const l of lines) {
    if (!l.startsWith('m ')) continue;
    const [, fi, ri, dx, dy, mse, edge] = l.split(' ');
    track[Number(ri)][Number(fi)] = { dx: Number(dx), dy: Number(dy), mse: Number(mse), edge: edge === '1' };
  }
  console.log(`이미지 ${size}, 탐색 ±${opts.search}px, 고주파 = 이동량 - ${opts.window}프레임 이동평균, 타일 배율 ${scale}x (${cols}열)`);

  const csv = ['frame,label,time,region,dx,dy,hf_dx,hf_dy,mse,edge'];
  console.log('영역별 떨림 (px, 첫 프레임 기준 이동량; 고주파 RMS 가 떨림 크기):');
  opts.regions.forEach((r, k) => {
    const t = track[k];
    const xs = t.map((v) => v.dx), ys = t.map((v) => v.dy);
    const hx = highPass(xs, opts.window), hy = highPass(ys, opts.window);
    const steps = t.slice(1).map((v, i) => Math.hypot(v.dx - t[i].dx, v.dy - t[i].dy));
    const edges = t.filter((v) => v.edge).length;
    console.log(`- ${r.name} (${r.x},${r.y},${r.w},${r.h}): 고주파 RMS x ${f2(rms(hx))} y ${f2(rms(hy))} 합 ${f2(Math.hypot(rms(hx), rms(hy)))}`
      + ` | 범위 x ${f2(Math.min(...xs))}~${f2(Math.max(...xs))} y ${f2(Math.min(...ys))}~${f2(Math.max(...ys))}`
      + ` | 표준편차 x ${f2(std(xs))} y ${f2(std(ys))} | 프레임 간 이동 RMS ${f2(rms(steps))} 최대 ${f2(Math.max(...steps))}`
      + ` | 정합 오차(MSE) 평균 ${mean(t.map((v) => v.mse)).toFixed(1)} 최대 ${Math.max(...t.map((v) => v.mse)).toFixed(1)}`
      + (edges ? ` | 탐색 끝 도달 ${edges}프레임 (--search 를 늘리세요)` : ''));
    console.log(`  타일: ${r.tile}`);
    t.forEach((v, i) => csv.push([i, frames[i].label, frames[i].time ?? '', r.name, v.dx, v.dy, hx[i].toFixed(3), hy[i].toFixed(3), v.mse, v.edge ? 1 : 0].map(csvCell).join(',')));
  });
  const csvFile = path.join(out, 'motion.csv');
  fs.writeFileSync(csvFile, `\uFEFF${csv.join('\n')}\n`, 'utf8');
  console.log(`이동량 CSV: ${csvFile}`);

  if (n > TABLE_MAX_FRAMES) {
    console.log(`프레임별 표는 ${TABLE_MAX_FRAMES}장 초과라 생략 (CSV 참고)`);
    return 0;
  }
  console.log(`프레임별 이동량 dx,dy: ${['프레임', ...opts.regions.map((r) => r.name)].join(' | ')}`);
  frames.forEach((f, i) => console.log(`  ${[f.label, ...track.map((t) => `${f2(t[i].dx)},${f2(t[i].dy)}${t[i].edge ? '!' : ''}`)].join(' | ')}`));
  return 0;
}
