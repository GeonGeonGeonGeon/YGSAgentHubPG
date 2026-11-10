// Unity 회귀 테스트 모음: 통과한 즉석 실행 코드(unity_run)를 허브 data/unity-tests/ 에 보관해 두고 다시 실행 (README 4장 `Unity 에디터 연동`)
// 프로젝트에 테스트 스크립트를 남기지 않는다는 결정(2026-10-20)에 맞춰 코드는 허브에만 두고, 실행할 때마다 즉석 실행으로 만들었다 지움
// 기록 하나 = <id>.json { id, name, code, usings, timeoutSeconds, createdAt, updatedAt, lastRun: { result, at, reason } }
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const UNITY_TESTS_DIR = fileURLToPath(new URL('../data/unity-tests', import.meta.url));
const NAME_MAX_CHARS = 80;
const CODE_MAX_CHARS = 60_000;

const fileOf = (id) => path.join(UNITY_TESTS_DIR, `${id}.json`);
const validId = (id) => /^[a-f0-9]{12}$/.test(String(id));

export function listTests() {
  if (!fs.existsSync(UNITY_TESTS_DIR)) return [];
  return fs.readdirSync(UNITY_TESTS_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(UNITY_TESTS_DIR, name), 'utf8'));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

export const getTest = (id) => (validId(id) && fs.existsSync(fileOf(id)) ? JSON.parse(fs.readFileSync(fileOf(id), 'utf8')) : null);

// 같은 이름이 있으면 그 기록의 코드를 바꿈 (AI 가 같은 테스트를 고쳐 다시 저장)
export function saveTest({ name, code, usings = [], timeoutSeconds = 120 }) {
  const cleanName = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX_CHARS);
  if (!cleanName) throw new Error('테스트 이름이 비어 있음');
  if (typeof code !== 'string' || !code.trim()) throw new Error('code 가 비어 있음');
  if (code.length > CODE_MAX_CHARS) throw new Error(`code 가 너무 김 (최대 ${CODE_MAX_CHARS}자)`);
  fs.mkdirSync(UNITY_TESTS_DIR, { recursive: true });
  const now = new Date().toISOString();
  const existing = listTests().find((test) => test.name === cleanName);
  const test = {
    ...(existing ?? { id: crypto.randomBytes(6).toString('hex'), createdAt: now }),
    name: cleanName,
    code,
    usings: (Array.isArray(usings) ? usings : []).map(String).filter(Boolean).slice(0, 20),
    timeoutSeconds: Math.max(5, Math.min(Math.round(Number(timeoutSeconds)) || 120, 600)),
    updatedAt: now,
  };
  fs.writeFileSync(fileOf(test.id), JSON.stringify(test, null, 2));
  return test;
}

export function recordRun(id, result) {
  const test = getTest(id);
  if (!test) return null;
  test.lastRun = { result: result.result ?? result.status, at: new Date().toISOString(), reason: String(result.reason ?? result.errors?.join('\n') ?? '').slice(0, 1000) };
  fs.writeFileSync(fileOf(id), JSON.stringify(test, null, 2));
  return test;
}

export function deleteTest(id) {
  if (!validId(id)) return false;
  fs.rmSync(fileOf(id), { force: true });
  return true;
}
