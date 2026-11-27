# 전투 처리와 CombatCore 그림 설명

> 허브 md 미리보기 Mermaid 테스트용 복사본입니다 (원본: 첨부 파일 combat_core_explained.md). 테스트가 끝나면 지워도 됩니다.

- 2026-11-16 첫 버전입니다. 코드 기준은 YGServer `feea355d` 입니다. 코드가 바뀌면 이 문서도 낡습니다.
- 패시브 스킬 트리 1, 2순위 작업으로 CombatCore 피해 공식을 고치기 전에, 지금 구조를 그림으로 잡으시도록 쓴 문서입니다.
- 코드 근거는 `파일:줄` 로 필요한 자리에만 적었습니다. 경로 앞의 `Server/` 와 `Combat/` 은 YGServer 저장소 뿌리 기준입니다.
- 더 자세한 설명은 구조 문서 `docs/content/Combat/[claude]combat_skill_cast.md`, `[claude]combat_stat_pipeline.md`, `[claude]combat_buff_status.md` 에 있습니다.

## 1. 큰 그림 - CombatCore 는 무엇인가

CombatCore 는 피해 한 번을 계산하는 계산 전용 라이브러리입니다. 입력 한 벌을 받아 결과 한 벌을 돌려줄 뿐, 엔티티나 테이블, 네트워크를 모릅니다.

같은 소스를 두 곳이 씁니다.

- GameServer 는 정적 라이브러리로 링크해 진짜 피해를 정합니다. 서버가 최종 결정권을 가집니다. 클라가 보낸 피해값은 거절합니다 - `Server/GameServer/GameFromAgent_Zone.cpp:113` `// 일반 채널과 특수던전 모두 V3가 서버에서 피해를 확정한다. 클라 피해값은 거부한다.`
- 클라는 C ABI DLL `CombatCoreC` 로 감싼 같은 코드를 Unity 에서 부릅니다. 서버 답을 기다리지 않고 피해 숫자와 치명 표시를 미리 그리려는 것입니다 - `Combat/CombatCoreC/README.md:26` `결정론: 같은 Player seed/requestID는`

미리 그린 값이 나중에 온 서버 값과 같으려면, 같은 입력이면 어느 기기에서든 같은 결과가 나와야 합니다. 이것을 결정론이라고 부릅니다. CombatCore 는 이를 위해 세 가지를 지킵니다.

| 지키는 것 | 어떻게 | 근거 |
| :--- | :--- | :--- |
| 소수를 안 씀 | 확률과 배율을 모두 만분율 정수로 둡니다. 10000 이 100%, 1배입니다 | `Combat/CombatCore/CombatCoreTypes.h:19` `inline constexpr int64_t kFixedScale = 10000;` |
| 반올림 규칙 하나 | 곱하고 나누는 곳은 모두 한 함수를 거칩니다. 정확히 반이면 0 에서 먼 쪽으로 올립니다. 피해를 정수로 바꾸는 것은 맨 끝 한 번뿐입니다 | `Combat/CombatCore/FixedPoint.h:8` `tie(정확히 .5)는 0에서 먼 방향으로 반올림한다` |
| 같은 난수 | 난수기 PCG 를 seed 와 stream 으로 매번 새로 만들고, 그 값은 입력으로 받습니다. 전역 난수나 시계를 안 씁니다 | `Combat/CombatCore/CombatInput.h:58` `uint64_t rngSeed = 0;` |

테이블도 직접 읽지 않습니다. 명중 K, 방어 K, 치명과 절격 배율의 상하한 같은 `Enum_Stat` 값은 호출하는 쪽이 입력에 담아 넘깁니다 - `Combat/CombatCore/CombatInput.h:19` `CombatCore는 Enum_Stat singleton을 참조하지 않으며`.

### 1-1. 구성 요소

```mermaid
flowchart LR
  subgraph SRV["GameServer"]
    CAST["GameCombatCastSystem<br/>시전, 타임라인, 피해 적용"]
    SYS["GameCombatSystem::Resolve<br/>대상 하나 계산"]
    ADP["GameCombatEntityAdapter<br/>입력 스냅샷 만들기"]
    PRV["GameCombatDataProvider<br/>Enum_Stat 보관, 스탯 병합"]
  end
  subgraph CORE["Combat/CombatCore 공용 소스"]
    DMG["DamageCalculator<br/>ComputeDamage, JudgeCc"]
    RES["StatResolver<br/>ResolveStatValue"]
    FP["FixedPoint<br/>만분율 곱셈과 반올림"]
    RNG["PcgRandom<br/>NextRoll 1 ~ 10000"]
    PRNG["PredictionRng<br/>seed와 stream 만들기"]
    HB["HitBlockMapping<br/>상태이상 적중과 저항 짝"]
  end
  subgraph CLI["클라"]
    CS["CombatCoreNative.cs<br/>Unity 바인딩"]
    DLL["CombatCoreC DLL<br/>C ABI"]
  end
  CAST --> SYS
  SYS --> ADP
  ADP --> PRV
  SYS --> DMG
  PRV --> RES
  CAST --> PRNG
  DMG --> FP
  DMG --> RNG
  RES --> FP
  CS --> DLL
  DLL --> DMG
  DLL --> PRNG
```

