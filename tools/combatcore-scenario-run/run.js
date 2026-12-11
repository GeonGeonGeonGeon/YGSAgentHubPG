#!/usr/bin/env node
// combatcore-scenario-run: YulGangS CombatCoreC.dll 을 임시 dotnet 콘솔에서 시나리오별로 직접 호출해 결과 표를 출력
// 사용: node tools/combatcore-scenario-run/run.js <Unity 프로젝트 경로> <시나리오.json | -> [--detail] [--dll 경로] [--cs 경로]
// 종료 코드: 0 실행 완료(ErrorCode 가 Ok 가 아니어도 결과로 보고) · 1 dotnet 빌드·실행 실패 · 2 입력 오류
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CS = 'Assets/Scripts/Formula/CombatCoreNative.cs';
const DEFAULT_DLL = 'Assets/Plugins/CombatC/Plugins/x86_64/CombatCoreC.dll';
const RANKS = ['prior', 'normal', 'elite', 'boss'];
const META_KEYS = ['name', 'attacker', 'defender', 'seeds', 'requestId', 'playerSeed'];
const DEFAULTS = { attacker: 'prior', defender: 'normal', seeds: 200, requestId: 1, playerSeed: '0x59554C47414E47' };
const MAX_SEEDS = 100000;

// C# 콘솔: 시나리오 목록을 받아 반사로 Input 필드를 채우고 Compute 결과를 시나리오마다 JSON 한 줄로 출력
const PROGRAM_CS = String.raw`using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using YG.CombatCore;

static class P {
  const BindingFlags BF = BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase;

  static object Convert(string raw, Type t) {
    if (t.IsEnum) {
      object v;
      if (Enum.TryParse(t, raw, true, out v)) return v;
      throw new Exception("'" + raw + "' 은(는) " + t.Name + " 값이 아님 (" + string.Join("|", Enum.GetNames(t)) + ")");
    }
    if (raw.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) {
      ulong u = ulong.Parse(raw.Substring(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture);
      return System.Convert.ChangeType(u, t, CultureInfo.InvariantCulture);
    }
    return System.Convert.ChangeType(decimal.Parse(raw, CultureInfo.InvariantCulture), t, CultureInfo.InvariantCulture);
  }

  static void SetPath(object boxed, string[] parts, int at, string raw, string full) {
    FieldInfo f = boxed.GetType().GetField(parts[at], BF);
    if (f == null) throw new Exception("필드 없음: " + full + " (" + boxed.GetType().Name + "." + parts[at] + ")");
    if (at == parts.Length - 1) { f.SetValue(boxed, Convert(raw, f.FieldType)); return; }
    object sub = f.GetValue(boxed);
    SetPath(sub, parts, at + 1, raw, full);
    f.SetValue(boxed, sub);
  }

  static Combatant Rank(string r) {
    switch (r) {
      case "prior": return Combatant.CreatePriorRank();
      case "normal": return Combatant.CreateNormalRank();
      case "elite": return Combatant.CreateEliteRank();
      case "boss": return Combatant.CreateBossRank();
    }
    throw new Exception("등급 오류: " + r);
  }

  static int Main(string[] args) {
    var opt = new JsonSerializerOptions { WriteIndented = false };
    using var doc = JsonDocument.Parse(File.ReadAllText(args[0]));
    bool detail = doc.RootElement.GetProperty("detail").GetBoolean();
    PropertyInfo[] flags = Array.FindAll(typeof(Result).GetProperties(), p => p.PropertyType == typeof(bool));
    Console.WriteLine(JsonSerializer.Serialize(new Dictionary<string, object> {
      ["type"] = "header", ["layout"] = Native.HasExpectedLayout(), ["dllApi"] = Native.GetApiVersion(),
      ["csApi"] = Native.ApiVersion, ["inputSize"] = Marshal.SizeOf<Input>(),
    }, opt));
    int inputErrors = 0;
    foreach (JsonElement sc in doc.RootElement.GetProperty("scenarios").EnumerateArray()) {
      string name = sc.GetProperty("name").GetString();
      int seeds = sc.GetProperty("seeds").GetInt32();
      uint requestId = sc.GetProperty("requestId").GetUInt32();
      ulong playerSeed = (ulong)Convert(sc.GetProperty("playerSeed").GetString(), typeof(ulong));
      var row = new Dictionary<string, object> { ["type"] = "scenario", ["name"] = name, ["seeds"] = seeds };
      var errors = new Dictionary<string, int>();
      var counts = new Dictionary<string, int>();
      foreach (var p in flags) counts[p.Name] = 0;
      long dmgSum = 0, dmgMin = long.MaxValue, dmgMax = long.MinValue; int hits = 0;
      var details = new List<object>();
      try {
        for (int s = 0; s < seeds; s++) {
          Input input = Input.Create();
          input.Attacker = Rank(sc.GetProperty("attacker").GetString());
          input.Defender = Rank(sc.GetProperty("defender").GetString());
          Native.ComposeHitRequestKey(requestId, (uint)s, out ulong key);
          Native.DerivePredictionRng(playerSeed, key, out PredictionRng rng);
          input.RngSeed = rng.Seed; input.RngStream = rng.Stream;
          object boxed = input;
          foreach (JsonElement kv in sc.GetProperty("set").EnumerateArray())
            SetPath(boxed, kv[0].GetString().Split('.'), 0, kv[1].GetString(), kv[0].GetString());
          input = (Input)boxed;
          ErrorCode e = Native.Compute(ref input, out Result r);
          ErrorCode code = e != ErrorCode.Ok ? e : r.ErrorCode;
          if (detail) {
            var d = new Dictionary<string, object> { ["seed"] = s, ["code"] = code.ToString(), ["dmg"] = r.FinalDamage, ["remainHp"] = r.DefenderRemainingHp };
            foreach (var p in flags) d[p.Name] = (bool)p.GetValue(r);
            details.Add(d);
          }
          if (code != ErrorCode.Ok) { string k = code.ToString(); errors[k] = errors.TryGetValue(k, out int n) ? n + 1 : 1; continue; }
          foreach (var p in flags) if ((bool)p.GetValue(r)) counts[p.Name]++;
          if (r.IsHit) { hits++; dmgSum += r.FinalDamage; dmgMin = Math.Min(dmgMin, r.FinalDamage); dmgMax = Math.Max(dmgMax, r.FinalDamage); }
        }
      } catch (Exception ex) {
        inputErrors++;
        row["inputError"] = ex.Message;
        Console.WriteLine(JsonSerializer.Serialize(row, opt));
        continue;
      }
      row["errors"] = errors; row["counts"] = counts;
      row["dmgAvg"] = hits > 0 ? dmgSum / hits : 0; row["dmgMin"] = hits > 0 ? dmgMin : 0; row["dmgMax"] = hits > 0 ? dmgMax : 0;
      if (detail) row["details"] = details;
      Console.WriteLine(JsonSerializer.Serialize(row, opt));
    }
    return inputErrors > 0 ? 2 : 0;
  }
}
`;

