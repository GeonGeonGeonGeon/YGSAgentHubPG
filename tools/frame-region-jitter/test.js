// frame-region-jitter 테스트: node tools/frame-region-jitter/test.js (종료 코드 0 이면 통과)
// 매끈한 무늬를 알려진 서브픽셀만큼 옮긴 PNG 프레임 8장(왼쪽 절반만 움직임, 오른쪽 절반 고정, 200x120)을 만들어
// 추적 이동량·고주파 RMS·CSV·타일 크기·배율 자동 축소·탐색 끝 경고·오류 종료 코드를 확인. 끝나면 임시 파일 삭제
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(DIR, 'run.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-region-jitter-test-'));
const W = 200, H = 120;
const SX = [0, 0.5, -0.5, 1.25, -1, 0.75, 0, 2];
const SY = [0, -0.25, 0.5, 0, 1, -0.75, 0.3, -1.5];

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function writePng(file, w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Math.max(0, Math.min(255, Math.round(pixel(x, y))));
    raw.fill(v, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const pattern = (x, y) => 128 + 50 * Math.sin(0.35 * x + 0.12 * y) + 35 * Math.cos(0.1 * x - 0.31 * y) + 20 * Math.sin(0.22 * x + 0.27 * y + 1);
const pngSize = (file) => { const b = fs.readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', timeout: 180000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// 기대 고주파 RMS (run.js 와 같은 5프레임 가운데 이동평균)
function hfRms(a) {
  const hp = a.map((v, i) => { const s = a.slice(Math.max(0, i - 2), Math.min(a.length, i + 3)); return v - s.reduce((p, q) => p + q, 0) / s.length; });
  return Math.sqrt(hp.reduce((p, v) => p + v * v, 0) / hp.length);
}

try {
  const frames = path.join(base, '프레임 테스트');
  fs.mkdirSync(frames);
  SX.forEach((sx, i) => writePng(path.join(frames, `f_${(i * 0.1).toFixed(3).padStart(7, '0')}.png`), W, H,
    (x, y) => (x < 100 ? pattern(x - sx, y - SY[i]) : pattern(x + 7, y + 3))));
  const out = path.join(base, 'out');

  // 1) 정상: 움직이는 영역 이동량이 실제와 0.05px 안(최대 오차 출력), 고정 영역은 거의 0
  let r = run(frames, '--region', 'move=25,30,50,50', '--region', 'still=125,30,50,50', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /이미지 200x120/);
  const csv = fs.readFileSync(path.join(out, 'motion.csv'), 'utf8').replace(/^\uFEFF/, '').trim().split('\n');
  assert.equal(csv[0], 'frame,label,time,region,dx,dy,hf_dx,hf_dy,mse,edge');
  assert.equal(csv.length, 1 + SX.length * 2);
  const rowsOf = (name) => csv.slice(1).map((l) => l.split(',')).filter((c) => c[3] === name);
  let maxErr = 0;
  rowsOf('move').forEach((c, i) => {
    maxErr = Math.max(maxErr, Math.abs(Number(c[4]) - SX[i]), Math.abs(Number(c[5]) - SY[i]));
    assert.ok(Math.abs(Number(c[4]) - SX[i]) < 0.05 && Math.abs(Number(c[5]) - SY[i]) < 0.05, `move ${i}: ${c[4]},${c[5]} 기대 ${SX[i]},${SY[i]}`);
    assert.equal(c[2], String(Number((i * 0.1).toFixed(3))));
  });
  rowsOf('still').forEach((c, i) => assert.ok(Math.abs(Number(c[4])) < 0.05 && Math.abs(Number(c[5])) < 0.05, `still ${i}: ${c[4]},${c[5]}`));
  const hf = (name) => Number(new RegExp(`- ${name} .*?합 ([\\d.]+)`).exec(r.out)[1]);
  const expectHf = Math.hypot(hfRms(SX), hfRms(SY));
  assert.ok(Math.abs(hf('move') - expectHf) < 0.1, `move 고주파 RMS ${hf('move')} 기대 ${expectHf.toFixed(2)}`);
  assert.ok(hf('still') < 0.05, `still 고주파 RMS ${hf('still')}`);
  assert.match(r.out, /0\.700s \| 2\.\d\d,-1\.\d\d \| /);
  assert.doesNotMatch(r.out, /탐색 끝 도달/);
  // 타일: 8장 → 8열 1행, 배율 4 → 50*4*8 x 50*4
  assert.deepEqual(pngSize(path.join(out, 'tile_move.png')), [1600, 200]);
  assert.deepEqual(pngSize(path.join(out, 'tile_still.png')), [1600, 200]);

  // 2) --cols 3 → 3열 3행(배율 32 그대로), 열이 많으면 배율을 16000px 안으로 자동 축소(80*8*배율 ≤ 16000 → 25)
  r = run(frames, '--region', 'big=110,10,80,80', '--cols', '3', '--scale', '32', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(pngSize(path.join(out, 'tile_big.png')), [80 * 32 * 3, 80 * 32 * 3]);
  r = run(frames, '--region', 'big=110,10,80,80', '--scale', '32', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /타일 배율 25x \(8열\)/);
  assert.deepEqual(pngSize(path.join(out, 'tile_big.png')), [80 * 25 * 8, 80 * 25]);

  // 3) 탐색 범위(±1)보다 큰 이동 → 경고, 이름 없는 영역은 r1
  r = run(frames, '--region', '25,30,50,50', '--search', '1', '--out', out);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /- r1 .*탐색 끝 도달 \d+프레임/);

  // 4) 오류: 입력 2
  assert.equal(run(path.join(base, '없음'), '--region', '1,1,10,10').code, 2);
  assert.equal(run(frames).code, 2);
  assert.equal(run(frames, '--region', '1,2,3').code, 2);
  assert.equal(run(frames, '--region', 'a=25,30,50,50', '--region', 'a=125,30,50,50').code, 2);
  assert.equal(run(frames, '--region', '25,30,50,50', '--window', '4').code, 2);
  r = run(frames, '--region', '170,30,50,50', '--out', out);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /이미지 200x120 밖/);
  const mixed = path.join(base, 'mixed');
  fs.mkdirSync(mixed);
  writePng(path.join(mixed, 'a.png'), W, H, pattern);
  writePng(path.join(mixed, 'b.png'), W + 10, H, pattern);
  r = run(mixed, '--region', '25,30,50,50', '--out', out);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /프레임 크기가 다름/);

  // 5) 쉼표가 든 파일 이름 → CSV 라벨 칸을 따옴표로 감싸 열 수 유지 (Windows 파일 이름에는 " 가 못 들어감)
  const named = path.join(base, 'named');
  fs.mkdirSync(named);
  writePng(path.join(named, 'shot,closeup.png'), W, H, pattern);
  writePng(path.join(named, 'take,2.png'), W, H, pattern);
  r = run(named, '--region', '25,30,50,50', '--out', out);
  assert.equal(r.code, 0, r.out);
  const namedCsv = fs.readFileSync(path.join(out, 'motion.csv'), 'utf8').trim().split('\n').slice(1);
  assert.match(namedCsv[0], /^0,"shot,closeup",,r1,[^,"]+(,[^,"]+){5}$/);
  assert.match(namedCsv[1], /^1,"take,2",,r1,/);

  // 6) 이미지가 아닌 파일 → 1
  const broken = path.join(base, 'broken');
  fs.mkdirSync(broken);
  writePng(path.join(broken, 'a.png'), W, H, pattern);
  fs.writeFileSync(path.join(broken, 'b.png'), 'not an image');
  r = run(broken, '--region', '25,30,50,50', '--out', out);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /추적 실패/);

  console.log(`frame-region-jitter 테스트 통과 (이동량 최대 오차 ${maxErr.toFixed(3)}px)`);
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}
