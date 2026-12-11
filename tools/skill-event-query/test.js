#!/usr/bin/env node
// skill-event-query 테스트: 임시 스킬이벤트 JSON(BOM 포함 파일 하나)으로 필터·모드·JSON·종료 코드 확인
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-event-query-'));

const ev = (skill, time, type, body = {}) => ({ Time: time, SkillIndex: skill, SkillEventType: type, SkillEvent: { $type: `SkillEvent${type}, Assembly-CSharp`, SkillEventType: type, ...body } });
const atk = (skill, time, reaction) => ev(skill, time, 'Attack', { AttackInfo: { HitInfo: { AttackReactionType: reaction }, Targets: [{ Id: 7 }, { Id: 9 }] } });
// $type 접두어가 다른 Attack (NotSkillEventAttack) + 빈 배열 필드 Empties
const notAtk = e => ({ ...e, SkillEvent: { ...e.SkillEvent, $type: 'NotSkillEventAttack, Assembly-CSharp', Empties: [] } });
const mmo = [
  { SkillIndex: 100, SkillDuration: 1000, SkillEvents: [ev(100, 0, 'Animation'), atk(100, 400, 'Normal'), atk(100, 200, 'Down'), atk(100, 200, 'Normal'), ev(100, 1200, 'Speed')] },
  { SkillIndex: 200, SkillDuration: 500, SkillEvents: [ev(200, 0, 'Animation'), ev(200, 300, 'CreateProjectile', { ProjectileIndex: 55 })] },
  { SkillIndex: 300, SkillDuration: 800, SkillEvents: [atk(300, 100, 'Normal'), atk(300, 250, 'Normal'), notAtk(atk(300, 400, 'Normal')), ev(300, 800, 'FrameCancel')] },
];
const saga = [{ SkillIndex: 900, SkillDuration: 100, SkillEvents: [ev(900, 50, 'Trail'), atk(900, 150, 'Down')] }];
const MMO = path.join(dir, 'MMOSkillEvents.json');
const SAGA = path.join(dir, 'SagaSkillEvents.json');
fs.writeFileSync(MMO, JSON.stringify(mmo, null, 2));
fs.writeFileSync(SAGA, String.fromCharCode(0xfeff) + JSON.stringify(saga));