class InputError extends Error {}

function parseArgs(argv) {
  const opts = { detail: false, dll: null, cs: null, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--detail') opts.detail = true;
    else if (a === '--dll' || a === '--cs') {
      if (i + 1 >= argv.length) throw new InputError(`${a} 뒤에 경로가 필요합니다`);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--') && a !== '-') throw new InputError(`알 수 없는 옵션: ${a}`);
    else opts.positional.push(a);
  }
  if (opts.positional.length !== 2) throw new InputError('사용: run.js <Unity 프로젝트 경로> <시나리오.json | -> [--detail] [--dll 경로] [--cs 경로]');
  return opts;
}

// {"Attacker":{"Attack":1}} 와 {"Attacker.Attack":1} 를 같은 점 경로 목록으로 편다
function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out[key] = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
    else throw new InputError(`값은 숫자·문자열·참거짓이어야 합니다: ${key}`);
  }
  return out;
}

function splitEntry(entry, where) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new InputError(`${where} 는 객체여야 합니다`);
  const meta = {};
  const fields = {};
  for (const [k, v] of Object.entries(entry)) {
    if (META_KEYS.includes(k)) meta[k] = v;
    else Object.assign(fields, flatten({ [k]: v }, '', {}));
  }
  return { meta, fields };
}

export function buildScenarios(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new InputError('시나리오 파일은 {"base":{...},"scenarios":[...]} 객체여야 합니다');
  if (!Array.isArray(doc.scenarios) || doc.scenarios.length === 0) throw new InputError('scenarios 배열이 비어 있습니다');
  const base = splitEntry(doc.base || {}, 'base');
  const top = {};
  for (const k of META_KEYS) if (k !== 'name' && doc[k] !== undefined) top[k] = doc[k];
  return doc.scenarios.map((sc, i) => {
    const own = splitEntry(sc, `scenarios[${i}]`);
    const meta = { ...DEFAULTS, ...top, ...base.meta, ...own.meta };
    const name = String(own.meta.name ?? `#${i + 1}`);
    for (const side of ['attacker', 'defender']) {
      meta[side] = String(meta[side]).toLowerCase();
      if (!RANKS.includes(meta[side])) throw new InputError(`${name}: ${side} 등급은 ${RANKS.join('|')} 중 하나여야 합니다 (받은 값 ${meta[side]})`);
    }
    if (!Number.isInteger(meta.seeds) || meta.seeds < 1 || meta.seeds > MAX_SEEDS) throw new InputError(`${name}: seeds 는 1~${MAX_SEEDS} 정수여야 합니다`);
    if (!Number.isInteger(meta.requestId) || meta.requestId < 0 || meta.requestId > 0xffffffff) throw new InputError(`${name}: requestId 는 0 이상 uint 정수여야 합니다`);
    const set = Object.entries({ ...base.fields, ...own.fields });
    return { name, attacker: meta.attacker, defender: meta.defender, seeds: meta.seeds, requestId: meta.requestId, playerSeed: String(meta.playerSeed), set };
  });
}

