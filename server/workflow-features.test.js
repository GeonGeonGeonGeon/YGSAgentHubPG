// 레시피 · 자리 비움 · 단계 실행 · 코드 지도 · 분리 실행 (2026-10-23)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_RECIPES, recipeContext, sanitizeRecipes, stepPrompt as recipeStepPrompt, stepTitle } from './recipes.js';
import { AWAY_DECISIONS_MAX, AWAY_PROMPT, createAwayMode } from './away-mode.js';
import { createStepRunner, stepPrompt } from './step-runner.js';
import { parseCallers, parseSymbolMap, touchedFiles } from './code-map.js';
import { attachDetached } from './detached-run.js';

test('sanitizeRecipes: 빈 단계 버림, 단계 없는 레시피 버림, 이름·id 채움', () => {
  const [recipe] = sanitizeRecipes([{ name: '  흐름 ', steps: [{ title: '조사', prompt: ' 목표 {goal} ' }, { title: '빈', prompt: '  ' }] }, { name: '없음', steps: [] }]);
  assert.equal(recipe.name, '흐름');
  assert.ok(recipe.id);
  assert.deepEqual(recipe.steps, [{ title: '조사', prompt: '목표 {goal}' }]);
  assert.equal(sanitizeRecipes(DEFAULT_RECIPES)[0].steps.length, 4);
});

test('recipe stepPrompt·stepTitle·recipeContext', () => {
  assert.equal(recipeStepPrompt({ prompt: '목표: {goal}\n하세요' }, '버그 X'), '목표: 버그 X\n하세요');
  assert.equal(recipeStepPrompt({ prompt: '하세요' }, '버그 X'), '목표: 버그 X\n\n하세요');
  assert.equal(stepTitle({ name: 'R', steps: [{ title: 'a' }, { title: 'b' }] }, 1), '[R] 2/2 b');
  const previous = { events: [{ kind: 'result', text: '앞 단계 보고' }, { kind: 'result', text: '검증', source: 'Codex 검증' }] };
  const context = recipeContext({ recipe: { name: 'R', step: 2, total: 3, previousId: 'p' } }, () => previous);
  assert.match(context, /앞 단계\(1\/3\)/);
  assert.match(context, /앞 단계 보고/);
  assert.equal(recipeContext({ recipe: { previousId: null } }, () => previous), '');
});

function awayFixture({ awayMode = true } = {}) {
  const sent = [];
  const approved = [];
  const stages = [];
  const away = createAwayMode({
    readSettings: () => ({ awayMode }),
    listSessions: () => [],
    approvePlan: (session) => approved.push(session.id),
    sendPrompt: (session, prompt) => sent.push([session.id, prompt]),
    publish: () => {},
    stage: (session, text) => stages.push(text),
  });
  return { away, sent, approved, stages };
}
const questionSession = (extra = {}) => ({ id: 's1', kind: 'single', status: 'completed', closed: false, archived: false, events: [{ kind: 'result', text: '어느 쪽으로 할까요?' }], ...extra });

test('자리 비움: 질문으로 끝나면 자동 답을 보내고 결정을 기록, 꺼져 있으면 그대로', () => {
  const off = awayFixture({ awayMode: false });
  off.away.handleTurnEnd(questionSession());
  assert.equal(off.sent.length, 0);
  const { away, sent } = awayFixture();
  const session = questionSession();
  away.handleTurnEnd(session);
  assert.deepEqual(sent, [['s1', AWAY_PROMPT]]);
  assert.equal(session.awayDecisions.length, 1);
  assert.equal(session.awayDecisions[0].answer, null);
  // 자동 답 지시가 끝나면 '대신 내린 결정' 소제목을 결정에 붙임
  session.events.push({ kind: 'result', text: '진행했습니다.\n## 대신 내린 결정\n- A 를 골랐음 (되돌리기 쉬움)' });
  away.handleTurnEnd(session, { prompt: AWAY_PROMPT });
  assert.match(session.awayDecisions[0].answer, /A 를 골랐음/);
  assert.equal(away.pendingList().length, 0);
});