| 파일 | 하는 일 |
| :--- | :--- |
| `DamageCalculator.cpp` | 피해 공식 `ComputeDamage` 와 상태이상 확률 판정 `JudgeCc` |
| `StatResolver.cpp` | 스탯 하나를 `Enum_Stat` 병합 방식대로 계산하고 상하한을 자름 |
| `FixedPoint.h` | 만분율 곱셈, 넘침 막는 덧셈, 범위 자르기 |
| `PcgRandom.h`, `ICombatRandom.h` | 1 ~ 10000 사이 고른 난수 한 개씩. 시험에서는 정해진 숫자를 내는 가짜로 바꿔 끼움 |
| `PredictionRng.h` | 협객 seed, 요청 번호, 타 번호로 그 타의 seed 와 stream 을 만듦 |
| `HitBlockMapping.cpp` | 화상, 빙결 같은 상태이상 12 종의 적중 스탯과 저항 스탯 짝 |
| `ICombatDataProvider.h` | 스탯 정의를 묻는 인터페이스. 서버가 `Enum_Stat` 으로 구현 |
| `CombatInput.h`, `CombatResult.h` | 입력 한 벌과 결과 한 벌의 모양 |

### 1-2. 같은 난수가 나오는 길

```mermaid
flowchart TD
  A["서버가 협객마다 전투 seed 발급<br/>GameEntityManager"] --> B["채널 입장 응답의 CombatPredictionSyncInfo 로 클라에 전달"]
  A --> K
  B --> K
  R["요청 번호 requestId<br/>타 번호 hitIndex<br/>범위기면 대상 순번"] --> K["hitKey 만들기<br/>단일 대상 ComposeHitRequestKey<br/>범위기 ComposeAreaHitRequestKey"]
  K --> D["DerivePredictionRng<br/>SplitMix64 로 섞음"]
  D --> P["PcgRandom 에 seed, stream"]
  P --> N["NextRoll 1 ~ 10000<br/>명중, 치명, 절격, 단죄 차례로 꺼냄"]
```

- 서버 쪽 유도 자리 - `Server/GameServer/GameCombatCastSystem.cpp:1102` `const uint64_t hitKey = isArea`, `Server/GameServer/GameCombatCastSystem.cpp:1109` `const CombatCore::PredictionRng rng = CombatCore::DerivePredictionRng(playerCombatSeed, hitKey);`
- 몬스터가 칠 때는 협객 seed 가 없어 hitKey 와 채널 번호를 그대로 seed, stream 으로 씁니다 - `Server/GameServer/GameCombatCastSystem.cpp:1106` `uint64_t rngStream = static_cast<uint64_t>(mChannelId);`
- 영물은 주인 seed 에 영물 번호를 한 번 더 섞습니다. 다시 소환해도 같은 난수가 되풀이되지 않게 하려는 것입니다 - `Server/GameServer/GameCombatCastSystem.cpp:1089` `playerCombatSeed = CombatCore::DerivePredictionRng(owner->GetCombatSeed(), petKey).seed;`
- 상태이상 확률과 기공 발동 확률은 이 예측 난수가 아니라 서버 난수를 씁니다 - `Server/GameServer/GameCombatCastSystem.cpp:2760` `ServerTriggerRandom rng;`

## 2. 한 번의 타격이 처리되는 차례

```mermaid
sequenceDiagram
  participant C as 클라
  participant AG as Agent 서버
  participant RMI as GameFromAgent_Zone
  participant CH as GameChannel
  participant CAST as GameCombatCastSystem
  participant SYS as GameCombatSystem
  participant CORE as CombatCore
  C->>AG: CharacterUseSkill 요청
  AG->>RMI: DEFRMI_Zone_AG_GA_CharacterUseSkill
  RMI->>CH: SkillCommand 를 채널 큐에 넣음
  Note over RMI,CH: 비경이면 큐 없이 RealmDungeonBase::HandleUseSkill
  CH->>CAST: StartCast
  CAST->>CAST: ValidateCastStart 검증, 내공과 쿨타임 확정
  CAST-->>C: 시전 시작을 주변에 방송
  loop 타격 시각마다
    CAST->>CAST: AdvanceTimeline 에서 ApplyHit
    CAST->>CAST: 대상 찾기
    loop 대상마다
      CAST->>CAST: hitKey 와 seed 만들기
      CAST->>SYS: Resolve
      SYS->>SYS: 입력 스냅샷 만들기
      SYS->>CORE: ComputeDamage
      CORE-->>SYS: 피해, 명중, 치명, 절격, 단죄
      SYS-->>CAST: DamageResult
    end
    CAST->>CAST: 무적 보정, HP 차감, 어그로, 발동 효과, 흡혈
    CAST-->>C: 피해를 주변에 방송
  end
```

