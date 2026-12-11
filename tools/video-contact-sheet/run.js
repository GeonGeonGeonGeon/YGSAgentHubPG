// 녹화 영상의 구간을 일정 간격으로 잘라 시간순 접촉 시트(시각이 찍힌 그리드 JPG) 한 장으로 합침 (Windows 전용)
// node tools/video-contact-sheet/run.js <영상> [--start 초] [--end 초] [--step 초] [--crop x,y,w,h] [--cols 열] [--cell-width 픽셀] [--out 파일.jpg]
// 프레임 추출은 tools/video-frame-extract/frames.ps1(WinRT, ffmpeg 없음), 시트 합성은 sheet.ps1(System.Drawing)
// 종료 0 성공(구간이 영상 밖이면 시트 없이 0)·1 추출·합성 실패·2 입력 오류
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const FRAMES_PS1 = path.join(DIR, '..', 'video-frame-extract', 'frames.ps1');
const SHEET_PS1 = path.join(DIR, 'sheet.ps1');
const MAX_FRAMES = 300;
const MAX_SHEET_PX = 16000;
const GAP = 2;
const USAGE = '사용법: node tools/video-contact-sheet/run.js <영상> [--start 초] [--end 초] [--step 초] [--crop x,y,w,h] [--cols 열] [--cell-width 픽셀] [--out 파일.jpg]';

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
  const opts = { start: 0, end: null, step: 1, crop: null, cols: null, cellWidth: null, out: null, video: null };
  const keys = { '--start': 'start', '--end': 'end', '--step': 'step', '--crop': 'crop', '--cols': 'cols', '--cell-width': 'cellWidth', '--out': 'out' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const key = keys[a];
    if (!key) {
      if (a.startsWith('--')) fail(`알 수 없는 옵션: ${a}`);
      if (opts.video) fail(`영상은 하나만 줄 수 있음: ${a}`);
      opts.video = a;
      continue;
    }
    const v = argv[++i];
    if (v === undefined) fail(`${a} 값이 없음`);
    if (key === 'out') { opts.out = v; continue; }
    if (key === 'crop') {
      const n = v.split(',').map((s) => (s.trim() === '' ? NaN : Number(s)));
      if (n.length !== 4 || !n.every(Number.isInteger)) fail(`--crop 은 x,y,w,h 정수 4개: ${v}`);
      const [x, y, w, h] = n;
      if (x < 0 || y < 0 || w < 2 || h < 2) fail('--crop 은 x·y 0 이상, w·h 2 이상');
      opts.crop = { x, y, w, h };
      continue;
    }
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n)) fail(`${a} 는 숫자여야 함: ${v}`);
    opts[key] = n;
  }
  if (!opts.video) fail('영상 경로가 없음');
  if (opts.start < 0) fail('--start 는 0 이상');
  if (opts.end !== null && opts.end < opts.start) fail('--end 는 --start 이상');
  if (opts.step < 0.001) fail('--step 은 0.001 이상');
  if (opts.cols !== null && (!Number.isInteger(opts.cols) || opts.cols < 1 || opts.cols > 50)) fail('--cols 는 1~50 정수');
  if (opts.cellWidth !== null && (!Number.isInteger(opts.cellWidth) || opts.cellWidth < 32 || opts.cellWidth > 1920)) fail('--cell-width 는 32~1920 정수');
  if (opts.out !== null && !/\.jpe?g$/i.test(opts.out)) fail('--out 은 .jpg 파일 경로');
  if (opts.end !== null && Math.floor((opts.end - opts.start) / opts.step + 1e-9) + 1 > MAX_FRAMES) {
    fail(`프레임이 ${MAX_FRAMES}장을 넘음: 구간을 좁히거나 --step 을 늘리세요`);
  }
  return opts;
}

function powershell(args) {
  return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ...args],
    { encoding: 'utf8', timeout: 10 * 60_000, windowsHide: true });
}

function psError(r) {
  return (r.stderr || '').trim() || r.error?.message || `powershell 종료 코드 ${r.status}`;
}