test('자리 비움: 확인 안 한 결정이 한도면 멈추고, 질문 없는 계획은 자동 승인, 자율 개선 계획은 승인 안 함', () => {
  const { away, sent, approved, stages } = awayFixture();
  const session = questionSession({ awayDecisions: Array.from({ length: AWAY_DECISIONS_MAX }, (_, index) => ({ id: String(index), ack: false, kind: 'question' })) });
  away.handleTurnEnd(session);
  assert.equal(sent.length, 0);
  assert.match(stages.at(-1), /쌓여/);
  away.acknowledge(session);
  away.handleTurnEnd(session);
  assert.equal(sent.length, 1);
  const plan = questionSession({ id: 'p1', planPending: true, planReady: true, events: [{ kind: 'result', text: '계획입니다.' }] });
  away.handleTurnEnd(plan);
  assert.deepEqual(approved, ['p1']);
  away.handleTurnEnd({ ...plan, id: 'p2', improveRound: 1 });
  assert.deepEqual(approved, ['p1']);
  away.handleTurnEnd(plan, { autoApproved: true });
  assert.deepEqual(approved, ['p1']);
});

test('단계 실행: 항목마다 턴, 자동 확인 실패면 멈춤, 모두 통과면 합친 보고로 Codex 검증', async () => {
  const turns = [];
  let failOn = null;
  let verified = null;
  const session = { id: 't', kind: 'single', status: 'running', events: [], checklist: [{ id: 'a', label: 'A', status: 'pending' }, { id: 'b', label: 'B', status: 'pending', acceptance: '테스트 통과' }, { id: 'c', label: 'C', status: 'done' }] };
  const fakeSessions = {
    runTurn: async (target, adapter, prompt, onChange, displayText, extra) => {
      turns.push({ prompt, displayText, extra });
      // 작업 AI 가 지시받은 항목을 완료로 보고한 것처럼
      const id = prompt.match(/\(id: ([\w-]+)\)/)?.[1];
      target.checklist = target.checklist.map((item) => (item.id === id ? { ...item, status: 'done' } : item));
      return { held: true, status: 'completed', resultText: `보고 ${turns.length}` };
    },
    appendEvent: (target, event) => target.events.push(event),
    publish: () => {},
    settleTurn: (target) => { target.status = 'completed'; },
  };
  const runner = createStepRunner({
    sessions: fakeSessions,
    adapterOf: () => ({}),
    workerTurnOptions: () => ({}),
    runAutoChecks: async (target, work) => {
      target.autoChecks = failOn === turns.length ? [{ name: '테스트', ok: false, skipped: false, summary: '실패' }] : [{ name: '테스트', ok: true, skipped: false, summary: '통과' }];
      return work;
    },
    verifyWithCodex: async (target, work) => { verified = work.resultText; },
    onChange: () => {},
  });
  await runner.run(session);
  assert.equal(turns.length, 2);
  assert.deepEqual(turns[0].extra, {});
  assert.equal(turns[1].extra.relayKind, 'step');
  assert.match(turns[1].prompt, /\[단계 3\/3\].*"B".*완료 조건: 테스트 통과/);
  assert.equal(session.stepRun.passed, 3);
  assert.match(verified, /단계 2\/3: A[\s\S]*보고 1[\s\S]*단계 3\/3: B/);

  turns.length = 0;
  verified = null;
  failOn = 1;
  const second = { ...session, status: 'running', events: [], checklist: session.checklist.map((item) => ({ ...item, status: item.id === 'c' ? 'done' : 'pending' })) };
  await runner.run(second);
  assert.equal(turns.length, 1);
  assert.equal(second.stepRun.failedId, 'a');
  assert.equal(second.status, 'completed');
  assert.equal(verified, null);
  assert.equal(runner.run({ checklist: [{ id: 'x', status: 'done' }] }), null);

  // 자동 확인이 통과해도 그 항목의 완료 보고가 없으면 멈춤 · 선행 항목(dependsOn)이 먼저 · 이전 요청 항목·추정 항목은 실행 안 함
  turns.length = 0;
  failOn = null;
  const ordered = { id: 'o', kind: 'single', status: 'running', events: [], checklistRound: 2, checklist: [
    { id: 'old', label: 'OLD', status: 'pending', round: 1 }, { id: 'guess', label: 'G', status: 'pending', source: 'report', round: 2 },
    { id: 'p', label: 'P', status: 'pending', round: 2, dependsOn: ['q'] }, { id: 'q', label: 'Q', status: 'pending', round: 2 },
  ] };
  await runner.run(ordered);
  assert.deepEqual(turns.map((turn) => turn.prompt.match(/\(id: (\w+)\)/)[1]), ['q', 'p']);
  const unreported = { id: 'n', kind: 'single', status: 'running', events: [], checklist: [{ id: 'z', label: 'Z', status: 'pending' }] };
  const silent = createStepRunner({ ...{ sessions: { ...fakeSessions, runTurn: async () => ({ held: true, status: 'completed', resultText: '보고' }) } },
    adapterOf: () => ({}), workerTurnOptions: () => ({}), runAutoChecks: async (target, work) => { target.autoChecks = [{ name: '테스트', ok: true, skipped: false, summary: '통과' }]; return work; },
    verifyWithCodex: async () => { throw new Error('검증까지 가면 안 됨'); }, onChange: () => {} });
  await silent.run(unreported);
  assert.equal(unreported.stepRun.results[0].state, 'unconfirmed');
  assert.match(stepPrompt({ id: 'x', label: 'X', files: ['a.js'] }, { position: 1, total: 1, first: true }), /계획을 승인합니다[\s\S]*대상 파일: a\.js/);
});

