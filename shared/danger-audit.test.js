import test from 'node:test';
import assert from 'node:assert/strict';
import { auditShellCommands, dangerReason } from './danger-commands.js';

const bash = (command, extra = {}) => ({ kind: 'tool', text: `Bash ${JSON.stringify({ command })}`, at: '2026-10-23T00:00:00Z', ...extra });

test('위험 명령 감사: 실행 전 확인보다 넓게(rm·git reset·rebase·--force) 잡고, 확인 훅 기준은 그대로', () => {
  assert.equal(dangerReason('rm tmp.txt'), null);
  assert.match(dangerReason('rm tmp.txt', 0, true), /삭제/);
  assert.match(dangerReason('git reset HEAD~1', 0, true), /git reset/);
  assert.match(dangerReason('git -C repo rebase main', 0, true), /rebase/);
  assert.match(dangerReason('git commit --amend -m x', 0, true), /amend/);
  assert.match(dangerReason('npm install --force', 0, true), /--force/);
  assert.match(dangerReason('powershell -Command "Remove-Item a.txt"', 0, true), /삭제/);
  assert.equal(dangerReason('git restore --staged a.js', 0, true), null);
  assert.equal(dangerReason('git status && npm test', 0, true), null);
});

test('위험 명령 감사: 작업 기록에서 Bash·PowerShell·Codex shell 을 모으고 실패·검증 AI 를 표시', () => {
  const events = [
    bash('git reset --hard HEAD', { toolUseId: 'a' }),
    { kind: 'tool_result', toolUseId: 'a', isError: true, text: '거부됨' },
    { kind: 'tool', text: 'shell rm -rf build', source: 'Codex 검증' },
    { kind: 'tool', text: `PowerShell ${JSON.stringify({ command: 'Get-ChildItem' })}` },
    bash('ls'),
    { kind: 'text', text: 'rm -rf 는 쓰지 않음' },
  ];
  const found = auditShellCommands(events);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((item) => [item.danger, item.failed, item.source]), [[true, true, null], [true, false, 'Codex 검증']]);
});

test('위험 명령 감사: 결과 없는 Codex MCP·file_change 호출이 다음 셸 결과를 가로채지 않음', () => {
  const found = auditShellCommands([
    { kind: 'tool', text: 'mcp codegraph.search {}' },
    { kind: 'tool', text: 'file_change update a.js' },
    { kind: 'tool', text: 'web_search 검색어' },
    { kind: 'tool', text: 'shell_change {"files":[]}' },
    { kind: 'tool', text: 'shell rm -rf build' },
    { kind: 'tool_result', isError: true, text: '실패' },
  ]);
  assert.equal(found.length, 1);
  assert.equal(found[0].failed, true);
});