function sdkMajor() {
  const r = spawnSync('dotnet', ['--list-sdks'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) return null;
  const majors = [...r.stdout.matchAll(/^(\d+)\.\d+/gm)].map((m) => Number(m[1]));
  return majors.length ? Math.max(...majors) : null;
}

// 소스·DLL·콘솔 코드가 같으면 지난 빌드를 다시 씀
function ensureBuild(csPath, dllPath) {
  const major = sdkMajor();
  if (!major) throw new Error('dotnet SDK 를 찾지 못했습니다 (dotnet --list-sdks 실패)');
  const hash = crypto.createHash('sha1')
    .update(fs.readFileSync(csPath)).update(fs.readFileSync(dllPath)).update(PROGRAM_CS).update(String(major))
    .digest('hex').slice(0, 12);
  const dir = path.join(os.tmpdir(), 'combatcore-scenario-run', hash);
  const outDll = path.join(dir, 'out', 'ccscen.dll');
  if (fs.existsSync(outDll)) return { outDll, built: false };
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(dllPath, path.join(dir, 'CombatCoreC.dll'));
  fs.copyFileSync(csPath, path.join(dir, 'CombatCoreNative.cs'));
  fs.writeFileSync(path.join(dir, 'Program.cs'), PROGRAM_CS);
  fs.writeFileSync(path.join(dir, 'ccscen.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net${major}.0</TargetFramework><PlatformTarget>x64</PlatformTarget><Nullable>disable</Nullable><ImplicitUsings>disable</ImplicitUsings><AllowUnsafeBlocks>true</AllowUnsafeBlocks><AssemblyName>ccscen</AssemblyName><NoWarn>CS0169;CS0414;CS0649</NoWarn></PropertyGroup>
  <ItemGroup><None Include="CombatCoreC.dll" CopyToOutputDirectory="PreserveNewest" /></ItemGroup>
</Project>
`);
  const r = spawnSync('dotnet', ['build', '-c', 'Release', '-o', 'out', '-nologo', '-v', 'q'], { cwd: dir, encoding: 'utf8', timeout: 300000 });
  if (r.status !== 0 || !fs.existsSync(outDll)) {
    const log = `${r.stdout || ''}${r.stderr || ''}`.split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 15).join('\n');
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`dotnet build 실패 (${r.error ? r.error.message : `종료 ${r.status}`})\n${log}`);
  }
  return { outDll, built: true };
}

// 한글 등 전각 문자는 터미널에서 두 칸
const width = (s) => [...String(s)].reduce((a, c) => a + (/[ᄀ-ￜ]/.test(c) ? 2 : 1), 0);
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - width(s)));

export function formatTable(rows) {
  const flagNames = [...new Set(rows.flatMap((r) => Object.keys(r.counts || {})))];
  const head = ['시나리오', 'ErrorCode', ...flagNames.map((f) => f.replace(/^Is/, '')), 'FinalDamage 평균/최소/최대(명중만)'];
  const body = rows.map((r) => {
    if (r.inputError) return [r.name, `입력 오류: ${r.inputError}`];
    const errs = Object.entries(r.errors);
    const errText = errs.length ? errs.map(([k, v]) => `${k}×${v}`).join(',') : 'Ok';
    return [r.name, errText, ...flagNames.map((f) => `${r.counts[f] ?? 0}/${r.seeds}`), `${r.dmgAvg}/${r.dmgMin}/${r.dmgMax}`];
  });
  const widths = head.map((h, i) => Math.max(...[h, ...body.filter((b) => i === 0 || b.length > 2).map((b) => b[i] ?? '')].map(width)));
  const line = (cells) => cells.map((c, i) => (i === cells.length - 1 ? String(c) : pad(c, widths[i]))).join(' | ');
  const out = [line(head), widths.map((w) => '-'.repeat(w)).join('-|-')];
  for (const b of body) out.push(line(b));
  for (const r of rows) {
    if (!r.details) continue;
    out.push('', `[${r.name}] 씨앗별`);
    for (const d of r.details) {
      const on = Object.keys(d).filter((k) => /^Is/.test(k) && d[k]).map((k) => k.slice(2));
      out.push(`  seed ${d.seed}: ${d.code} dmg=${d.dmg} remainHp=${d.remainHp} ${on.join(',') || '-'}`);
    }
  }
  return out.join('\n');
}

function main() {
  let opts;
  let scenarios;
  let csPath;
  let dllPath;
  try {
    opts = parseArgs(process.argv.slice(2));
    const [project, scenFile] = opts.positional;
    csPath = path.resolve(opts.cs || path.join(project, DEFAULT_CS));
    dllPath = path.resolve(opts.dll || path.join(project, DEFAULT_DLL));
    if (!opts.cs || !opts.dll) {
      if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new InputError(`Unity 프로젝트 폴더가 없습니다: ${project}`);
    }
    if (!fs.existsSync(csPath)) throw new InputError(`CombatCoreNative.cs 가 없습니다: ${csPath}`);
    if (!fs.existsSync(dllPath)) throw new InputError(`CombatCoreC.dll 이 없습니다: ${dllPath}`);
    let text;
    try { text = scenFile === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(scenFile, 'utf8'); }
    catch { throw new InputError(`시나리오 파일을 읽지 못했습니다: ${scenFile}`); }
    let doc;
    try { doc = JSON.parse(text.replace(/^﻿/, '')); }
    catch (e) { throw new InputError(`시나리오 JSON 오류: ${e.message}`); }
    scenarios = buildScenarios(doc);
  } catch (e) {
    if (e instanceof InputError) { console.error(e.message); process.exit(2); }
    throw e;
  }

  let build;
  try { build = ensureBuild(csPath, dllPath); }
  catch (e) { console.error(e.message); process.exit(1); }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccscen-in-'));
  const inFile = path.join(tmp, 'scenarios.json');
  fs.writeFileSync(inFile, JSON.stringify({ detail: opts.detail, scenarios }));
  const r = spawnSync('dotnet', [build.outDll, inFile], { encoding: 'utf8', timeout: 600000, maxBuffer: 256 * 1024 * 1024 });
  fs.rmSync(tmp, { recursive: true, force: true });
  const lines = (r.stdout || '').split(/\r?\n/).filter((l) => l.startsWith('{'));
  const parsed = lines.map((l) => JSON.parse(l));
  const header = parsed.find((p) => p.type === 'header');
  const rows = parsed.filter((p) => p.type === 'scenario');
  if (!header || (r.status !== 0 && r.status !== 2)) {
    console.error(`콘솔 실행 실패 (종료 ${r.status}${r.error ? `, ${r.error.message}` : ''})\n${(r.stderr || r.stdout || '').trim().split(/\r?\n/).slice(0, 15).join('\n')}`);
    process.exit(1);
  }
  const dllStat = fs.statSync(dllPath);
  console.log(`DLL ${dllPath} (${dllStat.size}B, ${dllStat.mtime.toISOString().slice(0, 16)}) · cs ${csPath}${build.built ? ' · 새로 빌드' : ''}`);
  console.log(`layout=${header.layout} dllApi=${header.dllApi} csApi=${header.csApi} sizeof(Input)=${header.inputSize}${header.layout && header.dllApi === header.csApi ? '' : '  ※ ABI 불일치 — 결과를 믿지 말 것'}`);
  console.log(formatTable(rows));
  if (r.status === 2) { console.error('입력 오류가 있는 시나리오가 있습니다 (위 표의 "입력 오류" 줄)'); process.exit(2); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