if (process.platform !== 'win32') fail('Windows 전용 (WinRT·System.Drawing 사용)');
const opts = parseArgs(process.argv.slice(2));
const video = toWinPath(opts.video);
if (!fs.existsSync(video) || !fs.statSync(video).isFile()) fail(`영상 파일 없음: ${video}`);
if (!fs.existsSync(FRAMES_PS1)) {
  console.error(`프레임 추출 스크립트 없음: ${FRAMES_PS1} (tools/video-frame-extract 필요)`);
  process.exit(1);
}
const num = (n) => String(n).replace('.', '_');
const out = opts.out
  ? toWinPath(opts.out)
  : path.join(os.tmpdir(), 'video-contact-sheet', `${path.parse(video).name}_${num(opts.start)}-${opts.end === null ? 'end' : num(opts.end)}_${num(opts.step)}.jpg`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'video-contact-sheet-'));
let code = 0;
try {
  code = main();
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);

function main() {
  // 크롭이 원본 좌표라 원본 크기(-Width 0)로 추출
  const args = [FRAMES_PS1, '-Video', video, '-OutDir', tmp, '-Start', String(opts.start), '-Step', String(opts.step),
    '-Width', '0', '-MaxFrames', String(MAX_FRAMES)];
  if (opts.end !== null) args.push('-End', String(opts.end));
  const r = powershell(args);
  const lines = (r.stdout || '').split(/\r?\n/);
  const pick = (k) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1);
  const frames = lines.filter((l) => l.startsWith('frame=')).map((l) => l.slice(6));
  const size = pick('size');
  console.log(`영상: ${video}`);
  if (pick('duration')) console.log(`길이 ${pick('duration')}초, 원본 ${size}`);
  if (r.error || r.status !== 0 || pick('done') === undefined) {
    console.error(`프레임 추출 실패: ${psError(r)}`);
    return 1;
  }
  if (!frames.length) {
    console.log('구간 안에 프레임이 없어 시트를 만들지 않음 (시작이 영상 길이 이후인지 확인)');
    return 0;
  }

  const [srcW, srcH] = size.split('x').map(Number);
  const crop = opts.crop || { x: 0, y: 0, w: srcW, h: srcH };
  if (crop.x + crop.w > srcW || crop.y + crop.h > srcH) {
    console.error(`--crop ${crop.x},${crop.y},${crop.w},${crop.h} 이 원본 ${srcW}x${srcH} 밖으로 나감`);
    return 2;
  }
  const n = frames.length;
  const cols = Math.min(opts.cols ?? Math.ceil(Math.sqrt(n)), n);
  const rows = Math.ceil(n / cols);
  const cellW = opts.cellWidth ?? Math.min(crop.w, 480);
  const cellH = Math.max(1, Math.round(cellW * crop.h / crop.w));
  const sheetW = cols * cellW + (cols + 1) * GAP;
  const sheetH = rows * cellH + (rows + 1) * GAP;
  if (sheetW > MAX_SHEET_PX || sheetH > MAX_SHEET_PX) {
    console.error(`시트 ${sheetW}x${sheetH} 가 ${MAX_SHEET_PX}px 를 넘음: --cell-width·--cols 를 줄이거나 --step 을 늘리세요`);
    return 2;
  }

  const list = path.join(tmp, 'frames.txt');
  fs.writeFileSync(list, frames.join('\n'), 'utf8');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const s = powershell([SHEET_PS1, '-List', list, '-Out', out, '-Cols', String(cols), '-CellWidth', String(cellW),
    '-CellHeight', String(cellH), '-CropX', String(crop.x), '-CropY', String(crop.y), '-CropW', String(crop.w), '-CropH', String(crop.h)]);
  if (s.error || s.status !== 0 || !/^sheet=/m.test(s.stdout || '')) {
    console.error(`시트 합성 실패: ${psError(s)}`);
    return 1;
  }
  const times = frames.map((f) => f.split('|')[0]);
  console.log(`크롭 ${crop.x},${crop.y},${crop.w},${crop.h} → 칸 ${cellW}x${cellH}, ${n}장 ${cols}열 x ${rows}행 (간격 ${opts.step}초)`);
  console.log(`시트: ${out} (${sheetW}x${sheetH})`);
  console.log('칸 시각(초, 왼쪽→오른쪽, 위→아래):');
  for (let i = 0; i < n; i += cols) console.log(`  ${times.slice(i, i + cols).join('  ')}`);
  return 0;
}