| 차례 | 하는 일 | 자리 |
| :--- | :--- | :--- |
| 요청 받기 | 클라 요청을 명령으로 바꿔 채널 큐에 넣음. 비경은 방이 바로 처리 | `Server/GameServer/GameFromAgent_Zone.cpp:92` `if (!channel->TryPostClientRequest(std::move(skillCommand)))`, `Server/GameServer/GameFromAgent_Zone.cpp:53` `realmRoom->HandleUseSkill(` |
| 채널 처리 | 영물 시전이면 시전자를 영물로 바꾸고 시전 시작 | `Server/GameServer/GameChannel.cpp:2157` `void GameChannel::HandleNetCommand(const SkillCommand& command)` |
| 시전 시작 | 검증, 내공과 쿨타임 확정, 시전 등록, 시작 방송 | `Server/GameServer/GameCombatCastSystem.cpp:581` `CastStartResult GameCombatCastSystem::StartCast(`, `Server/GameServer/GameCombatCastSystem.cpp:595` `const GameCombatValidationResult validation = mValidator.ValidateCastStart(` |
| 타격 시각 | 스킬 타임라인의 타 시각이 오면 그 타를 적용 | `Server/GameServer/GameCombatCastSystem.cpp:887` `void GameCombatCastSystem::AdvanceTimeline(` |
| 타 하나 | 대상 찾기, 대상마다 계산, 적용, 방송 | `Server/GameServer/GameCombatCastSystem.cpp:968` `bool GameCombatCastSystem::ApplyHit(` |
| 계산 | 대상 하나의 피해를 CombatCore 로 셈. 상태를 바꾸지 않음 | `Server/GameServer/GameCombatCastSystem.cpp:1114` `CombatResult oneResult = mCombatSystem.Resolve(`, `Server/GameServer/GameCombatSystem.cpp:160` `CombatCore::ComputeDamage(snapshot, random, coreError);` |
| 적용 | 무적이면 피해 1 로 고정하고 단죄를 끔. 그 뒤 HP 차감 | `Server/GameServer/GameCombatCastSystem.cpp:1150` `damage.damage = 1;`, `Server/GameServer/GameCombatCastSystem.cpp:1168` `target->ReduceHp(appliedDamage);` |
| 뒤처리 | 몬스터면 어그로 기록, 살아 있으면 발동 효과, 시전자 흡혈 | `Server/GameServer/GameCombatCastSystem.cpp:1181` `mActorSystem.RecordDamage(`, `Server/GameServer/GameCombatCastSystem.cpp:1391` `totalHpHeal = GameStatUtils::CalculateLifeStealHeal(totalActualDamage, lifeSteal);` |
| 알림 | 피해 결과를 시야 안 클라에 방송, 죽었으면 사망 처리 | `Server/GameServer/GameCombatCastSystem.cpp:1497` `if (mCallbacks.onHitDamage && !result.damageResults.empty())`, `Server/GameServer/GameChannel.cpp:62` `GameAoiEventType::EntityDamage` |

알아 둘 점

- 타격 결과를 미리 계산해 두지 않습니다. 타 시각이 올 때 그 자리에서 셉니다. 그래서 연타 도중 방어력이 바뀌면 뒤 타 피해가 바뀝니다.
- 연타 스킬은 스킬 계수를 타 수로 나눠 한 타에 넣습니다 - `Server/GameServer/GameCombatEntityAdapter.cpp:257` `coefficient = CombatCore::MulDivRoundSaturate(`
- 협객과 영물의 범위기, 이동 채널링은 클라가 맞은 대상 목록을 `CharacterSkillHitTargets` 로 보냅니다. 서버는 대상만 받고 피해는 똑같이 Resolve 로 셉니다.
- 피해 계수 효과가 없는 스킬은 CombatCore 를 부르지 않고 성공으로 끝납니다. 회복 전용 스킬이 이 경우입니다 - `Server/GameServer/GameCombatSystem.cpp:130` `if (!hasDamageCoefficient)`

## 3. 스탯이 모이는 길

```mermaid
flowchart LR
  subgraph SRC["스탯 출처"]
    B0["기본 StatCodeTable"]
    L["레벨"]
    E["장비, 룬, 강화"]
    BF["버프"]
    P["영물"]
    AV["화신"]
    SK["무공, 기공"]
    H["후광, 후광 스킬"]
    G["강호 권능"]
  end
  B0 --> BASE["mBaseStat<br/>기본값 덮어쓰기"]
  L --> AC
  E --> AC
  BF --> AC
  P --> AC
  AV --> AC
  SK --> AC
  H --> AC
  G --> AC
  AC["AddContribution<br/>ADD 는 flat 에<br/>MULTIPLE 은 rate 에"] --> SUM["BuildFinalStatBlock<br/>스탯마다 flat 합, rate 합"]
  BASE --> RV
  SUM --> RV["ResolveStatValue<br/>Enum_Stat StatParsing 공식"]
  RV --> CAP["MinCap, MaxCap 으로 자름"]
  CAP --> FIN["mFinalStat 최종 스탯"]
  FIN --> REQ["시전마다 필수 23 스탯만 복사"]
  ES["Enum_Stat 명중 K, 방어 K<br/>치명, 절격 배율 상하한"] --> RULE["CombatRuleSnapshot"]
  REQ --> SNAP["CombatInputSnapshot"]
  RULE --> SNAP
```

차례대로 보면 이렇습니다.

1. 테이블 효과 한 줄은 `CalcType` 에 따라 둘 중 한 곳에 들어갑니다. `ADD` 는 flat, 곧 스탯 원 단위 더하기이고, `MULTIPLE` 은 rate, 곧 만분율 배율 더하기입니다. 그 밖의 값은 로그만 남고 버려집니다 - `Server/GameServer/GameStatUtils.cpp:499` `if (calc == Scripts::CalcType::ADD)`
2. 아홉 출처의 flat 과 rate 를 스탯마다 그냥 더합니다. 출처마다 가중치나 순서는 없습니다 - `Server/GameServer/GameCombatDataProvider.cpp:454` `for (std::span<const CombatCore::StatContribution> source : { level, equipment, buff, pet, avatar, skill, gangho, halo, haloSkill })`
3. 스탯마다 `Enum_Stat` 의 `StatParsing` 공식으로 값을 정하고 상하한을 한 번 자릅니다 - `Server/GameServer/GameCombatDataProvider.cpp:542` `resolved = CombatCore::ResolveStatValue(`
4. 시전 때마다 병합을 다시 하지 않습니다. 이미 만든 최종 스탯에서 전투 공식이 쓰는 23 스탯만 옮겨 담습니다 - `Server/GameServer/GameCombatDataProvider.cpp:100` `constexpr std::array kRequiredStatTypes = {`

기공은 무공 스탯 계산 바로 뒤에 같은 skill 출처로 덧붙습니다 - `Server/GameServer/GamePlayer.cpp:168` `GameStatUtils::AddCharPassiveSkillStat(mPassiveSkillLevels, mSkillStat);`. 효과 컬럼의 발동 종류가 `None` 이 아닌 줄은 상시 스탯에 넣지 않습니다 - `Server/GameServer/GameStatUtils.cpp:367` `if (slot.SkillTriggerType != Scripts::SkillTriggerType::None)`

