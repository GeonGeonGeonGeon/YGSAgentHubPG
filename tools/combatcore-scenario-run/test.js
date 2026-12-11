// combatcore-scenario-run 테스트: node tools/combatcore-scenario-run/test.js (종료 코드 0 이면 통과)
// 시나리오 병합·검증·표 출력과 입력 오류 종료 코드(2)를 확인하고, dotnet SDK 와 YulGangS 프로젝트(YGS_PROJECT 또는 기본 경로)가 있으면
// 실제 CombatCoreC.dll 로 단죄·음수 HP(InvalidValue)·없는 필드·--dll/--cs 지정 실행까지 확인
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildScenarios, formatTable } from './run.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(here, 'run.js');
const PROJECT = process.env.YGS_PROJECT || 'C:/Users/Admin/Documents/YulGangS/YulGangS';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ccscen-test-'));
const run = (args, input) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', input, timeout: 600000 });

// 1. 시나리오 병합: 중첩·점 경로·참거짓·기본값·base 메타 덮어쓰기
const sc = buildScenarios({
  seeds: 5,
  base: { Attacker: { Attack: 100 }, 'Rules.DefenseValueK': 500, IsPve: true, defender: 'boss' },
  scenarios: [{ name: 'a', 'Attacker.Attack': 200, Matchup: 'PlayerVsMonster' }, { IsPve: false, seeds: 2, attacker: 'NORMAL' }],
});
assert.equal(sc.length, 2);
assert.deepEqual(sc[0], {
  name: 'a', attacker: 'prior', defender: 'boss', seeds: 5, requestId: 1, playerSeed: '0x59554C47414E47',
  set: [['Attacker.Attack', '200'], ['Rules.DefenseValueK', '500'], ['IsPve', '1'], ['Matchup', 'PlayerVsMonster']],
});
assert.equal(sc[1].name, '#2');
assert.equal(sc[1].attacker, 'normal');
assert.equal(sc[1].seeds, 2);
assert.deepEqual(sc[1].set.find(([k]) => k === 'IsPve'), ['IsPve', '0']);
assert.throws(() => buildScenarios({ scenarios: [] }), /비어/);
assert.throws(() => buildScenarios({ scenarios: [{ defender: 'king' }] }), /등급/);
assert.throws(() => buildScenarios({ scenarios: [{ seeds: 0 }] }), /seeds/);
assert.throws(() => buildScenarios({ scenarios: [{ Attacker: { Attack: [1] } }] }), /값은/);

// 2. 표: 입력 오류 줄은 열 너비에 안 들어가고, 오류 코드 개수·명중 수·피해 요약이 나옴
const table = formatTable([
  { name: '정상', seeds: 4, errors: {}, counts: { IsHit: 3, IsCritical: 1 }, dmgAvg: 10, dmgMin: 5, dmgMax: 20 },
  { name: '오류', seeds: 4, errors: { InvalidValue: 4 }, counts: { IsHit: 0, IsCritical: 0 }, dmgAvg: 0, dmgMin: 0, dmgMax: 0 },
  { name: 'x', inputError: '필드 없음: Attacker.Atack (아주 긴 설명이 붙어도 열 너비를 늘리지 않음)' },
]);
const tl = table.split('\n');
assert.match(tl[0], /^시나리오 \| ErrorCode +\| Hit \| Critical \| FinalDamage/);
assert.match(tl[2], /^정상 +\| Ok +\| 3\/4 \| 1\/4 +\| 10\/5\/20$/);
assert.match(tl[3], /InvalidValue×4/);
assert.match(tl[4], /^x +\| 입력 오류: 필드 없음/);
const cols = (s) => [...s].reduce((a, c) => a + (/[가-힣]/.test(c) ? 2 : 1), 0);
assert.equal(cols(tl[0].slice(0, tl[0].indexOf('| Hit'))), cols(tl[2].slice(0, tl[2].indexOf('| 3/4'))), '한글 두 칸 기준 열 정렬');

// 3. 입력 오류는 dotnet 없이 종료 2
assert.equal(run([]).status, 2);
assert.equal(run([path.join(base, 'none'), '-'], '{"scenarios":[{}]}').status, 2);
const fake = path.join(base, 'proj');
fs.mkdirSync(fake);
assert.equal(run([fake, '-'], '{}').status, 2, 'cs·dll 없는 프로젝트');
assert.equal(run(['--bogus', fake, '-']).status, 2);

