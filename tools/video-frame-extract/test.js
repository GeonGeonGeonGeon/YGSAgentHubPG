// video-frame-extract 테스트: node tools/video-frame-extract/test.js (종료 코드 0 이면 통과)
// WinRT 로 2초 시험 영상(0~1초 빨강, 1~2초 파랑, 320x240)을 만들어 run.js 로 추출한 뒤
// 프레임 수·파일 이름·크기·시각별 색과 입력 오류 종료 코드를 확인. 끝나면 임시 폴더 삭제
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(DIR, 'run.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'video-frame-extract-test-'));

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', timeout: 180000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function powershell(args) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', timeout: 180000, windowsHide: true });
  assert.equal(r.status, 0, `powershell 실패:\n${r.stdout}\n${r.stderr}`);
  return r.stdout.trim();
}

// 각 jpg 의 크기와 가운데 픽셀 색을 "w x h r g b" 로
function inspect(files) {
  const script = path.join(base, 'inspect.ps1'); // -Command 는 뒤 인자를 명령 문자열에 붙여버려 -File 로 넘김
  fs.writeFileSync(script, 'Add-Type -AssemblyName System.Drawing\nforeach ($f in $args) { $b = New-Object System.Drawing.Bitmap $f; '
    + '$p = $b.GetPixel([int]($b.Width / 2), [int]($b.Height / 2)); Write-Output ("{0} {1} {2} {3} {4}" -f $b.Width, $b.Height, $p.R, $p.G, $p.B); $b.Dispose() }\n');
  return powershell(['-File', script, ...files]).split(/\r?\n/).map((l) => l.trim().split(' ').map(Number));
}

try {
  const video = path.join(base, '시험 영상.mp4');
  const made = powershell(['-File', path.join(DIR, 'make-test-video.ps1'), '-OutFile', video]);
  assert.ok(fs.existsSync(video), `시험 영상이 안 만들어짐: ${made}`);

  // 0.25초부터 0.5초 간격: 0.25·0.75(빨강), 1.25·1.75(파랑). 지난 실행 프레임은 지우고 다른 파일은 남겨야 함
  const out = path.join(base, 'out');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'f_009.000.jpg'), 'old');
  fs.writeFileSync(path.join(out, 'keep.txt'), 'keep');
  let r = run(video, '--start', '0.25', '--step', '0.5', '--width', '160', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('길이 2.000초, 원본 320x240'), r.out);
  assert.ok(r.out.includes('프레임 4장'), r.out);
  const names = ['f_000.250.jpg', 'f_000.750.jpg', 'f_001.250.jpg', 'f_001.750.jpg'];
  assert.deepEqual(fs.readdirSync(out).filter((n) => n.endsWith('.jpg')).sort(), names);
  assert.ok(fs.existsSync(path.join(out, 'keep.txt')), '다른 파일까지 지움');
  for (const n of names) assert.ok(r.out.includes(path.join(out, n)), `출력에 ${n} 경로 없음:\n${r.out}`);
  const px = inspect(names.map((n) => path.join(out, n)));
  px.forEach(([w, h, red, g, b], i) => {
    assert.equal(w, 160); assert.equal(h, 120); // 원본 4:3 비율 유지
    const wantRed = i < 2;
    assert.ok(wantRed ? red > 180 && b < 80 : b > 180 && red < 80, `${names[i]} 색이 틀림: rgb(${red},${g},${b})`);
    assert.ok(g < 80, `${names[i]} 초록 성분 이상: ${g}`);
  });

  // 구간 끝 포함(0.9~1.1, 0.1 간격 → 3장, 누적 오차로 빠지지 않음), 폭 0 은 원본 크기
  r = run(video, '--start', '0.9', '--end', '1.1', '--step', '0.1', '--width', '0', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(fs.readdirSync(out).filter((n) => n.endsWith('.jpg')).sort(), ['f_000.900.jpg', 'f_001.000.jpg', 'f_001.100.jpg']);
  assert.deepEqual(inspect([path.join(out, 'f_000.900.jpg')])[0].slice(0, 2), [320, 240]);

  // Git Bash 경로(/c/...)가 셸 변환 없이 들어와도 C:\... 로 읽음 (spawnSync 는 셸을 안 거쳐 그대로 전달)
  const bashPath = (p) => p.replace(/^([A-Za-z]):\\/, (_, d) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');
  r = run(bashPath(video), '--start', '1.5', '--end', '1.5', '--out', bashPath(out));
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(path.join(out, 'f_001.500.jpg')), r.out);
  assert.deepEqual(fs.readdirSync(out).filter((n) => n.endsWith('.jpg')), ['f_001.500.jpg']);

  // 영상 길이 이후 구간: 성공이지만 0장
  r = run(video, '--start', '5', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes('프레임 0장'), r.out);

  // 영상이 아닌 파일: 추출 실패 1
  const notVideo = path.join(base, 'bad.mp4');
  fs.writeFileSync(notVideo, 'not a video');
  r = run(notVideo, '--out', out);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.out.includes('추출 실패'), r.out);

  // 입력 오류 2
  for (const args of [
    [],
    [path.join(base, 'none.mp4')],
    [video, '--step', '0'],
    [video, '--start', '2', '--end', '1'],
    [video, '--width', '10'],
    [video, '--step', 'abc'],
    [video, '--fps', '30'],
    [video, '--end', '200', '--step', '0.1'],
  ]) {
    r = run(...args);
    assert.equal(r.code, 2, `${args.join(' ')} → ${r.code}\n${r.out}`);
  }
  console.log('video-frame-extract 테스트 통과');
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