test('단계 실행: 자동 확인도 완료 보고도 없으면 멈춤 · 자리 비움: 결정 한도면 계획도 자동 승인 안 함', async () => {
  const turns = [];
  const session = { id: 'u', kind: 'single', status: 'running', events: [], checklist: [{ id: 'a', label: 'A', status: 'pending' }, { id: 'b', label: 'B', status: 'pending' }] };
  const runner = createStepRunner({
    sessions: {
      runTurn: async () => { turns.push(1); return { held: true, status: 'completed', resultText: '보고' }; },
      appendEvent: (target, event) => target.events.push(event),
      publish: () => {},
      settleTurn: (target) => { target.status = 'completed'; },
    },
    adapterOf: () => ({}),
    workerTurnOptions: () => ({}),
    runAutoChecks: async (target, work) => { delete target.autoChecks; return work; },
    verifyWithCodex: async () => { throw new Error('검증까지 가면 안 됨'); },
    onChange: () => {},
  });
  await runner.run(session);
  assert.equal(turns.length, 1);
  assert.equal(session.stepRun.failedId, 'a');
  assert.equal(session.stepRun.results[0].state, 'unconfirmed');
  assert.equal(session.stepRun.passed, 0);

  const { away, approved } = awayFixture();
  const plan = questionSession({ planPending: true, planReady: true, events: [{ kind: 'result', text: '계획입니다.' }], awayDecisions: Array.from({ length: AWAY_DECISIONS_MAX }, (_, index) => ({ id: String(index), ack: false, kind: 'question' })) });
  away.handleTurnEnd(plan);
  assert.deepEqual(approved, []);
  assert.equal(plan.awayDecisions.length, AWAY_DECISIONS_MAX);
});

test('코드 지도: 심볼 지도·호출자 글 해석, 작업 기록에서 읽은·고친 파일 모음', () => {
  assert.deepEqual(parseSymbolMap('**a.js** — 2 symbols\n- `b` (function) (x) — :12\n- `A` (constant) = 1 — :5'), [{ name: 'A', kind: 'constant', line: 5 }, { name: 'b', kind: 'function', line: 12 }]);
  assert.deepEqual(parseCallers('**Callers of b (1 found)**\n\n- run (function) - server/x.js:31'), [{ name: 'run', kind: 'function', file: 'server/x.js', line: 31 }]);
  const root = path.resolve('/proj');
  const events = [
    { kind: 'tool', text: `Read ${JSON.stringify({ file_path: path.join(root, 'a.js'), offset: 10, limit: 5 })}`, at: '1' },
    { kind: 'tool', text: `Edit ${JSON.stringify({ file_path: path.join(root, 'b.js'), old_string: 'x', new_string: 'y' })}`, at: '2' },
    { kind: 'tool', text: `Read ${JSON.stringify({ file_path: path.join(root, '..', 'out.js') })}`, at: '3' },
  ];
  const files = touchedFiles(events, root, root);
  assert.deepEqual(files.map((file) => [file.file, file.edited]), [['a.js', false], ['b.js', true]]);
  assert.deepEqual(files[0].reads, [{ start: 10, end: 14 }]);
});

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
