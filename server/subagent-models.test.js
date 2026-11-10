import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lightDefinition, lightModelAgents, parseAgentFile } from './subagent-models.js';

const agentFile = (fields, body = '찾아서 위치만 보고합니다.') => `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n\n${body}\n`;
const writeAgents = (dir, files) => {
  fs.mkdirSync(path.join(dir, '.claude', 'agents'), { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, '.claude', 'agents', `${name}.md`), text);
};

test('읽기 전용·모델 미지정 정의만 haiku 로 덮어씀', () => {
  const light = lightDefinition(parseAgentFile(agentFile({ name: 'findsa', description: '찾기: 위치 추적', tools: 'Read, Grep, Glob, Bash' })));
  assert.deepEqual(light, { name: 'findsa', definition: { description: '찾기: 위치 추적', prompt: '찾아서 위치만 보고합니다.', tools: ['Read', 'Grep', 'Glob', 'Bash'], model: 'haiku' } });
  assert.equal(lightDefinition(parseAgentFile(agentFile({ name: 'a', description: 'd', tools: 'Read, Edit' }))), null);
  assert.equal(lightDefinition(parseAgentFile(agentFile({ name: 'a', description: 'd' }))), null);
  assert.equal(lightDefinition(parseAgentFile(agentFile({ name: 'a', description: 'd', tools: 'Read', model: 'sonnet' }))), null);
  assert.ok(lightDefinition(parseAgentFile(agentFile({ name: 'a', description: 'd', tools: 'Read', model: 'inherit' }))));
  assert.equal(lightDefinition(parseAgentFile(agentFile({ name: 'a', description: 'd', tools: 'Read', permissionMode: 'plan' }))), null);
  assert.equal(parseAgentFile('---\nname: a\ntools:\n  - Read\n---\nx'), null);
});

test('프로젝트 정의가 사용자 정의보다 우선하고, 상한·제외 이름을 지킴', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'light-agents-'));
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  writeAgents(home, {
    findsa: agentFile({ name: 'findsa', description: '사용자 찾기', tools: 'Read' }),
    docsa: agentFile({ name: 'docsa', description: '사용자 문서', tools: 'Read' }),
    usersa: agentFile({ name: 'usersa', description: '사용자 전용', tools: 'Grep' }),
  });
  writeAgents(project, {
    findsa: agentFile({ name: 'findsa', description: '프로젝트 찾기', tools: 'Read, Grep' }),
    docsa: agentFile({ name: 'docsa', description: '프로젝트 문서', tools: 'Read, Write' }),
    'code-explorer': agentFile({ name: 'code-explorer', description: '겹침', tools: 'Read' }),
  });
  const agents = lightModelAgents(project, { home, exclude: ['code-explorer'] });
  assert.deepEqual(Object.keys(agents).sort(), ['findsa', 'usersa']);
  assert.equal(agents.findsa.description, '프로젝트 찾기');
  // 프로젝트 docsa 는 수정 도구가 있어 덮어쓰지 않고, 같은 이름의 사용자 정의도 쓰지 않음
  assert.equal(agents.docsa, undefined);
  assert.deepEqual(Object.keys(lightModelAgents(project, { home, maxChars: 100 })).length, 1);
  assert.deepEqual(lightModelAgents(path.join(root, 'none'), { home: path.join(root, 'none') }), {});
  fs.rmSync(root, { recursive: true, force: true });
});
