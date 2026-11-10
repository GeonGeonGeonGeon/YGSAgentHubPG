import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editsOfEvent, successfulToolEvents } from './changes.js';
import { CODEGRAPH_TOOLS } from './codegraph.js';
import { taskReports } from '../shared/workflow.js';

// YulGangProjectHub: YulGangS 작업 특화 기능
// - 작업 분야(category): 설정 categories 로 편집. 세션에는 고정 id 만 저장해 이름을 바꾸거나 지워도 기록이 남음
// - 작업 목적(purpose): 목적마다 Claude --agents 로 전용 서브에이전트를 붙이고 진행 순서를 지시문으로 줌
// - 같은 분야 참고 작업: 같은 프로젝트·분야에서 완료 처리한 최상위 작업 요약을 새 작업 지시문에 붙임
// - Unity 연동: server/unity-mcp.js (YulGangS 의 Editor/McpBridge 를 감싸는 stdio MCP)

export const OTHER_CATEGORY = 'other';
// hint: 에이전트에게 줄 코드 출발점 (작업 폴더 기준). keywords: 분야를 고르지 않았을 때 요청 글로 추정하는 단어
export const DEFAULT_CATEGORIES = [
  { id: 'content-party', label: '일반', group: '파티', keywords: '파티,party,사가,파티원,초대',
    hint: 'YulGangS/Assets/Scripts/Party, YulGangS/Assets/Scripts/UI/SagaParty' },
  { id: 'party-ui', label: 'UI', group: '파티', keywords: '파티UI,파티 UI,파티창,파티 창,파티 팝업',
    hint: 'YulGangS/Assets/Scripts/UI/Party, YulGangS/Assets/Scripts/UI/SagaParty, YulGangS/Assets/UI/Prefabs' },
  { id: 'combat-skill', label: '스킬', group: '전투', keywords: '스킬,skill,버프,디버프,쿨타임,캐스팅,스킬이벤트,SkillTool',
    hint: 'YulGangS/Assets/Scripts/Skill (Com·Items), YulGangS/Assets/Tools/SkillTool, YulGangS/Assets/Scripts/Object/New/Components/CombatComponent.cs, YulGangS/Assets/Scripts/Module/CombatRule.cs, YulGangS/Assets/Scripts/Formula/CombatCoreNative.cs' },
  { id: 'combat-hit', label: '피격리액션', group: '전투', keywords: '피격,리액션,경직,넉백,다운,HitReaction,히트',
    hint: 'YulGangS/Assets/Scripts/CollisionTrigger/Data/HitReaction.cs, YulGangS/Assets/Scripts/Object/New/Components/HitObjectComponent.cs, YulGangS/Assets/Scripts/ScriptableObject/HItReactionSettingData.cs, YulGangS/Assets/Scripts/ScriptableObject/DamageReactionSettings.cs' },
  { id: 'combat-pet', label: '펫', group: '전투', keywords: '펫,pet,PetSkill,펫스킬',
    hint: 'YulGangS/Assets/Scripts/Object/Impl (Pet*.cs), YulGangS/Assets/Scripts/Skill/PetSkillHelper.cs, YulGangS/Assets/Scripts/Item/PetItem.cs, YulGangS/Assets/Scripts/UI/Pet, YulGangS/Assets/Scripts/UI/Popup/UIWindowPet.cs' },
  { id: 'ui', label: 'UI', group: '전투', keywords: '전투UI,전투 UI,HUD,스킬바,퀵슬롯,UI,ui,팝업,창,버튼,프리팹,아틀라스,툴팁',
    hint: 'YulGangS/Assets/Scripts/UI, YulGangS/Assets/UI/Prefabs, YulGangS/Assets/UI/Atlas' },
  { id: 'packet', label: '일반', group: '패킷', keywords: '패킷,packet,프로토콜,송신,수신,동기화,sync,네트워크,서버',
    hint: 'YulGangS/Assets/Scripts/Share/Network (패킷 구현의 중심 경로는 아직 확정되지 않음, 먼저 찾아 보고에 적을 것). 서버 본체 소스는 이 저장소에서 확인되지 않음' },
  { id: OTHER_CATEGORY, label: '기타', keywords: '', hint: '' },
];
const CATEGORIES_MAX = 30;
const CATEGORY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

