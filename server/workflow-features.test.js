// 분리 실행 (2026-10-23)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attachDetached } from './detached-run.js';

test('분리 실행: 출력 파일을 offset 뒤부터 줄 단위로 넘기고 끝 표시로 닫음, 입력은 파일로', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
  fs.writeFileSync(path.join(dir, 'out.jsonl'), '{"a":1}\n{"b":2}\n{"c"');
  const offsets = [];
  const child = attachDetached({ dir, offset: 8, onOffset: (offset) => offsets.push(offset) });
  const lines = [];
  const closed = new Promise((resolve) => child.on('close', resolve));
  child.onLines((line) => lines.push(line));
  child.stdin.write('hello');
  child.stdin.end();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual(lines, ['{"b":2}']);
  assert.deepEqual(offsets, [16]);
  assert.equal(fs.readFileSync(path.join(dir, 'in.data'), 'utf8'), 'hello');
  assert.ok(fs.existsSync(path.join(dir, 'in.end')));
  fs.appendFileSync(path.join(dir, 'out.jsonl'), ':3}\n');
  fs.writeFileSync(path.join(dir, 'exit.json'), JSON.stringify({ code: 0 }));
  assert.equal(await closed, 0);
  assert.deepEqual(lines, ['{"b":2}', '{"c":3}']);
});