몬스터는 기본, 버프, 스킬 세 출처만 있습니다. 레벨, 장비, 영물, 화신, 권능 스탯은 구조상 없습니다.

### 3-1. 병합 공식 셋

기본값 Base 는 StatCode 의 덮어쓰기 값입니다. 다만 0 은 빈칸으로 보고 `Enum_Stat.DefaultValue` 를 씁니다 - `Combat/CombatCore/StatResolver.cpp:28` `const int64_t base = (hasOverride && overrideValue != 0) ? overrideValue : def.defaultValue;`

| StatParsing | 계산 | 쓰는 곳 예 | 근거 |
| :--- | :--- | :--- | :--- |
| `SUM_VALUE` | 먼저 Base 에 flat 합을 더하고, 그 값에 배율 1 + rate 합을 곱함 | 공격력, 방어력, 명중, 회피 | `Combat/CombatCore/StatResolver.cpp:35` `// Final = (Base+SigmaFlat) * (1 + SigmaRate/SCALE)` |
| `SUM_MULTIPLE` | Base 에 rate 합만 더함. flat 은 안 씀 | 치명 배율, 등급 증뎀, 받는 피해 | `Combat/CombatCore/StatResolver.cpp:43` `// Final = Base + SigmaRate` |
| `SUM_VALUE_PROB` | flat 합을 곡선에 태워 확률로 바꾼 뒤 Base 와 rate 합을 더함. 곡선은 표 아래 설명 | 치명 확률, 절격 확률, 단죄 확률, 등급 감뎀 | `Combat/CombatCore/StatResolver.cpp:49` `// Final = Base + SCALE*SigmaFlat/(SigmaFlat+K) + SigmaRate` |

`SUM_VALUE_PROB` 의 곡선은 이렇습니다. 곡선 값 = 10000 × flat 합 ÷ 분모, 분모 = flat 합 + K. 그 곡선 값에 Base 와 rate 합을 더합니다. 예를 들어 단죄 확률 K 는 3000 이라, flat 20 이면 10000 × 20 ÷ 3020 = 66, 곧 약 0.66% 입니다. 값을 아무리 쌓아도 100% 에 가까워질 뿐 넘지 않습니다.

상한을 안 자르는 스탯이 있습니다. HP 와 켜짐 꺼짐만 뜻하는 플래그 스탯 일곱입니다 - `Server/GameServer/GameCombatDataProvider.cpp:273` `definition.applyMaxCap = source.stat != StatType::HP &&`, 목록 `Server/GameServer/GameCombatDataProvider.cpp:51` `constexpr bool IsUncappedFlagStat(Scripts::StatType stat) noexcept`

## 4. 피해 공식 단계

`ComputeDamage` 의 실제 차례입니다. 단계 번호는 코드 주석 번호 그대로입니다. 피해값은 끝까지 만분율 정수로 다니고 12 단계에서 한 번만 정수 피해가 됩니다.

```mermaid
flowchart TD
  S1["1 스킬 계수<br/>공격력 × 계수"] --> S2{"2 명중 판정<br/>난수 1"}
  S2 -- "빗나감" --> MISS["피해 0, 여기서 끝"]
  S2 -- "명중" --> S3["3 관통, 방어 무시<br/>남은 방어 계산"]
  S3 --> S4["4 방어 감소"]
  S4 --> S5["5 증뎀<br/>방어자 등급의 공격자 증가율"]
  S5 --> S6["6 감뎀<br/>방어자 등급의 방어자 감소율"]
  S6 --> S7["7 속성 저항<br/>지금은 그대로 통과"]
  S7 --> S8{"8 치명 판정<br/>난수 2"}
  S8 -- "치명" --> S8A["치명 배율 곱하기"]
  S8 -- "아님" --> S10
  S8A --> S9{"9 절격 판정<br/>난수 3, 치명일 때만"}
  S9 -- "절격" --> S9A["절격 배율 곱하기"]
  S9 -- "아님" --> S10
  S9A --> S10{"10 단죄 판정<br/>명중이면 난수를 늘 꺼냄"}
  S10 --> S11["11 받는 피해 AllDmgTaken"]
  S11 --> S12["12 정수로 한 번 반올림, 최소 1"]
  S12 --> S13{"13 단죄 발동"}
  S13 -- "예" --> CON["최종 피해 = 방어자 현재 HP"]
  S13 -- "아니오" --> OUT["최종 피해"]
```

아래 표에서 공은 공격자, 방은 방어자 스탯입니다. 줄 번호는 모두 `Combat/CombatCore/DamageCalculator.cpp` 의 것입니다.