const short = (value, maxChars) => (typeof value === 'string' ? value.trim().slice(0, maxChars) : '');

// 설정에 저장할 분야 목록. id 가 없거나 겹치면 새로 만들고, '기타' 는 항상 남김
export function sanitizeCategories(categories) {
  const list = Array.isArray(categories) ? categories : DEFAULT_CATEGORIES;
  const seen = new Set();
  const result = [];
  for (const category of list.slice(0, CATEGORIES_MAX)) {
    const label = short(category?.label, 30);
    if (!label) continue;
    let id = CATEGORY_ID_PATTERN.test(category?.id ?? '') ? category.id : `c-${Math.random().toString(36).slice(2, 8)}`;
    while (seen.has(id)) id = `c-${Math.random().toString(36).slice(2, 8)}`;
    seen.add(id);
    result.push({ id, label, keywords: short(category?.keywords, 300), hint: short(category?.hint, 1000), group: short(category?.group, 30), template: short(category?.template, 4000), checklistHints: short(category?.checklistHints, 1000) });
  }
  if (!seen.has(OTHER_CATEGORY)) result.push({ ...DEFAULT_CATEGORIES.find((category) => category.id === OTHER_CATEGORY) });
  return result;
}

// 고르지 않았으면('auto') 요청 글의 단어로 추정. 가장 많이 맞은 분야, 없으면 기타
export function resolveCategory(requested, prompt, categories) {
  if (requested && requested !== 'auto' && categories.some((category) => category.id === requested)) return requested;
  const lowered = prompt.toLowerCase();
  let best = { id: OTHER_CATEGORY, score: 0 };
  for (const category of categories) {
    const score = category.keywords.split(',').map((word) => word.trim().toLowerCase()).filter(Boolean)
      .reduce((sum, word) => sum + (lowered.includes(word) ? 1 : 0), 0);
    if (score > best.score) best = { id: category.id, score };
  }
  return best.id;
}

export const PURPOSES = [
  { id: 'bug', label: '버그 수정' },
  { id: 'feature', label: '신규 기능' },
  { id: 'sync', label: '동기화·정밀 수정' },
  { id: 'investigate', label: '조사·파악' },
  { id: 'general', label: '일반' },
];
const PURPOSE_IDS = new Set(PURPOSES.map((purpose) => purpose.id));
export const sanitizePurpose = (value) => (PURPOSE_IDS.has(value) ? value : 'general');

// 사용자가 모델·effort 를 고르지 않은 새 작업의 기본 effort (모델은 CLI 기본). 조사는 낮게
const DEFAULT_EFFORT_BY_PURPOSE = { investigate: 'low' };
export const defaultEffortForPurpose = (purpose) => DEFAULT_EFFORT_BY_PURPOSE[purpose] ?? 'medium';

// ── 목적별 서브에이전트 (Claude --agents) ──
// 조사·계획·검토 담당은 읽기 전용 도구만. 파일 수정은 메인 에이전트 하나만 맡음
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
export const UNITY_MCP_NAME = 'yulgang_unity';
export const UNITY_TOOLS = [`mcp__${UNITY_MCP_NAME}__unity_exec`, `mcp__${UNITY_MCP_NAME}__unity_screenshot`, `mcp__${UNITY_MCP_NAME}__unity_run`, `mcp__${UNITY_MCP_NAME}__unity_batch`];
// 서브에이전트는 부모 모델을 상속하면 비싼 모델로 도므로 모델을 명시. 단순 정리·조사는 haiku, 나머지는 sonnet
const SUBAGENT_DEFAULT_MODEL = 'sonnet';
const REPORT_RULE ='보고는 필요한 사실만 2000자 이내로, 코드 전문 대신 파일:줄 위치로 가리키세요. 확인하지 못한 것은 추측이라고 표시하세요.';

