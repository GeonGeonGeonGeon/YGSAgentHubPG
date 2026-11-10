// 탐색 서브에이전트 가벼운 모델 고정 (설정 lightExploreSubagents)
// 프로젝트(<작업 폴더>/.claude/agents)·사용자(~/.claude/agents) 서브에이전트 중 파일 수정 도구가 없고 model 이 없거나 inherit 인 것은
// 부모 모델(대개 opus)을 물려받아 비싸게 돈다. 같은 이름으로 --agents 에 넘기면 CLI 가 파일 정의 대신 이것을 쓰므로(--agents 가 우선)
// 같은 설명·지시·도구에 model 만 haiku 로 바꿔 넘김. 허브 목적별 서브에이전트(yulgang.js)는 이미 모델을 명시해 대상 아님
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LIGHT_SUBAGENT_MODEL = 'haiku';
const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
// 이 키만 있는 정의만 옮김 (그 밖의 설정 permissionMode·hooks·skills 등이 있으면 덮어쓰면 사라지므로 손대지 않음)
const COPYABLE_KEYS = new Set(['name', 'description', 'tools', 'model', 'color']);
// 정의 전문이 명령줄 인자로 넘어가므로(Windows 명령줄 32767자) 덮어쓸 정의 JSON 합계 상한. 넘는 것은 그대로 둠
export const LIGHT_AGENTS_MAX_CHARS = 12000;

// 단순 YAML 머리말(key: value 한 줄씩)만 읽음. 여러 줄 값 등 다른 형식이면 null
export function parseAgentFile(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!pair) return null;
    fields[pair[1]] = pair[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return { fields, prompt: match[2].trim() };
}

// 가벼운 모델로 덮어쓸 정의면 { name, definition }, 아니면 null
export function lightDefinition(parsed) {
  if (!parsed) return null;
  const { fields, prompt } = parsed;
  if (!fields.name || !fields.description || !prompt) return null;
  if (Object.keys(fields).some((key) => !COPYABLE_KEYS.has(key))) return null;
  if (fields.model && fields.model !== 'inherit') return null;
  // tools 가 없으면 모든 도구(수정 포함)를 물려받으므로 읽기 전용이 아님
  const tools = (fields.tools ?? '').split(',').map((tool) => tool.trim()).filter(Boolean);
  if (!tools.length || tools.some((tool) => WRITE_TOOLS.includes(tool))) return null;
  return { name: fields.name, definition: { description: fields.description, prompt, tools, model: LIGHT_SUBAGENT_MODEL } };
}

// [{ name, definition }] 덮어쓸 수 없는 정의도 이름은 남김 (definition null, 같은 이름의 하위 순위 정의를 대신 덮어쓰지 않게)
function readAgentDir(dir) {
  let files;
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.md')).sort();
  } catch {
    return [];
  }
  return files.map((file) => {
    try {
      const text = fs.readFileSync(path.join(dir, file), 'utf8');
      const parsed = parseAgentFile(text);
      const name = parsed?.fields.name ?? /^name:\s*['"]?([^'"\r\n]+)/m.exec(text)?.[1]?.trim();
      return name ? { name, definition: lightDefinition(parsed)?.definition ?? null } : null;
    } catch {
      return null;
    }
  }).filter(Boolean);
}

// { 이름: 정의 } (--agents 에 넘길 것). 프로젝트 정의가 같은 이름의 사용자 정의보다 우선 (CLI 와 같은 순서)
// exclude: 이미 넘기는 이름(허브 목적별 서브에이전트), maxChars: JSON 합계 상한
export function lightModelAgents(cwd, { home = os.homedir(), exclude = [], maxChars = LIGHT_AGENTS_MAX_CHARS } = {}) {
  const byName = new Map();
  for (const { name, definition } of [...readAgentDir(path.join(home, '.claude', 'agents')), ...readAgentDir(path.join(cwd, '.claude', 'agents'))]) byName.set(name, definition);
  const result = {};
  let used = 0;
  for (const [name, definition] of byName) {
    if (!definition || exclude.includes(name)) continue;
    const size = JSON.stringify(definition).length + name.length;
    if (used + size > maxChars) continue;
    used += size;
    result[name] = definition;
  }
  return result;
}