| 단계 | 쓰는 스탯 | 식 | 줄 |
| :--- | :--- | :--- | :--- |
| 1 스킬 계수 | 공 `Attack`, 입력 `skillCoefficient` | 피해 = 공격력 × 계수. 계수 10000 이 1배이고 나누지 않아 만분율 피해가 됨 | `DamageCalculator.cpp:165` `int64_t afterSkill = MulDivRoundSaturate(` |
| 2 명중 | 공 `Accuracy`, 방 `Evasion`, 규칙 명중 K | 회피율 = 10000 × 회피 ÷ 분모, 분모 = 회피 + 명중 × K. 난수가 회피율보다 크면 명중 | `DamageCalculator.cpp:183` `const int32_t hitRoll = rng.NextRoll();`, `DamageCalculator.cpp:185` `result.isHit = hitRoll > evasionRate;` |
| 3 관통, 방어 무시 | 방 `Defense`, 공 `ArmorPenetrationMultiplier`, 공 `IgnoreDef` | 남은 방어 = 방어력 × 남는 비율 - 방어 무시. 남는 비율 = 10000 - 관통. 0 밑이면 0 | `DamageCalculator.cpp:195` `const int64_t penFactor = SaturateAdd(kFixedScale, -atk.Get(Scripts::StatType::ArmorPenetrationMultiplier));` |
| 4 방어 감소 | 규칙 방어 K | 피해 × 감쇄 비율. 감쇄 비율 = 10000 × 방어 K ÷ 분모, 분모 = 남은 방어 + 방어 K | `DamageCalculator.cpp:209` `int64_t afterDefense = FixedMul(afterSkill, mitigationFactor, stepErr);` |
| 5 증뎀 | 공 `NormalMonDmgMultiplier`, `EliteMonDmgMultiplier`, `BossMonDmgMultiplier` 중 방어자 등급의 것 | 피해 × 10000 + 증가율 | `DamageCalculator.cpp:214` `const int64_t rankUp = SaturateAdd(kFixedScale, GetRankUpRate(atk, input.defender.rank));` |
| 6 감뎀 | 방 `NormalMonDmgDown`, `EliteMonDmgDown`, `BossMonDmgDown` 중 방어자 등급의 것 | 피해 × 10000 - 감소율 | `DamageCalculator.cpp:215` `const int64_t rankDown = SaturateAdd(kFixedScale, -GetRankDownRate(def, input.defender.rank));` |
| 7 속성 저항 | 없음 | 그대로 통과. 기획 계약이 정해지지 않아 비워 둠 | `DamageCalculator.cpp:224` `int64_t afterResist = afterRank;` |
| 8 치명 | 공 `CriticalDmgProb`, 공 `CriticalDmgMultiplier`, 방 `CritDmgResist`, 공 `DisableCriDmg` | 난수 ≤ 치명 확률이면 치명. 배율 = 치명 배율 - 치명 저항을 규칙 상하한으로 자름. `DisableCriDmg` 가 켜지면 치명 표시만 나고 배율은 안 곱함 | `DamageCalculator.cpp:230` `result.isCritical = critRoll <= atk.Get(Scripts::StatType::CriticalDmgProb);` |
| 9 절격 | 공 `SpiritProb`, 공 `SpiritMaxDmgMultiplier`, 방 `SpiritDmgResist`, 공 `DisableSpiritDmg` | 치명일 때만 난수를 꺼냄. 난수 ≤ 절격 확률이면 절격. 치명이 곱해진 피해에 절격 배율을 또 곱함 | `DamageCalculator.cpp:250` `result.isSpirit = spiritRoll <= atk.Get(Scripts::StatType::SpiritProb);`, `DamageCalculator.cpp:258` `afterSpirit = FixedMul(afterCritical, spiritMultiplier, stepErr);` |
| 10 단죄 | 공 `CondemnationProb`, 공 `DisableCond`, 입력 `isPvE`, 방어자 등급과 HP | 난수는 늘 꺼냄. 발동 조건 - 난수 ≤ 단죄 확률, `DisableCond` 꺼짐, PvE, 방어자가 보스 아님, 방어자 HP 가 최대의 10% 이하 | `DamageCalculator.cpp:274` `const int32_t condemnationRoll = rng.NextRoll();`, `DamageCalculator.cpp:279` `input.isPvE &&`, `DamageCalculator.cpp:280` `input.defender.rank != Scripts::RankType::Boss &&` |
| 11 받는 피해 | 방 `AllDmgTaken` | 피해 × 10000 + 받는 피해. 음수면 덜 받음 | `DamageCalculator.cpp:286` `const int64_t allDmgTaken = SaturateAdd(kFixedScale, def.Get(Scripts::StatType::AllDmgTaken));` |
| 12 정수화 | 없음 | 만분율을 10000 으로 나눠 한 번 반올림, 최소 1 | `DamageCalculator.cpp:292` `const int64_t roundedDamage = MulDivRoundSaturate(afterAllDmgTaken, 1, kFixedScale, stepErr);` |
| 13 단죄 적용 | 방어자 현재 HP | 단죄면 최종 피해를 방어자 남은 HP 로 바꿈. 단계별 중간값은 그대로 남김 | `DamageCalculator.cpp:299` `if (result.isCondemnation)` |

- 단죄 10% 기준은 기획 상수입니다 - `Server/Common/Constants/Constants.hpp:182` `inline static constexpr float CONDEMNATION_HP_RATE  = 10.0f;`
- 단죄 난수를 조건과 상관없이 꺼내는 까닭은 클라와 서버가 아는 방어자 HP 가 다를 수 있어서입니다. 조건으로 건너뛰면 뒤 난수가 통째로 어긋납니다 - `Combat/CombatCore/DamageCalculator.cpp:264` `// 10) 단죄 판정. roll은 적용 조건과 무관하게 항상 소비한다.`
- 난수 수는 빗나가면 1, 명중하고 치명이 아니면 3, 치명이면 4 입니다.
- 헤더 주석의 차례 목록에는 단죄가 빠져 있습니다 - `Combat/CombatCore/DamageCalculator.h:11` `스킬계수 -> 명중 -> 관통/방어무시`. 실제 차례는 위 표입니다.
- 코드 주석과 옛 문서는 절격을 기세라고 부릅니다. 코드 이름은 `Spirit` 입니다.

### 4-1. 쓰는 스탯의 Enum_Stat 값

서버 `Server/bin/Debug_All_x64/Data/Enum_Stat.csv` 기준입니다. 2026-11-12 들어온 행입니다.