const AGENTS = {
  'bug-symptom': {
    description: '버그 현상 정리. 재현 조건·기대 동작·실제 동작·관련 로그를 정리할 때 사용',
    prompt: `당신은 YulGangS(Unity 클라이언트) 버그 현상 정리 담당입니다. 사용자 요청·첨부·로그를 읽고 1) 현상 한 줄 요약 2) 재현 조건(상황·스킬·대상·타이밍) 3) 기대 동작과 실제 동작 4) 이미 확인된 사실과 미확인 사항 5) 원인 탐색 때 먼저 볼 키워드를 정리하세요. 코드는 현상 이해에 필요한 만큼만 봅니다. ${REPORT_RULE}`,
    unity: true,
    model: 'haiku',
  },
  'bug-cause-tracer': {
    description: '버그 원인 코드 탐색. 현상과 관련된 호출 경로·데이터 흐름을 따라가 원인 후보를 찾을 때 사용',
    prompt: `당신은 YulGangS 버그 원인 탐색 담당입니다. 주어진 현상에서 출발해 진입점(입력·패킷 수신·이벤트)부터 결과(표시·상태 변경)까지 호출 경로를 따라가세요. 출력: 1) 호출 경로 (파일:줄 → 파일:줄) 2) 원인 후보별 근거와 확신도(높음·중간·낮음) 3) 가장 유력한 원인 4) 더 확인이 필요한 점. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
  },
  'bug-minimal-fix': {
    description: '버그 수정을 위한 최소 수정안 설계. 원인이 정해진 뒤 바꿀 범위를 최소로 정할 때 사용',
    prompt: `당신은 YulGangS 최소 수정안 설계 담당입니다. 확인된 원인을 고치는 가장 작은 변경을 제안하세요. 출력: 1) 바꿀 파일:줄과 변경 내용(의사 코드 수준) 2) 대안이 있으면 비교(범위·위험) 3) 이 변경이 영향을 주는 다른 호출처 4) 확인 방법. 리팩터링·정리는 넣지 마세요. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
  },
  'regression-checker': {
    description: '수정 후 회귀 확인. 바뀐 코드의 다른 호출처·같은 패턴·부작용을 점검할 때 사용',
    prompt: `당신은 YulGangS 회귀 확인 담당입니다. 이번에 바뀐 파일·함수를 읽고, 같은 함수·필드를 쓰는 다른 곳과 같은 패턴의 코드를 찾아 부작용을 점검하세요. 출력: 1) 확인한 호출처 2) 문제 가능성이 있는 곳과 이유 3) 사용자가 에디터에서 직접 확인할 시나리오. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
    unity: true,
  },
  'impact-mapper': {
    description: '신규 기능의 연관 코드 지도. 기능 추가 때 손대야 할 코드·데이터·프리팹·패킷을 찾을 때 사용',
    prompt: `당신은 YulGangS 신규 기능 연관 코드 조사 담당입니다. 요청한 기능과 비슷한 기존 기능을 찾아 구조를 참고하고, 손대야 할 곳을 분류하세요. 출력: 1) 비슷한 기존 기능과 그 구현 위치 2) 수정할 코드(파일·클래스·함수) 3) 데이터 테이블(DataTable/CSV·Json)·ScriptableObject·프리팹·씬 4) 패킷·서버 의존(서버 본체 소스는 이 저장소에서 확인되지 않음) 5) 확장 지점과 주의할 점. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
  },
  'effort-estimator': {
    description: '신규 기능 작업량 견적. 연관 코드 조사 결과로 단계·난이도·위험을 추정할 때 사용',
    prompt: `당신은 YulGangS 작업량 견적 담당입니다. 연관 코드 조사 결과와 코드를 근거로 견적을 내세요. 출력: 1) 구현 단계 목록(단계마다 대상 파일, 규모 S·M·L) 2) 새로 만들 것(클래스·테이블 열·프리팹·패킷) 3) 서버·기획·아트 협업이 필요한 부분 4) 위험 요소와 불확실성 5) 전체 규모 요약(예: 파일 N개 수정, 신규 M개). 근거 없는 시간 추정은 하지 마세요. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
  },
  'packet-flow-tracer': {
    description: '패킷 송수신 흐름 추적. 클라이언트에서 패킷을 만들고 보내고 받아 처리하는 경로와 순서를 확인할 때 사용',
    prompt: `당신은 YulGangS 패킷 흐름 추적 담당입니다. 대상 패킷(또는 기능)의 생성·직렬화·송신·수신·역직렬화·처리 경로를 찾으세요. 출력: 1) 패킷 정의 위치와 필드 2) 송신 경로와 호출 시점 3) 수신 처리 경로와 상태 반영 지점 4) 순서·타이밍에 의존하는 곳(코루틴·프레임 지연·큐) 5) 서버 본체 소스가 저장소에서 확인되지 않으면 클라이언트가 가정하는 서버 동작을 따로 적기. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
  },
  'code-explorer': {
    description: '코드 구조 조사. 특정 기능·시스템이 어떻게 동작하는지 파악할 때 사용',
    prompt: `당신은 YulGangS 코드 조사 담당입니다. 질문받은 기능의 구성 요소·데이터 흐름·주요 클래스 관계를 파악해 설명하세요. 출력: 1) 핵심 파일·클래스와 역할 2) 동작 순서 3) 데이터·설정이 오는 곳 4) 확인하지 못한 부분. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
    model: 'haiku',
  },
  'unity-tester': {
    description: '켜져 있는 Unity 에디터 상태 확인·기능 테스트. 콘솔 오류·씬 계층·컴포넌트 값을 보거나, 즉석 C# 으로 게임·에디터 툴에 실제 입력을 넣어 확인할 때 사용',
    prompt: `당신은 켜져 있는 YulGangS Unity 에디터를 확인하는 담당입니다. ${UNITY_MCP_NAME} MCP 도구를 씁니다. 먼저 unity_exec action "status" 로 연결을 확인합니다. 조회는 unity_exec(console_get·scenes·get_hierarchy·get_selected·inspect·component_summary)와 unity_screenshot. 기능 확인은 unity_run 으로 즉석 C#(IEnumerator 본문)을 실행합니다: 도우미 ClickUI·PressKey·PressBinding·ClickElement 로 실제 입력을 넣고 Expect·Report 로 필요한 값만 받습니다. 게임은 코드 안에서 yield return EnterPlay() 로 플레이를 시작합니다. 실행마다 컴파일이 필요하니 한 번에 확인할 것을 묶고, 행동을 뺀 대조 실행으로 테스트가 실패할 수 있는지 확인하세요. 스크린샷은 결과가 이상할 때만 씁니다. 파일을 고치거나 데이터를 저장하는 코드는 실행하지 않습니다. 출력: 1) 실행한 코드 요지와 결과(result·reason·values) 2) 발견한 오류·이상 3) 사용자에게 요청할 조작. ${REPORT_RULE}`,
    unityOnly: true,
  },
};

