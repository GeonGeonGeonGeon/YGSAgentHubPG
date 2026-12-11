#!/usr/bin/env node
// ygs-table-query 테스트: 임시 CSV(이중 BOM·따옴표 안 쉼표·"" 이스케이프·줄바꿈·CRLF)로 필터·조인·정렬·JSON·종료 코드 확인
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygs-table-query-'));
const BOM = String.fromCharCode(0xfeff);

const chars = BOM + BOM + [
  'Index,UseAble,RarityType,AttackStyle,DefaultStat,Name',
  '1,True,"Hero","Dealer",901,"무영, 검객"',
  '2,True,"Legend","Striker",902,"한비광"',
  '3,False,"Legend","Dealer",903,"매유진 ""별칭"""',
  '4,True,"Rare","Striker",999,"줄',
  '바꿈"',
].join('\r\n') + '\r\n';
const stats = BOM + BOM + [
  'Index,ApplyType,Attack,HP',
  '901,"Character",160,1200',
  '902,"Character",180,1050',
  '903,"Character",170,1100',
].join('\n') + '\n';
const levels = BOM + [
  'Index,AttackStyle,Level,AddAtk',
  '1,"Dealer",1,0',
  '2,"Dealer",2,10',
  '3,"Striker",1,0',
].join('\n');

const charsCsv = path.join(dir, 'SagaCharacterTable.csv');
const statsCsv = path.join(dir, 'StatCodeTable.csv');
const levelsCsv = path.join(dir, 'LevelTable.csv');
fs.writeFileSync(charsCsv, chars);
fs.writeFileSync(statsCsv, stats);
fs.writeFileSync(levelsCsv, levels);

const run = (...args) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
const json = (...args) => {
  const r = run(...args, '--json');
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

try {
  // 파싱: 다중 BOM 제거, 따옴표 안 쉼표·"" 이스케이프·줄바꿈, 숫자 변환
  const all = json(charsCsv);
  assert.equal(all.length, 4);
  assert.deepEqual(Object.keys(all[0]), ['Index', 'UseAble', 'RarityType', 'AttackStyle', 'DefaultStat', 'Name']);
  assert.equal(all[0].Name, '무영, 검객');
  assert.equal(all[2].Name, '매유진 "별칭"');
  assert.equal(all[3].Name, '줄\r\n바꿈');
  assert.equal(all[0].Index, 1);

  // 필터: = 여러 값, !=, ~, 숫자 비교
  assert.deepEqual(json(charsCsv, '--where', 'RarityType=Hero|Legend', '--where', 'UseAble=True', '--cols', 'Index').map(r => r.Index), [1, 2]);
  assert.deepEqual(json(charsCsv, '--where', 'AttackStyle!=Dealer', '--cols', 'Index').map(r => r.Index), [2, 4]);
  assert.deepEqual(json(charsCsv, '--where', 'Name~한비', '--cols', 'Index').map(r => r.Index), [2]);
  assert.deepEqual(json(charsCsv, '--where', 'DefaultStat>=902', '--where', 'DefaultStat<999', '--cols', 'Index').map(r => r.Index), [2, 3]);

  // 조인(내부 조인, 오른쪽 기본 Index) + 정렬 + limit, 짧은 열 이름과 표이름.열
  const top = json(charsCsv, '--join', statsCsv, '--on', 'DefaultStat', '--cols', 'Index,Attack,StatCodeTable.HP', '--sort', 'Attack', '--desc', '--limit', '2');
  assert.deepEqual(top, [{ Index: 2, Attack: 180, 'StatCodeTable.HP': 1050 }, { Index: 3, Attack: 170, 'StatCodeTable.HP': 1100 }]);

  // --limit 0 은 0행
  assert.deepEqual(json(charsCsv, '--limit', '0'), []);

  // 일대다 조인 + 별칭
  const lv = json(charsCsv, '--join', levelsCsv, '--on', 'AttackStyle=AttackStyle', '--as', 'Lv', '--where', 'Index=1', '--cols', 'Index,Lv.Level,Lv.AddAtk');
  assert.deepEqual(lv, [{ Index: 1, 'Lv.Level': 1, 'Lv.AddAtk': 0 }, { Index: 1, 'Lv.Level': 2, 'Lv.AddAtk': 10 }]);

  // 표 출력: 머리·구분선·행 수
  const table = run(charsCsv, '--where', 'Index=2', '--cols', 'Index,Name');
  assert.equal(table.status, 0, table.stderr);
  const lines = table.stdout.trim().split(/\r?\n/);
  assert.match(lines[0], /^Index \| Name$/);
  assert.match(lines[2], /^2 +\| 한비광$/);
  assert.equal(lines.at(-1), '(1행)');

  // --list-cols 는 조인 열까지
  const cols = run(charsCsv, '--join', statsCsv, '--on', 'DefaultStat', '--list-cols');
  assert.equal(cols.status, 0, cols.stderr);
  assert.ok(cols.stdout.split(/\r?\n/).includes('StatCodeTable.Attack'));

  // 종료 코드: 입력 오류 2, 파일 실패 1
  assert.equal(run(charsCsv, '--where', 'Nope=1').status, 2);
  assert.equal(run(charsCsv, '--where', 'Index').status, 2);
  assert.equal(run(charsCsv, '--join', statsCsv).status, 2);
  assert.equal(run(charsCsv, '--join', statsCsv, '--on', 'DefaultStat', '--join', statsCsv, '--on', 'DefaultStat').status, 2);
  assert.equal(run(charsCsv, '--join', statsCsv, '--on', 'DefaultStat', '--join', statsCsv, '--on', 'DefaultStat', '--as', 'S2', '--cols', 'HP').status, 2);
  assert.equal(run(charsCsv, '--bogus').status, 2);
  assert.equal(run().status, 2);
  assert.equal(run(path.join(dir, 'missing.csv')).status, 1);

  console.log('ygs-table-query 테스트 통과');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