function run(...args) {
  const r = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const json = (...args) => { const r = run(...args, '--json'); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };

try {
  // 길이 초과: 100 의 Speed@1200, BOM 파일의 900 Attack@150. 800=800 은 초과 아님
  let j = json(MMO, SAGA, '--over');
  assert.deepEqual(j.skills.map(s => [s.file, s.SkillIndex, s.events.map(e => e.Time)]), [['MMOSkillEvents', 100, [1200]], ['SagaSkillEvents', 900, [150]]]);
  assert.ok(j.skills.every(s => s.events.every(e => e.over)));
  let r = run(MMO, '--over');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /1200\s+Speed\s+길이 초과 \+200/);

  // 타입·스킬 범위·필드 조건(SkillEvent 안 경로, 대소문자 무시, | 여러 값)
  j = json(MMO, '--type', 'Attack|CreateProjectile', '--skill', '100-200');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.events.length]), [[100, 3], [200, 1]]);
  j = json(MMO, '--type', 'Attack', '--where', 'AttackInfo.HitInfo.AttackReactionType=down');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.events.map(e => e.Time)]), [[100, [200]]]);
  j = json(MMO, '--where', '$type~Projectile', '--where', 'Time>=300');
  assert.deepEqual(j.skills.map(s => s.SkillIndex), [200]);
  j = json(MMO, '--where', 'SkillDuration<600', '--where', 'SkillEventType!=Animation');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.events.length]), [[200, 1]]);
  j = json(MMO, '--where', 'MissingField!=x');
  assert.equal(j.skills.length, 0);
  j = json(MMO, '--type', 'Attack', '--where', 'AttackInfo.HitInfo.AttackReactionType!=Down', '--skill', '100');
  assert.deepEqual(j.skills[0].events.map(e => e.Time), [200, 400]);
  j = json(MMO, '--where', 'AttackInfo.Targets.Id=9', '--skill', '300,100');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.events.length]), [[100, 3], [300, 3]]);
  // !경로: 필드 없음(기본값 생략). 200 의 Animation@0 만 ProjectileIndex 없음, 형식 오류는 2
  j = json(MMO, '--skill', '200', '--where', '!ProjectileIndex');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.events.map(e => e.Time)]), [[200, [0]]]);
  j = json(MMO, '--where', '$type~Projectile', '--where', '!ProjectileIndex');
  assert.equal(j.skills.length, 0);
  assert.equal(run(MMO, '--where', '!a=b').code, 2);
  // !경로: 앞 글자 s 로 시작하는 필드명, 빈 배열 필드는 있음으로 봄
  j = json(MMO, '--skill', '200', '--where', '!sProjectileIndex');
  assert.deepEqual(j.skills.map(s => s.events.length), [2]);
  j = json(MMO, '--skill', '300', '--where', '!Empties');
  assert.deepEqual(j.skills.map(s => s.events.map(e => e.Time)), [[100, 250, 800]]);
  // ^앞부분: $type 접두어만 일치 (NotSkillEventAttack 제외)
  j = json(MMO, '--skill', '300', '--where', '$type^SkillEventAttack');
  assert.deepEqual(j.skills.map(s => s.events.map(e => e.Time)), [[100, 250]]);
  j = json(MMO, '--skill', '300', '--where', '$type~SkillEventAttack');
  assert.equal(j.skills[0].events.length, 3);
  // 여러 파일이면 요약에 파일별 스킬·이벤트 수
  r = run(MMO, SAGA, '--type', 'Attack', '--mode', 'skills');
  assert.match(r.out, /이벤트 7개 · MMOSkillEvents 스킬 2개·이벤트 6개 · SagaSkillEvents 스킬 1개·이벤트 1개/);
  r = run(MMO, MMO, '--type', 'Attack', '--mode', 'skills');
  assert.match(r.out, /이벤트 12개 · MMOSkillEvents 스킬 2개·이벤트 6개 · MMOSkillEvents 스킬 2개·이벤트 6개/);
  j = json(MMO, '--skill', '200', '--show', 'ProjectileIndex', '--type', 'CreateProjectile');
  assert.deepEqual(j.skills[0].events[0].show, { ProjectileIndex: [55] });

  // skills 모드: 시각 정렬·타입 목록
  j = json(MMO, '--type', 'Attack', '--mode', 'skills');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.count, s.times]), [[100, 3, [200, 200, 400]], [300, 3, [100, 250, 400]]]);
  r = run(MMO, '--type', 'Attack', '--mode', 'skills', '--limit', '1');
  assert.match(r.out, /^100 {2}길이 1000 {2}3개 {2}Attack {2}@ 200,200,400$/m);
  assert.match(r.out, /2개 일치 · 이벤트 6개 \(앞 1개 스킬만 출력\)/);

  // gaps 모드: 같은 시각은 한 번, 전체 분포·버킷
  j = json(MMO, '--type', 'Attack', '--mode', 'gaps');
  assert.deepEqual(j.skills.map(s => [s.SkillIndex, s.gaps]), [[100, [200]], [300, [150, 150]]]);
  assert.deepEqual(j.distribution, [{ gap: 150, count: 2 }, { gap: 200, count: 1 }]);
  assert.deepEqual(j.stats, { count: 3, min: 150, median: 150, max: 200 });
  j = json(MMO, '--type', 'Attack', '--mode', 'gaps', '--bucket', '100');
  assert.deepEqual(j.distribution, [{ gap: 100, count: 2 }, { gap: 200, count: 1 }]);

  // types 모드: 파일별 이벤트/스킬 수
  j = json(MMO, SAGA, '--mode', 'types');
  const attack = j.types.find(t => t.type === 'Attack');
  assert.deepEqual(attack.files, { MMOSkillEvents: { events: 6, skills: 2 }, SagaSkillEvents: { events: 1, skills: 1 } });
  assert.deepEqual(j.types.find(t => t.type === 'Trail').files.MMOSkillEvents, { events: 0, skills: 0 });
  assert.equal(j.types[0].type, 'Attack');

  // 일치 없음은 0
  r = run(MMO, '--type', 'Nothing');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /3개 중 0개 일치 · 이벤트 0개/);

  // 종료 코드: 1 파일·형식 오류, 2 입력 오류
  assert.equal(run(path.join(dir, 'none.json')).code, 1);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{"a":1}');
  assert.equal(run(bad).code, 1);
  assert.equal(run().code, 2);
  assert.equal(run(MMO, '--mode', 'what').code, 2);
  assert.equal(run(MMO, '--skill', 'abc').code, 2);
  assert.equal(run(MMO, '--where', 'Time').code, 2);
  assert.equal(run(MMO, '--bogus').code, 2);
  console.log('skill-event-query 테스트 통과');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