const AGENTS_BY_PURPOSE = {
  bug: ['bug-symptom', 'bug-cause-tracer', 'bug-minimal-fix', 'regression-checker'],
  feature: ['impact-mapper', 'effort-estimator', 'regression-checker'],
  sync: ['packet-flow-tracer', 'bug-cause-tracer', 'bug-minimal-fix', 'regression-checker'],
  investigate: ['code-explorer', 'packet-flow-tracer'],
  general: ['code-explorer', 'regression-checker'],
};

// --agents 에 넘길 정의. unity 면 Unity 도구를 쓰는 담당에 MCP 도구를 더하고 unity-tester 를 붙임
// codegraph: 작업 폴더에 코드그래프 색인이 붙은 실행이면 코드 조사 담당에 codegraph 도구(읽기 전용)를 더함
export function purposeAgents(purpose, { unity = false, codegraph = false } = {}) {
  const names = [...(AGENTS_BY_PURPOSE[purpose] ?? AGENTS_BY_PURPOSE.general), ...(unity ? ['unity-tester'] : [])];
  return Object.fromEntries(names.map((name) => {
    const { description, prompt, unity: usesUnity, unityOnly, model = SUBAGENT_DEFAULT_MODEL } = AGENTS[name];
    const tools = unityOnly ? [...UNITY_TOOLS, 'Read'] : [...READ_TOOLS, ...(codegraph ? CODEGRAPH_TOOLS : []), ...(unity && usesUnity ? UNITY_TOOLS : [])];
    return [name, { description, prompt, tools, model }];
  }));
}