| 스탯 | StatParsing | K | 하한 | 기본 | 상한 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Attack` | SUM_VALUE | 0 | 0 | 0 | 100000 |
| `Accuracy` | SUM_VALUE | 3 | 0 | 0 | 10000 |
| `Evasion` | SUM_VALUE | 0 | 0 | 0 | 10000 |
| `Defense` | SUM_VALUE | 500 | 0 | 0 | 100000 |
| `ArmorPenetrationMultiplier` | SUM_VALUE_PROB | 2000 | 0 | 0 | 5000 |
| `IgnoreDef` | SUM_VALUE | 0 | 0 | 0 | 1000 |
| `NormalMonDmgMultiplier`, `EliteMonDmgMultiplier`, `BossMonDmgMultiplier` | SUM_MULTIPLE | 0 | 0 | 0 | 100000 |
| `NormalMonDmgDown`, `EliteMonDmgDown`, `BossMonDmgDown` | SUM_VALUE_PROB | 200 | 0 | 0 | 5000 |
| `CriticalDmgProb` | SUM_VALUE_PROB | 200 | 0 | 0 | 5000 |
| `CriticalDmgMultiplier` | SUM_MULTIPLE | 0 | 10000 | 15000 | 100000 |
| `CritDmgResist` | SUM_MULTIPLE | 0 | 0 | 0 | 50000 |
| `SpiritProb` | SUM_VALUE_PROB | 5000 | 0 | 0 | 5000 |
| `SpiritMaxDmgMultiplier` | SUM_MULTIPLE | 0 | 20000 | 30000 | 100000 |
| `SpiritDmgResist` | SUM_MULTIPLE | 0 | 0 | 0 | 50000 |
| `CondemnationProb` | SUM_VALUE_PROB | 3000 | 0 | 0 | 5000 |
| `AllDmgTaken` | SUM_MULTIPLE | 0 | -5000 | 0 | 5000 |

명중 K 3 과 방어 K 500 은 이 표의 `Accuracy`, `Defense` 행에서 규칙 입력으로 옮겨집니다. 치명과 절격 배율 상하한도 각 배율 행의 하한 상한입니다 - `Server/GameServer/GameCombatDataProvider.cpp:746` `rules.accuracyValueK = accuracy.valueK;`

### 4-2. 숫자로 따라가 보기

예시 숫자입니다. 공격력 1000, 스킬 계수 20000 곧 2배, 대상은 방어 500 인 일반 몬스터, 관통과 방어 무시 0, 공격자 일반 몬스터 증뎀 1000 곧 10%, 감뎀 0, 치명 배율 기본 15000, 절격 배율 기본 30000, 저항 0, 받는 피해 0.

```mermaid
flowchart LR
  A["1 계수<br/>1000 × 2 = 2000"] --> B["4 방어 감소<br/>500 ÷ 1000 = 0.5<br/>2000 → 1000"]
  B --> C["5 증뎀 10%<br/>1000 → 1100"]
  C --> D{"8 치명"}
  D -- "아님" --> E["최종 1100"]
  D -- "치명 1.5배" --> F["1650"]
  F --> G{"9 절격"}
  G -- "아님" --> H["최종 1650"]
  G -- "절격 3배" --> I["최종 4950"]
```

치명과 절격이 함께 나면 기본값으로 4.5배입니다. 명중 쪽 예로 명중 100, 회피 30 이면 분모 = 30 + 100 × 3 = 330, 회피율 = 10000 × 30 ÷ 330 = 909 라 약 9.1% 로 빗나갑니다.

## 5. PvE 와 PvP 가 지금 갈리는 자리

대결 종류는 서버 `Resolve` 가 시전자와 대상 종류로 정하고 bool 두 개로 넘깁니다. CombatCore 가 받는 것은 `isPvE` 하나뿐입니다 - `Combat/CombatCore/CombatInput.h:54` `bool isPvE = true;`. PvP 규칙의 나머지는 서버 어댑터에 있습니다.

```mermaid
flowchart TD
  START["Resolve: 시전자와 대상 종류"] --> Q1{"시전자"}
  Q1 -- "협객 또는 영물" --> Q2{"대상"}
  Q1 -- "몬스터" --> MP["몬스터가 협객을 침<br/>isPvE 거짓"]
  Q2 -- "몬스터" --> PM["협객이 몬스터를 침<br/>isPvE 참"]
  Q2 -- "협객" --> PP["협객끼리<br/>isPvE 거짓, isPvP 참"]
  PM --> PM1["등급 = 그 몬스터 등급"]
  PM1 --> PM2["증뎀 = 공격자의 그 등급 증가율<br/>감뎀 = 몬스터의 그 등급 감소율<br/>단죄 = 보스 빼고 됨"]
  MP --> MP1["등급 = 맞는 협객의 StatCode Rank"]
  MP1 --> MP2["증뎀 = 몬스터의 그 등급 증가율<br/>감뎀 = 협객의 그 등급 감소율<br/>단죄 = 안 됨"]
  PP --> PP1["어댑터가 등급 증감 스탯 여섯을 0 으로 비움"]
  PP1 --> PP2["증뎀, 감뎀 없음<br/>단죄 = 안 됨"]
```

| 경우 | 서버 자리 |
| :--- | :--- |
| 협객끼리면 `isPvP` 를 켬 | `Server/GameServer/GameCombatSystem.cpp:50` `isPvP = true;` |
| 몬스터가 칠 때 방어자는 협객 | `Server/GameServer/GameCombatSystem.cpp:75` `defenderIsPlayer = true;` |
| 영물은 주인 능력치로 치고, 협객을 치면 PvP | `Server/GameServer/GameCombatSystem.cpp:80` `// 영물 공격은 주인 능력치로 셈하고 플레이어를 치면 PvP` |
| `isPvE` 는 방어자가 협객이 아닐 때 참 | `Server/GameServer/GameCombatSystem.cpp:145` `!defenderIsPlayer,` |
| PvP 면 공격자 등급 증뎀 셋과 방어자 등급 감뎀 셋을 0 으로 | `Server/GameServer/GameCombatEntityAdapter.cpp:245` `if (isPvP)` |
| 협객 등급은 StatCode 의 Rank | `Server/GameServer/GameCombatEntityAdapter.cpp:135` `player.GetFinalStats(), statCode->Rank, outCombatant, outError);` |

