import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blameFile } from './blame.js';

const tool = (name, input, at, seq) => ({ kind: 'tool', text: `${name} ${JSON.stringify(input)}`, at, seq });

test('lines go to the newest task that wrote them, unknown lines stay unowned', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blame-'));
  const file = path.join(dir, 'a.js');
  fs.writeFileSync(file, 'const a = 1;\nconst b = 2;\n// 사람이 넣은 줄\nfunction longerName() { return a + b; }\n');
  const first = {
    id: 's1', kind: 'single', title: '처음 작성', cwd: dir, events: [
      { kind: 'user', text: '파일 만들어', seq: 0 },
      tool('Write', { file_path: 'a.js', content: 'const a = 1;\nconst b = 0;\nfunction longerName() { return a + b; }\n' }, '2026-10-01T00:00:00Z', 1),
    ],
  };
  const second = {
    id: 's2', kind: 'hub', title: '허브 수정', cwd: dir, events: [
      { kind: 'user', text: 'b 를 2 로', seq: 0 },
      { kind: 'user', text: '[Codex 의 검토 피드백]', relay: 'answer', relayKind: 'review', seq: 1 },
      tool('Edit', { file_path: file, old_string: 'const b = 0;', new_string: 'const b = 2;' }, '2026-10-02T00:00:00Z', 2),
      // 실패한 수정은 세지 않음
      { ...tool('Edit', { file_path: file, old_string: 'x', new_string: '// 사람이 넣은 줄' }, '2026-10-03T00:00:00Z', 3), toolUseId: 't1' },
      { kind: 'tool_result', toolUseId: 't1', isError: true, seq: 4 },
    ],
  };
  const result = blameFile([first, second], file);
  assert.equal(result.owners.length, 2);
  const ownerOf = (line) => result.owners[result.lineOwners[line]]?.sessionId ?? null;
  assert.equal(ownerOf(0), 's1');
  assert.equal(ownerOf(1), 's2');
  assert.equal(ownerOf(2), null);
  assert.equal(ownerOf(3), 's1');
  const hub = result.owners.find((owner) => owner.sessionId === 's2');
  assert.equal(hub.request, 'b 를 2 로');
  assert.equal(hub.relayed, 'Codex 검증 반영');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('files no task edited are refused', () => {
  assert.equal(blameFile([], path.join(os.tmpdir(), 'none.js')).status, 404);
});