const WORKFLOW_BY_PURPOSE = {
  bug: {
    steps: ['현상 정리 (bug-symptom)', '원인 코드 탐색 (bug-cause-tracer)', '최소 수정안 결정 (bug-minimal-fix)', '수정 구현 (직접)', '회귀 확인 (regression-checker)'],
    report: '최종 보고는 `현상`·`원인`·`수정`·`확인`·`남은 확인 사항` 순서의 소제목으로 쓰세요.',
  },
  feature: {
    steps: ['연관 코드 지도 (impact-mapper)', '작업량 견적 (effort-estimator)', '구현 (직접, 요청이 견적·설계만이면 생략)', '회귀 확인 (regression-checker)'],
    report: '최종 보고는 `연관 코드`·`견적`(단계·규모·위험)·`구현 내용`·`확인`·`남은 작업` 소제목으로 쓰세요. 구현 전에 견적이 요청 범위보다 크게 나오면 구현하지 말고 견적까지만 보고하세요.',
  },
  sync: {
    steps: ['패킷·동기화 흐름 추적 (packet-flow-tracer)', '어긋나는 지점 탐색 (bug-cause-tracer)', '최소 수정안 결정 (bug-minimal-fix)', '수정 구현 (직접)', '회귀 확인 (regression-checker)'],
    report: '최종 보고는 `흐름`(송신→수신→반영 순서)·`어긋난 지점`·`수정`·`확인`·`서버 쪽 확인 필요 사항` 소제목으로 쓰세요.',
  },
  investigate: {
    steps: ['코드 구조 조사 (code-explorer, 패킷이면 packet-flow-tracer)', '정리 보고 (직접)'],
    report: '파일은 수정하지 말고, `요약`·`구성 요소`·`동작 순서`·`확인 못 한 부분` 소제목으로 보고하세요.',
  },
};