### 5-1. 몬스터 등급 처리

몬스터 등급은 스폰 행이 있으면 `SpawnMonsterTable.RankOverride`, 없으면 `StatCodeTable.Rank` 입니다 - `Server/GameServer/GameCombatEntityAdapter.cpp:60` `switch (spawn->RankOverride)`

| 등급 | 증뎀 스탯 | 감뎀 스탯 | 단죄 |
| :--- | :--- | :--- | :--- |
| 일반 `Normal` | `NormalMonDmgMultiplier` | `NormalMonDmgDown` | 됨 |
| 정예 `Elite` | `EliteMonDmgMultiplier` | `EliteMonDmgDown` | 됨 |
| 보스 `Boss` | `BossMonDmgMultiplier` | `BossMonDmgDown` | 안 됨 |
| 체험 `Prior` | 없음, 0 | 없음, 0 | 됨 |

근거 - `Combat/CombatCore/DamageCalculator.cpp:86` `case Scripts::RankType::Normal: return attacker.Get(Scripts::StatType::NormalMonDmgMultiplier);`, `Combat/CombatCore/DamageCalculator.cpp:91` `// Prior 랭크용 전용 증감 스탯이 없어 증가율 0으로 처리한다.`

등급은 늘 방어자 쪽 하나로 고릅니다. 그래서 몬스터가 협객을 칠 때도 맞는 협객의 등급으로 고릅니다. 계획서 §2-2 에 따르면 협객 기본 스탯 코드 다섯이 모두 `Normal` 이라, 협객의 일반 몬스터 감뎀이 정예와 보스에게도 먹고 정예, 보스 감뎀은 안 먹습니다. 이 다섯 행은 이번에 표로 다시 보지 않았습니다.

## 6. 패시브 1, 2순위로 바뀌는 자리

계획서 `docs/plan/planning/Core/[claude]passive_skilltree_p1p2_server_plan.md` §3 의 권고입니다. 여기서는 자리만 표시합니다. 빨간 칸이 바뀌는 곳입니다.

```mermaid
flowchart LR
  M["새 입력 필드 matchup<br/>협객 대 몬스터, 몬스터 대 협객, 협객끼리<br/>D1, D11"]:::new
  C1["1 계수"] --> C2["2 명중"]
  C2 --> C3["3, 4 관통과 방어"]
  C3 --> R5["5 증뎀<br/>+ MonDmgMultiplier<br/>+ PlayerDmgMultiplier<br/>D2"]:::new
  R5 --> R6["6 감뎀<br/>+ MonDmgDown<br/>+ PlayerDmgDown<br/>D3"]:::new
  R6 --> C7["7 속성"]
  C7 --> C8["8 치명"]
  C8 --> R9["9 절격<br/>협객끼리면 + PlayerSpiritProb<br/>D4"]:::new
  R9 --> R10["10 단죄<br/>보스면 BossMonCondemnationProb<br/>협객끼리면 PlayerCondemnationProb<br/>D5"]:::new
  R10 --> C11["11 받는 피해, 12 정수화"]
  M -.-> R5
  M -.-> R6
  M -.-> R9
  M -.-> R10
  classDef new fill:#ffe4e1,stroke:#c0392b,stroke-width:2px
```

| 새 스탯 | 들어갈 단계 | 언제 | 결정 |
| :--- | :--- | :--- | :--- |
| `MonDmgMultiplier` | 5 증뎀 | 협객이 몬스터를 칠 때 등급 증뎀에 더함 | D2 |
| `PlayerDmgMultiplier` | 5 증뎀 | 협객끼리, 등급 증뎀 대신 | D2 |
| `MonDmgDown` | 6 감뎀 | 몬스터가 협객을 칠 때 등급 감뎀에 더함 | D3 |
| `PlayerDmgDown` | 6 감뎀 | 협객끼리, 등급 감뎀 대신 | D3 |
| `PlayerSpiritProb` | 9 절격 | 협객끼리, `SpiritProb` 에 더함 | D4 |
| `BossMonCondemnationProb` | 10 단죄 | 보스 몬스터 대상, 지금 막힌 보스 단죄를 이 스탯으로만 엶 | D5 |
| `PlayerCondemnationProb` | 10 단죄 | 협객끼리, 지금 막힌 PvP 단죄를 이 스탯으로만 엶 | D5 |

서버 쪽에서 함께 바뀌는 자리

```mermaid
flowchart TD
  RS["GameCombatSystem::Resolve<br/>matchup 을 채움 D11"]:::new --> AD["GameCombatEntityAdapter<br/>PvP 등급 스탯 0 비우기를 걷음 D11"]:::new
  AD --> PV["GameCombatDataProvider<br/>kRequiredStatTypes 에 새 스탯 7 D6"]:::new
  PV --> CORE["CombatCore ComputeDamage<br/>matchup 으로 새 스탯 고름 D1 ~ D5"]:::new
  CORE --> ABI["CombatCoreC DLL, C# 바인딩<br/>안 고침 D7"]
  AH["ApplyHit 치명 뒤 기공 발동<br/>공8 ON_ATTACK_CRITICAL D9, D14"]:::side
  AG["어그로 정원과 총수<br/>방16 MonAggroAddCount D10"]:::side
  classDef new fill:#ffe4e1,stroke:#c0392b,stroke-width:2px
  classDef side fill:#e8f0fe,stroke:#1a73e8
```

