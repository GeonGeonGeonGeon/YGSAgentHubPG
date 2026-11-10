import assert from 'node:assert/strict';
import test from 'node:test';
import { buildScratchSource } from './unity-scratch.js';

test('즉석 실행 소스: AI 코드·using·실행 ID 를 채우고 코드 시작 줄을 돌려줌', () => {
  const { source, codeStartLine, codeLineCount } = buildScratchSource({
    code: 'yield return ClickUI("HUD/Skill1");\nExpect(true, "ok");',
    usings: ['Shinzi', 'using TMPro;'],
    runId: 'abc123def456',
    timeoutSeconds: 90,
    resultPath: 'C:\\Temp\\agenthub-unity\\abc123def456.json',
  });
  const lines = source.split('\n');
  assert.equal(lines[codeStartLine - 1], 'yield return ClickUI("HUD/Skill1");');
  assert.equal(codeLineCount, 2);
  assert.ok(lines.includes('using Shinzi;'));
  assert.ok(lines.includes('using TMPro;'));
  assert.ok(source.includes('RunId = "abc123def456"'));
  assert.ok(source.includes('TimeoutSeconds = 90;'));
  assert.ok(source.includes('ResultPath = @"C:\\Temp\\agenthub-unity\\abc123def456.json"'));
  assert.ok(!/__(CODE|USINGS|RUN_ID|TIMEOUT|RESULT_PATH)__/.test(source));
});