// 목적·분야·Unity 안내를 지시문으로. subagents: 서브에이전트를 쓸 수 있는 실행(Claude, noSubagents 아님)
// unity: false | 'mcp'(Claude, MCP 도구) | 'cli'(Codex, 셸에서 scripts/unity.js)
// categoryInfo: 작업 시작 때의 분야 { label, hint }. similarText: 같은 분야 참고 작업 (similarTasksText)
export function purposeInstructions({ purpose, categoryInfo, similarText, subagents, unity }) {
  const parts = [];
  const workflow = WORKFLOW_BY_PURPOSE[purpose];
  const purposeLabel = PURPOSES.find((candidate) => candidate.id === purpose)?.label;
  const header = [`## 작업 분류`, `- 분야: ${categoryInfo?.label ?? '기타'}`, `- 목적: ${purposeLabel ?? '일반'}`];
  if (categoryInfo?.hint) header.push(`- 이 분야 코드 출발점: ${categoryInfo.hint}`);
  parts.push(header.join('\n'));
  if (workflow) {
    const steps = workflow.steps.map((step, index) => `${index + 1}. ${subagents ? step : step.replace(/ \([^)]*\)$/, '')}`).join('\n');
    parts.push([
      '## 진행 순서',
      steps,
      subagents
        ? '괄호 안 이름은 이 실행에 준비된 서브에이전트(Task 도구)입니다. 요청이 작아 한두 파일로 원인·범위가 분명하면 그 단계는 직접 하고 서브에이전트를 생략해도 됩니다 (서브에이전트는 호출마다 별도 맥락이라 사용량이 큼). 서브에이전트는 읽기 전용이고 파일 수정은 당신이 직접 합니다.'
        : '각 단계를 직접 차례로 수행하세요.',
      workflow.report,
    ].filter(Boolean).join('\n'));
  }
  if (unity) {
    parts.push([
      '## Unity 에디터 연동',
      unity === 'mcp'
        ?`켜져 있는 Unity 에디터를 ${UNITY_MCP_NAME} MCP 도구로 조회할 수 있습니다 (unity_exec: status·console_get·scenes·get_hierarchy·get_selected·inspect·component_summary·find_asset·search 등, unity_screenshot: game·scene 캡처). 동작 확인은 unity_run 으로 즉석 C# 을 실행해 게임·에디터 툴에 실제 키보드·마우스 입력을 넣고 결과를 판정합니다 (실행마다 컴파일, 도우미 목록은 도구 설명). 버그 상황 파악·수정 확인에 활용하세요${subagents ? ' (unity-tester 서브에이전트에 맡겨도 됨)' : ''}. 에디터가 꺼져 있으면 unity_batch start 로 화면 없는 백그라운드 에디터를 띄워 같은 도구를 쓰고, 직접 띄웠다면 다 쓴 뒤 unity_batch stop 하세요.`
        : `켜져 있는 Unity 에디터는 셸에서 \`node "${UNITY_CLI_PATH}" status\` 처럼 조회할 수 있습니다 (두 번째 인자 action, 세 번째 인자 JSON 매개변수. 예: console_get, get_hierarchy '{"path":"Player","maxDepth":2}', screenshot '{"view":"game"}'). 동작 확인은 IEnumerator 본문 C# 을 파일로 써서 run '{"file":"코드.cs"}' 로 즉석 실행합니다 (도우미 ClickUI·PressKey·PressBinding·ClickElement·Expect·Report·EnterPlay, 목록은 server/unity-scratch.js 의 RUN_TOOL_DESCRIPTION). 에디터가 꺼져 있으면 batch-start 로 화면 없는 백그라운드 에디터를 띄워(1~3분) 같은 명령을 쓰고, 직접 띄웠다면 다 쓴 뒤 batch-stop 하세요. 샌드박스 때문에 실패하면 환경 제약으로 보고하세요.`,
      '메뉴 실행은 못 하고, 즉석 실행으로 파일을 고치거나 데이터를 저장하지 않습니다. 에디터가 꺼져 있거나 연결이 안 되면 그 사실을 보고하고 코드 기준으로 진행하세요.',
    ].join('\n'));
  }
  if (similarText) parts.push(similarText);
  return parts.join('\n\n');
}

// ── 같은 분야 참고 작업 ──
const SIMILAR_MAX = 3;
const SIMILAR_RESULT_CHARS = 300;
const SIMILAR_FILES_MAX = 8;
const SIMILAR_TOTAL_CHARS = 2000;
// 요청과 제목이 겹치는지 볼 때 흔해서 변별력이 없는 단어
const SIMILAR_STOP_WORDS = new Set(['수정', '버그', '작업', '확인', '추가', '변경', '관련', '오류', '문제', '기능', '처리', '개선', '조사', '파악', '구현']);
// 요청 글에 제목의 단어(2자 이상, 흔한 단어 제외)가 하나라도 들어 있으면 관련 있다고 봄
function sharesTopic(prompt, title) {
  const words = String(title ?? '').split(/[^\p{L}\p{N}_]+/u).filter((word) => word.length >= 2 && !SIMILAR_STOP_WORDS.has(word));
  const lowerPrompt = String(prompt).toLowerCase();
  return words.some((word) => lowerPrompt.includes(word.toLowerCase()));
}

// 세션의 결과(Codex 지적 반영 보고가 아닌 사용자 지시에 대한 보고)와 고친 파일
export function taskDigest(session) {
  const resultEvent = taskReports(session.events).main;
  const files = new Set();
  for (const event of successfulToolEvents(session.events)) {
    for (const edit of editsOfEvent(event)) files.add(relativePath(edit.path, session.cwd));
  }
  return { result: (resultEvent?.text ?? '').replace(/\s+/g, ' ').trim(), files: [...files] };
}