- matchup 이 비어 있는 입력은 지금 공식 그대로 돕니다. 그래서 C ABI 와 기존 시험은 손대지 않아도 컴파일됩니다 - D1, D7.
- 파란 칸 둘은 CombatCore 밖입니다. 공8 은 `ApplyHit` 에서 기공 발동을 한 번 더 부르는 일, 방16 은 어그로 정원 코드 일입니다.
- 새 스탯 7 의 `Enum_Stat` 행은 이미 들어와 있습니다. `MonDmgMultiplier` 상한 30000, `PlayerDmgMultiplier` 상한 20000, 나머지 다섯은 `SUM_VALUE_PROB` 상한 5000 입니다.

## 7. 용어 표

```mermaid
flowchart LR
  subgraph ATK["공격자 스탯"]
    A1["명중 Accuracy"]
    A2["관통 ArmorPenetrationMultiplier<br/>방어 무시 IgnoreDef"]
    A3["증뎀 xxxMonDmgMultiplier"]
    A4["치명 CriticalDmgProb, CriticalDmgMultiplier"]
    A5["절격 SpiritProb, SpiritMaxDmgMultiplier"]
    A6["단죄 CondemnationProb"]
  end
  subgraph DEF["방어자 스탯"]
    D1["회피 Evasion"]
    D2["방어 Defense"]
    D3["감뎀 xxxMonDmgDown"]
    D4["치명 저항 CritDmgResist"]
    D5["절격 저항 SpiritDmgResist"]
    D6["받는 피해 AllDmgTaken"]
  end
  A1 --- D1
  A2 --- D2
  A3 --- D3
  A4 --- D4
  A5 --- D5
```

| 낱말 | 코드 이름 | 뜻 |
| :--- | :--- | :--- |
| 협객 | `EntityType::Player`, `GamePlayer` | 플레이어 캐릭터 |
| 영물 | `EntityType::Pet` | 소환 펫. 피해는 주인 능력치로 셈 |
| 기공 | `MMOCharPassiveSkill*` 테이블 | 패시브 스킬. 상시 스탯은 skill 출처로 들어감 |
| 스킬 계수 | `skillCoefficient`, 효과 `DamageCoefficient` | 공격력에 곱하는 배율. 10000 이 1배 |
| 명중, 회피 | `Accuracy`, `Evasion` | 2 단계 빗나감 판정 |
| 관통, 방어 무시 | `ArmorPenetrationMultiplier`, `IgnoreDef` | 방어력을 비율로 깎고 고정값으로 또 깎음 |
| 증뎀 | `NormalMonDmgMultiplier`, `EliteMonDmgMultiplier`, `BossMonDmgMultiplier` | 방어자 등급별 주는 피해 증가 |
| 감뎀 | `NormalMonDmgDown`, `EliteMonDmgDown`, `BossMonDmgDown` | 방어자 등급별 받는 피해 감소 |
| 치명 | `CriticalDmgProb`, `CriticalDmgMultiplier`, `CritDmgResist`, `DisableCriDmg` | 확률, 배율, 저항, 배율 끄기 |
| 절격 | `SpiritProb`, `SpiritMaxDmgMultiplier`, `SpiritDmgResist`, `DisableSpiritDmg` | 치명 뒤에만 판정하는 추가 배율. 코드 주석의 기세 |
| 단죄 | `CondemnationProb`, `DisableCond`, `isCondemnation` | HP 10% 이하 대상을 남은 HP 만큼 쳐서 쓰러뜨림 |
| 받는 피해 | `AllDmgTaken` | 방어자의 모든 받는 피해 증감 |
| 무적 | `AllDmgBlock` | CombatCore 밖에서 서버가 피해를 1 로 고정 |
| 등급 | `RankType` - `Prior`, `Normal`, `Elite`, `Boss` | 체험, 일반, 정예, 보스 |
| PvE, PvP | `isPvE`, `isPvP` | 방어자가 몬스터인지, 협객끼리인지 |
| 대결 종류 | `CombatMatchup` | 패시브 작업으로 새로 더할 입력 필드 - D1 |
| 만분율 | `kFixedScale` | 10000 = 100% = 1배 |
| 난수 | `NextRoll` | 1 ~ 10000 고른 정수 한 개 |
| 상태이상 적중, 저항 | `BurnHit`, `BurnBlock` 같은 12 짝 | 발동 효과의 상태이상 확률에 더하고 뺌 |
| 병합 방식 | `StatParsing` - `SUM_VALUE`, `SUM_MULTIPLE`, `SUM_VALUE_PROB` | `Enum_Stat` 이 스탯마다 정함 |
| 계산 방식 | `CalcType` - `ADD`, `MULTIPLE` | 테이블 효과 한 줄이 flat 인지 rate 인지 |

## 8. 확인 못 한 것

- 클라 Unity 가 지금 실제로 이 DLL 로 피해를 미리 그리는지는 확인 못 함. 클라 저장소를 보지 않았습니다. `Combat/CombatCoreC/README.md:5` `Unity 게임 코드 연결과 연출 통합은 이 범위에 포함되지 않는다` 라고 적습니다.
- 협객 기본 스탯 코드가 모두 `Normal` 이라는 것과 몬스터 스탯 코드의 등급 증감 값이 모두 0 이라는 것은 계획서 §2-2 근거입니다. 이번에 테이블로 다시 확인 못 함.
- `Enum_Stat` 값은 git 밖 `Server/bin/Debug_All_x64/Data` 의 2026-11-12 파일로 읽었습니다. YGSTable 원격과 같은지는 이번에 확인 못 함.
