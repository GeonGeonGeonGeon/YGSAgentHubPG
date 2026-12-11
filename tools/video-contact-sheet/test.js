// video-contact-sheet 테스트: node tools/video-contact-sheet/test.js (종료 코드 0 이면 통과)
// WinRT 로 2초 시험 영상(0~1초 왼쪽 초록·오른쪽 빨강, 1~2초 파랑, 320x240)을 만들어 run.js 로 시트를 만든 뒤
// 시트 크기·칸별 색(크롭·시간순)·시각 라벨·기본 출력 경로·오류 종료 코드를 확인. 끝나면 임시 파일 삭제
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(DIR, 'run.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'video-contact-sheet-test-'));
const cleanup = [];

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', timeout: 180000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function powershell(args) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout: 180000, windowsHide: true });
  assert.equal(r.status, 0, `powershell 실패:\n${r.stdout}\n${r.stderr}`);
  return r.stdout.trim();
}

// 이미지 크기 "w h" 다음 줄부터 점 "x,y" 마다 "r g b", 사각형 "x,y,w,h" 마다 흰색(>200) 픽셀 수
function inspect(file, ...probes) {
  const script = path.join(base, 'inspect.ps1');
  fs.writeFileSync(script, [
    'Add-Type -AssemblyName System.Drawing',
    '$b = New-Object System.Drawing.Bitmap $args[0]; Write-Output ("{0} {1}" -f $b.Width, $b.Height)',
    'foreach ($a in $args[1..($args.Count - 1)]) { $v = [int[]]($a -split ",")',
    '  if ($v.Count -eq 2) { $p = $b.GetPixel($v[0], $v[1]); Write-Output ("{0} {1} {2}" -f $p.R, $p.G, $p.B) }',
    '  else { $c = 0; for ($x = $v[0]; $x -lt $v[0] + $v[2]; $x++) { for ($y = $v[1]; $y -lt $v[1] + $v[3]; $y++) { $p = $b.GetPixel($x, $y); if ($p.R -gt 200 -and $p.G -gt 200 -and $p.B -gt 200) { $c++ } } }; Write-Output $c } }',
    '$b.Dispose()', ''].join('\n'));
  return powershell(['-File', script, file, ...probes]).split(/\r?\n/).map((l) => l.trim().split(' ').map(Number));
}

const isRed = ([r, g, b]) => r > 180 && g < 80 && b < 80;
const isGreen = ([r, g, b]) => g > 180 && r < 80 && b < 80;
const isBlue = ([r, g, b]) => b > 180 && r < 80 && g < 80;

try {
  const video = path.join(base, '시험 영상.mp4');
  const made = powershell(['-File', path.join(DIR, 'make-test-video.ps1'), '-OutFile', video]);
  assert.ok(fs.existsSync(video), `시험 영상이 안 만들어짐: ${made}`);

  // 오른쪽 절반 크롭, 2열, 칸 폭 100(높이 150): 0.25·0.75 빨강, 1.25·1.75 파랑. 시트 206x306
  const sheet = path.join(base, 'out', '시트.jpg');
  let r = run(video, '--start', '0.25', '--step', '0.5', '--crop', '160,0,160,240', '--cols', '2', '--cell-width', '100', '--out', sheet);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('원본 320x240'), r.out);
  assert.ok(r.out.includes(`시트: ${sheet} (206x306)`), r.out);
  assert.ok(r.out.includes('4장 2열 x 2행'), r.out);
  assert.ok(r.out.includes('  0.250  0.750') && r.out.includes('  1.250  1.750'), r.out);
  const centers = [[52, 77], [154, 77], [52, 229], [154, 229]].map((p) => p.join(','));
  // 라벨 사각형(칸 왼쪽 위)과 라벨 없는 칸 아래쪽 같은 크기 영역
  const [size, ...px] = inspect(sheet, ...centers, '2,2,60,16', '2,130,60,16');
  assert.deepEqual(size, [206, 306]);
  assert.ok(isRed(px[0]) && isRed(px[1]), `앞 두 칸이 빨강(오른쪽 절반)이 아님: ${px[0]} / ${px[1]}`);
  assert.ok(isBlue(px[2]) && isBlue(px[3]), `뒤 두 칸이 파랑이 아님: ${px[2]} / ${px[3]}`);
  assert.ok(px[4][0] > 10, `시각 라벨 글자(흰색) 없음: ${px[4][0]}`);
  assert.equal(px[5][0], 0, '라벨 밖에 흰색 픽셀');

  // 왼쪽 절반 크롭이면 초록
  r = run(video, '--start', '0.5', '--end', '0.5', '--crop', '0,0,160,240', '--out', sheet);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('칸 160x240, 1장 1열 x 1행'), r.out);
  const [size1, center] = inspect(sheet, '82,170');
  assert.deepEqual(size1, [164, 244]);
  assert.ok(isGreen(center), `왼쪽 절반 크롭이 초록이 아님: ${center}`);

  // 크롭 없음·기본 열(√4=2)·기본 칸 폭(원본 320)·기본 출력 경로, Git Bash 경로(/c/...)도 읽음
  const bashPath = (p) => p.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');
  const defOut = path.join(os.tmpdir(), 'video-contact-sheet', '시험 영상_0_25-end_0_5.jpg');
  cleanup.push(defOut);
  fs.rmSync(defOut, { force: true });
  r = run(bashPath(video), '--start', '0.25', '--step', '0.5');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(`시트: ${defOut} (646x486)`), r.out);
  assert.ok(fs.existsSync(defOut), '기본 경로에 시트 없음');
  const [, c0, c1] = inspect(defOut, '100,120', '250,120');
  assert.ok(isGreen(c0) && isRed(c1), `전체 프레임이 아님: ${c0} / ${c1}`);

  // 영상 길이 이후 구간: 시트 없이 0
  r = run(video, '--start', '5', '--out', path.join(base, 'none.jpg'));
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('시트를 만들지 않음'), r.out);
  assert.ok(!fs.existsSync(path.join(base, 'none.jpg')));

  // 영상이 아닌 파일: 추출 실패 1
  const notVideo = path.join(base, 'bad.mp4');
  fs.writeFileSync(notVideo, 'not a video');
  r = run(notVideo, '--out', sheet);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('프레임 추출 실패'), r.out);

  // 입력 오류 2 (원본 밖 크롭·너무 큰 시트는 추출 후 판정)
  for (const args of [
    [],
    [path.join(base, 'none.mp4')],
    [video, '--step', '0'],
    [video, '--start', '2', '--end', '1'],
    [video, '--crop', '1,2,3'],
    [video, '--crop', '-1,0,10,10'],
    [video, '--crop', '0,0,1,10'],
    [video, '--cols', '0'],
    [video, '--cell-width', '10'],
    [video, '--out', 'x.png'],
    [video, '--end', '400'],
    [video, '--fps', '30'],
    [video, '--crop', '200,0,160,240', '--out', sheet],
    [video, '--step', '0.04', '--end', '1.96', '--cols', '50', '--cell-width', '1920', '--out', sheet],
  ]) {
    r = run(...args);
    assert.equal(r.code, 2, `${args.join(' ')} → ${r.code}\n${r.out}`);
  }
  console.log('video-contact-sheet 테스트 통과');
} finally {
  fs.rmSync(base, { recursive: true, force: true });
  for (const f of cleanup) fs.rmSync(f, { force: true });
}