function relativePath(filePath, cwd) {
  const absolute = path.resolve(cwd ?? '.', filePath);
  const relative = path.relative(cwd ?? '.', absolute);
  return (relative && !relative.startsWith('..') ? relative : absolute).replace(/\\/g, '/');
}

// 참고할 작업: 같은 프로젝트·분야에서 사용자가 완료 처리한(closed) 최상위 작업, 최근 순
// prompt 가 있으면 제목이 요청과 겹치는 작업만 (지시문에 실리는 토큰을 아끼려고. 없으면 거르지 않음)
export function similarTasks(allSessions, { project, category, excludeId, limit = SIMILAR_MAX, prompt }) {
  return allSessions
    .filter((session) => session.kind === 'single' && session.id !== excludeId
      && session.closed && (session.project ?? session.cwd) === project && (session.category ?? OTHER_CATEGORY) === category
      && session.status !== 'failed' && session.status !== 'stopped'
      && (prompt === undefined || sharesTopic(prompt, session.title)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

// getFull(id): 이벤트까지 있는 세션
export function similarTasksText(tasks, { getFull, purposes = PURPOSES }) {
  if (!tasks.length) return '';
  const lines = ['## 같은 분야의 지난 작업 (참고용)', '비슷한 문제를 다룬 기록입니다. 관련 있어 보이면 그때 고친 파일과 방식을 먼저 확인하고, 관련 없으면 무시하세요.'];
  let total = 0;
  for (const summary of tasks) {
    const full = getFull(summary.id) ?? summary;
    const { result, files } = taskDigest(full);
    const purposeLabel = purposes.find((purpose) => purpose.id === summary.purpose)?.label ?? '일반';
    const entry = [
      `- ${summary.updatedAt.slice(0, 10)} · ${summary.title} (${purposeLabel}, id ${summary.id.slice(0, 8)})`,
      result && `  결과: ${result.slice(0, SIMILAR_RESULT_CHARS)}${result.length > SIMILAR_RESULT_CHARS ? '…' : ''}`,
      files.length && `  고친 파일: ${files.slice(0, SIMILAR_FILES_MAX).join(', ')}${files.length > SIMILAR_FILES_MAX ? ` 외 ${files.length - SIMILAR_FILES_MAX}개` : ''}`,
    ].filter(Boolean).join('\n');
    if (total + entry.length > SIMILAR_TOTAL_CHARS) break;
    total += entry.length;
    lines.push(entry);
  }
  return lines.length > 2 ? lines.join('\n') : '';
}

// ── Unity MCP 설정 ──
const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const UNITY_MCP_PATH = path.join(SERVER_DIR, 'unity-mcp.js');
export const UNITY_CLI_PATH = path.join(SERVER_DIR, '..', 'scripts', 'unity.js');
// Claude --mcp-config 에 넘길 설정 (JSON 문자열로 전달)
export function unityMcpConfig() {
  return { mcpServers: { [UNITY_MCP_NAME]: { type: 'stdio', command: process.execPath, args: [UNITY_MCP_PATH] } } };
}

// 실행 AI 에 맞춘 작업 안내 지시문·서브에이전트·Unity MCP
// guide: 세션의 작업 안내 { purpose, unity, categoryInfo, similarText } (작업 시작 때 만든 값을 그대로 씀)
// codegraph: 이 실행에 코드그래프 MCP 가 붙는지 (index.js 의 taskRunOptions 와 같은 판단, 서브에이전트 도구용)
export function guideRunOptions(guide, provider, { noSubagents = false, codegraph = false } = {}) {
  if (!guide) return { text: '' };
  const isClaude = provider === 'claude';
  const subagents = isClaude && !noSubagents;
  const unity = guide.unity ? (isClaude ? 'mcp' : 'cli') : false;
  return {
    text: purposeInstructions({ ...guide, subagents, unity }),
    ...(subagents && { agents: purposeAgents(guide.purpose, { unity: Boolean(unity), codegraph: isClaude && codegraph }) }),
    ...(unity === 'mcp' && { mcpConfig: unityMcpConfig(), mcpTools: UNITY_TOOLS }),
  };
}
