// 녹화 영상에서 구간·간격을 지정해 프레임 JPG 추출 (ffmpeg 없이 WinRT MediaComposition 사용, Windows 전용)
// node tools/video-frame-extract/run.js <영상> [--start 초] [--end 초] [--step 초] [--width 픽셀] [--out 폴더]
// 출력: 영상 길이·원본 크기·출력 폴더와 프레임 파일 경로 목록. 종료 0 성공·1 추출 실패·2 입력 오류
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PS1 = path.join(path.dirname(fileURLToPath(import.meta.url)), 'frames.ps1');
const MAX_FRAMES = 1000;
const FRAME_FILE = /^f_\d{3,}\.\d{3}\.jpg$/;
const USAGE = '사용법: node tools/video-frame-extract/run.js <영상> [--start 초] [--end 초] [--step 초] [--width 픽셀(0=원본)] [--out 폴더]';

function fail(msg) {
  console.error(msg);
  console.error(USAGE);
  process.exit(2);
}

// Git Bash 경로(/c/Users/...)가 셸 변환 없이 들어오면(PowerShell·직접 실행) path.resolve 가 C:\c\... 로 잘못 읽어 C:\Users\... 로 바꿈
function toWinPath(p) {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return path.resolve(m ? `${m[1].toUpperCase()}:${m[2] || '\\'}` : p);
}

function parseArgs(argv) {
  const opts = { start: 0, end: null, step: 1, width: 960, out: null, video: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const key = /^--(start|end|step|width|out)$/.exec(a)?.[1];
    if (!key) {
      if (a.startsWith('--')) fail(`알 수 없는 옵션: ${a}`);
      if (opts.video) fail(`영상은 하나만 줄 수 있음: ${a}`);
      opts.video = a;
      continue;
    }
    const v = argv[++i];
    if (v === undefined) fail(`${a} 값이 없음`);
    if (key === 'out') { opts.out = v; continue; }
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n)) fail(`${a} 는 숫자여야 함: ${v}`);
    opts[key] = n;
  }
  if (!opts.video) fail('영상 경로가 없음');
  if (opts.start < 0) fail('--start 는 0 이상');
  if (opts.end !== null && opts.end < opts.start) fail('--end 는 --start 이상');
  if (opts.step < 0.001) fail('--step 은 0.001 이상');
  if (!Number.isInteger(opts.width) || (opts.width !== 0 && (opts.width < 16 || opts.width > 7680))) fail('--width 는 0(원본) 또는 16~7680 정수');
  if (opts.end !== null && Math.floor((opts.end - opts.start) / opts.step + 1e-9) + 1 > MAX_FRAMES) {
    fail(`프레임이 ${MAX_FRAMES}장을 넘음: 구간을 좁히거나 --step 을 늘리세요`);
  }
  return opts;
}

if (process.platform !== 'win32') fail('Windows 전용 (WinRT MediaComposition 사용)');
const opts = parseArgs(process.argv.slice(2));
const video = toWinPath(opts.video);
if (!fs.existsSync(video) || !fs.statSync(video).isFile()) fail(`영상 파일 없음: ${video}`);
const outDir = opts.out
  ? toWinPath(opts.out)
  : path.join(os.tmpdir(), 'video-frame-extract', path.parse(video).name);
fs.mkdirSync(outDir, { recursive: true });
// 지난 실행의 프레임이 섞이지 않게 이 툴이 만드는 이름(f_000.000.jpg)만 지움
for (const name of fs.readdirSync(outDir)) if (FRAME_FILE.test(name)) fs.rmSync(path.join(outDir, name));

const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1,
  '-Video', video, '-OutDir', outDir, '-Start', String(opts.start), '-Step', String(opts.step),
  '-Width', String(opts.width), '-MaxFrames', String(MAX_FRAMES)];
if (opts.end !== null) psArgs.push('-End', String(opts.end));
const r = spawnSync('powershell.exe', psArgs, { encoding: 'utf8', timeout: 10 * 60_000, windowsHide: true });

const lines = (r.stdout || '').split(/\r?\n/);
const pick = (k) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1);
const frames = lines.filter((l) => l.startsWith('frame=')).map((l) => {
  const [t, file] = l.slice(6).split('|');
  return { t, file };
});
const duration = pick('duration');
const size = pick('size');

console.log(`영상: ${video}`);
if (duration) console.log(`길이 ${duration}초, 원본 ${size}`);
console.log(`출력 폴더: ${outDir}`);
console.log(`프레임 ${frames.length}장 (시작 ${opts.start}초, 끝 ${opts.end ?? '영상 끝'}, 간격 ${opts.step}초, 폭 ${opts.width || '원본'})`);
for (const f of frames) console.log(`${f.t}\t${f.file}`);

if (r.error || r.status !== 0 || pick('done') === undefined) {
  const err = (r.stderr || '').trim() || r.error?.message || `powershell 종료 코드 ${r.status}`;
  console.error(`추출 실패: ${err}`);
  process.exit(1);
}
if (!frames.length) console.log('구간 안에 프레임이 없음 (시작이 영상 길이 이후인지 확인)');