// 4. 실제 DLL 실행 (dotnet SDK·YulGangS 프로젝트가 있을 때만)
const dll = path.join(PROJECT, 'Assets/Plugins/CombatC/Plugins/x86_64/CombatCoreC.dll');
const cs = path.join(PROJECT, 'Assets/Scripts/Formula/CombatCoreNative.cs');
const hasDotnet = spawnSync('dotnet', ['--list-sdks'], { encoding: 'utf8' }).status === 0;
if (!hasDotnet || !fs.existsSync(dll) || !fs.existsSync(cs)) {
  console.log(`실제 DLL 실행 건너뜀 (dotnet ${hasDotnet ? '있음' : '없음'}, 프로젝트 ${PROJECT})`);
} else {
  assert.equal(run([PROJECT, '-'], 'not json').status, 2);
  const scen = {
    seeds: 3,
    base: { Attacker: { Attack: 10000, Accuracy: 2000 }, Defender: { Defense: 500 }, Rules: { AccuracyValueK: 3, DefenseValueK: 500 }, SkillCoefficient: 10000, DefenderMaxHp: 100000, DefenderCurrentHp: 100000, IsPve: true },
    scenarios: [
      { name: '단죄', DefenderCurrentHp: 5000, 'attacker.condemnationprob': 10000, Matchup: 'PlayerVsMonster' },
      { name: '음수HP', DefenderCurrentHp: -1, seeds: 2 },
    ],
  };
  const r = run([PROJECT, '-'], JSON.stringify(scen));
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /layout=true dllApi=(\d+) csApi=\1 /);
  const cond = r.stdout.split('\n').find((l) => l.startsWith('단죄'));
  assert.ok(cond, r.stdout);
  const cells = cond.split('|').map((c) => c.trim());
  const head = r.stdout.split('\n').find((l) => l.startsWith('시나리오')).split('|').map((c) => c.trim());
  assert.equal(cells[1], 'Ok');
  const hits = cells[head.indexOf('Hit')];
  assert.equal(cells[head.indexOf('Condemnation')], hits, '명중하면 HP 5% 대상은 단죄 100%');
  if (hits !== '0/3') assert.equal(cells.at(-1), '5000/5000/5000', '단죄 피해 = 남은 HP');
  assert.match(r.stdout, /\n음수HP +\| InvalidValue×2/);

  const bad = run([PROJECT, '-', '--detail'], JSON.stringify({ seeds: 1, scenarios: [{ name: 'ok' }, { name: 'bad', 'Attacker.Atack': 1 }, { name: 'enum', Matchup: 'Foo' }] }));
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /bad +\| 입력 오류: 필드 없음: Attacker\.Atack/);
  assert.match(bad.stdout, /enum +\| 입력 오류: 'Foo'.*CombatMatchup/);
  assert.match(bad.stdout, /\[ok\] 씨앗별\n {2}seed 0: /);

  // --dll·--cs 로 프로젝트 밖 사본 지정 (프로젝트 경로는 무시)
  const copyDir = path.join(base, 'copy');
  fs.mkdirSync(copyDir);
  fs.copyFileSync(dll, path.join(copyDir, 'CombatCoreC.dll'));
  fs.copyFileSync(cs, path.join(copyDir, 'CombatCoreNative.cs'));
  const scFile = path.join(base, 'sc.json');
  fs.writeFileSync(scFile, JSON.stringify({ seeds: 2, scenarios: [{ name: '사본', SkillCoefficient: 10000, 'Attacker.Attack': 1000, DefenderMaxHp: 10, DefenderCurrentHp: 10 }] }));
  const cp = run([path.join(base, 'none'), scFile, '--dll', path.join(copyDir, 'CombatCoreC.dll'), '--cs', path.join(copyDir, 'CombatCoreNative.cs')]);
  assert.equal(cp.status, 0, cp.stderr + cp.stdout);
  assert.ok(cp.stdout.includes(path.join(copyDir, 'CombatCoreC.dll')), cp.stdout);
  assert.match(cp.stdout, /\n사본 +\| Ok /);
}

fs.rmSync(base, { recursive: true, force: true });
console.log('combatcore-scenario-run 테스트 통과');
