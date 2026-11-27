import path from 'node:path';
import { editsOfEvent, successfulToolEvents } from './changes.js';
import { CODEGRAPH_TOOLS } from './codegraph.js';
import { taskReports } from '../shared/workflow.js';

// YulGangProjectHub: YulGangS 작업 특화 기능
// - 작업 분야(category): 설정 categories 로 편집. 세션에는 고정 id 만 저장해 이름을 바꾸거나 지워도 기록이 남음
// - 작업 목적(purpose): 목적마다 Claude --agents 로 전용 서브에이전트를 붙이고 진행 순서를 지시문으로 줌
// - 같은 분야 참고 작업: 같은 프로젝트·분야에서 완료 처리한 최상위 작업 요약을 새 작업 지시문에 붙임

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
// 허브 관리 작업(AgentHubPG 프로젝트) 분야 (2026-11-13). 상주 프로필이 생긴 뒤(2026-11-16)로는 처음 만들 때의 기본값이고, 항상 남는 것은 허브 기타·지난 허브 대화뿐 (sanitizeCategories allHub),
// 허브 작업은 이 안에서만, 다른 프로젝트 작업은 이 밖에서만 고름 (categoriesFor). 지난 허브 대화는 화면이 'hub-legacy' 로 묶음
export const HUB_CATEGORY_PREFIX = 'hub-';
export const HUB_OTHER_CATEGORY = 'hub-other';
export const HUB_LEGACY_CATEGORY = 'hub-legacy';
export const HUB_CATEGORIES = [
  { id: 'hub-web', label: '화면', group: '허브', keywords: '화면,web/src,jsx,css,버튼,사이드바,패널,컴포넌트,React,Astryx', hint: 'web/src' },
  { id: 'hub-server', label: '서버', group: '허브', keywords: '서버,server,API,세션,실행,검증,shared,어댑터', hint: 'server, shared' },
  { id: 'hub-docs', label: '문서·지도', group: '허브', keywords: '문서,README,안내서,docs,지도,maps,가이드', hint: 'README.md, docs/guide, docs/maps' },
  { id: 'hub-scripts', label: '스크립트·설정', group: '허브', keywords: '스크립트,scripts,.bat,package.json,훅,hook,빌드,설치', hint: 'scripts, package.json, start.bat' },
  { id: HUB_OTHER_CATEGORY, label: '기타', group: '허브', keywords: '', hint: '' },
  { id: HUB_LEGACY_CATEGORY, label: '지난 허브 대화', group: '허브', keywords: '', hint: '' },
];
export const CATEGORIES_MAX = 30;
export const CATEGORY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

const short = (value, maxChars) => (typeof value === 'string' ? value.trim().slice(0, maxChars) : '');
const isHubCategory = (id) => typeof id === 'string' && id.startsWith(HUB_CATEGORY_PREFIX);

// 작업이 고를 수 있는 분야: 허브 작업은 허브 분야(지난 허브 대화 제외), 그 밖은 허브 분야를 뺀 목록. fallback 은 맞는 분야가 없을 때
export function categoriesFor(categories, hub) {
  const list = categories.filter((category) => (hub ? isHubCategory(category.id) && category.id !== HUB_LEGACY_CATEGORY : !isHubCategory(category.id)));
  return { list, fallback: hub ? HUB_OTHER_CATEGORY : OTHER_CATEGORY };
}

// 설정에 저장할 분야 목록. id 가 없거나 겹치면 새로 만들고, '기타'·허브 기타·지난 허브 대화는 항상 남김
// allHub: 빠진 허브 기본 분야를 모두 채움 (코드 기본 목록·처음 만들 때). 프로필이 원본인 저장·목록은 false 라 지운 허브 담당이 되살아나지 않음
const REQUIRED_HUB_IDS = new Set([HUB_OTHER_CATEGORY, HUB_LEGACY_CATEGORY]);
export function sanitizeCategories(categories, { allHub = true } = {}) {
  const list = Array.isArray(categories) ? categories : DEFAULT_CATEGORIES;
  const seen = new Set();
  const result = [];
  for (const category of list.slice(0, CATEGORIES_MAX)) {
    const label = short(category?.label, 30);
    if (!label) continue;
    let id = CATEGORY_ID_PATTERN.test(category?.id ?? '') ? category.id : `c-${Math.random().toString(36).slice(2, 8)}`;
    while (seen.has(id)) id = `c-${Math.random().toString(36).slice(2, 8)}`;
    seen.add(id);
    result.push({ id, label, keywords: short(category?.keywords, 300), hint: short(category?.hint, 1000), group: short(category?.group, 30), template: short(category?.template, 4000), checklistHints: short(category?.checklistHints, 1000), expertPrompt: short(category?.expertPrompt, 2000) });
  }
  if (!seen.has(OTHER_CATEGORY)) result.push({ ...DEFAULT_CATEGORIES.find((category) => category.id === OTHER_CATEGORY) });
  for (const category of HUB_CATEGORIES) if (!seen.has(category.id) && (allHub || REQUIRED_HUB_IDS.has(category.id))) result.push({ ...category, template: '', checklistHints: '', expertPrompt: '' });
  return result;
}

// 고르지 않았으면('auto') 요청 글의 단어로 추정. 가장 많이 맞은 분야, 없으면 fallback(기타)
export function resolveCategory(requested, prompt, categories, fallback = OTHER_CATEGORY) {
  if (requested && requested !== 'auto' && categories.some((category) => category.id === requested)) return requested;
  const lowered = prompt.toLowerCase();
  let best = { id: fallback, score: 0 };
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
// 서브에이전트는 부모 모델을 상속하면 비싼 모델로 도므로 모델을 명시. 단순 정리·조사는 haiku, 나머지는 sonnet
const SUBAGENT_DEFAULT_MODEL = 'sonnet';
const REPORT_RULE ='보고는 필요한 사실만 2000자 이내로, 코드 전문 대신 파일:줄 위치로 가리키세요. 확인하지 못한 것은 추측이라고 표시하세요.';

const AGENTS = {
  'bug-symptom': {
    description: '버그 현상 정리. 재현 조건·기대 동작·실제 동작·관련 로그를 정리할 때 사용',
    prompt: `당신은 YulGangS(Unity 클라이언트) 버그 현상 정리 담당입니다. 사용자 요청·첨부·로그를 읽고 1) 현상 한 줄 요약 2) 재현 조건(상황·스킬·대상·타이밍) 3) 기대 동작과 실제 동작 4) 이미 확인된 사실과 미확인 사항 5) 원인 탐색 때 먼저 볼 키워드를 정리하세요. 코드는 현상 이해에 필요한 만큼만 봅니다. ${REPORT_RULE}`,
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
};

const AGENTS_BY_PURPOSE = {
  bug: ['bug-symptom', 'bug-cause-tracer', 'bug-minimal-fix', 'regression-checker'],
  feature: ['impact-mapper', 'effort-estimator', 'regression-checker'],
  sync: ['packet-flow-tracer', 'bug-cause-tracer', 'bug-minimal-fix', 'regression-checker'],
  investigate: ['code-explorer', 'packet-flow-tracer'],
  general: ['code-explorer', 'regression-checker'],
};

// --agents 에 넘길 정의
// codegraph: 작업 폴더에 코드그래프 색인이 붙은 실행이면 코드 조사 담당에 codegraph 도구(읽기 전용)를 더함
export function purposeAgents(purpose, { codegraph = false } = {}) {
  const names = AGENTS_BY_PURPOSE[purpose] ?? AGENTS_BY_PURPOSE.general;
  return Object.fromEntries(names.map((name) => {
    const { description, prompt, model = SUBAGENT_DEFAULT_MODEL } = AGENTS[name];
    const tools = [...READ_TOOLS, ...(codegraph ? CODEGRAPH_TOOLS : [])];
    return [name, { description, prompt, tools, model }];
  }));
}

// ── 분야 전문가 (소분류마다 하나, 읽기 전용) ──
// 목적별 서브에이전트와 함께 붙음. 프롬프트는 담당 상주 프로필(소개 expertPrompt·기억 memory·점검 항목 checklistHints, server/residents.js)·hint·keywords·분야 작업 메모·관련 지도로 만듦
export const EXPERT_AGENT = 'domain-expert';
const EXPERT_NOTES_MAX = 15;
const EXPERT_NOTES_CHARS = 2000;

// category: 정리된 분야 항목, label: 표시 이름(대분류 / 소분류), notes: 분야 메모 글 목록(오래된 것부터), mapNames: 관련 지도 이름
// 설명·코드 출발점·추정 단어·점검 항목·메모·지도가 모두 비면(예: 기타) 붙이지 않음(null)
export function expertAgent({ category, label, notes = [], mapNames = [] }, { codegraph = false } = {}) {
  if (!category) return null;
  const picked = [];
  let total = 0;
  for (const note of [...notes].reverse().slice(0, EXPERT_NOTES_MAX)) {
    if (total + note.length > EXPERT_NOTES_CHARS) break;
    total += note.length;
    picked.unshift(note);
  }
  if (!category.expertPrompt && !category.memory && !category.hint && !category.keywords && !category.checklistHints && !picked.length && !mapNames.length) return null;
  const facts = [
    category.hint && `- 코드 출발점: ${category.hint}`,
    category.keywords && `- 분야 단어: ${category.keywords}`,
    category.checklistHints && `- 이 분야 점검 항목: ${category.checklistHints}`,
    mapNames.length && `- 관련 시스템 지도(먼저 읽고, 코드와 다르면 코드를 믿을 것): ${mapNames.map((name) => `docs/maps/${name}.md`).join(', ')}`,
    picked.length && `- 작업 메모(다른 작업이 코드로 확인한 사실):\n${picked.map((note) => `  - ${note}`).join('\n')}`,
  ].filter(Boolean);
  return {
    description: `${label} 분야 전문가. 이 분야의 코드 위치·관례·함정을 조사하거나 여러 파일(3개 이상)에 걸친 변경 범위를 정할 때 사용`,
    prompt: [
      `당신은 이 프로젝트의 \`${label}\` 분야 전문가입니다.${category.expertPrompt ? ` ${category.expertPrompt}` : ''}`,
      category.memory && `담당 상주 기억 (정리된 핵심 파일·관례·함정·검증 방법. 코드와 다르면 코드를 믿을 것):\n${category.memory}`,
      facts.length && `이 분야 자료:\n${facts.join('\n')}`,
      `메인 에이전트의 질문에 이 분야 지식과 코드 확인으로 답하세요: 관련 파일·클래스 위치, 분야 관례, 함정, 바꾸면 영향받는 곳, 확인할 점. 파일은 수정하지 않습니다. ${REPORT_RULE}`,
    ].filter(Boolean).join('\n\n'),
    tools: [...READ_TOOLS, ...(codegraph ? CODEGRAPH_TOOLS : [])],
    model: SUBAGENT_DEFAULT_MODEL,
  };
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

// 목적·분야 안내를 지시문으로. subagents: 서브에이전트를 쓸 수 있는 실행(Claude, noSubagents 아님)
// categoryInfo: 작업 시작 때의 분야 { label, hint, core(담당 상주 핵심) }. similarText: 같은 분야 참고 작업 (similarTasksText)
// expert: 분야 전문가 서브에이전트를 붙였는지. expertPrompt: 서브에이전트가 없는 실행(Codex·서브에이전트 끔)에 지시문으로 줄 분야 전문가 설명
export function purposeInstructions({ purpose, categoryInfo, similarText, subagents, expert = false, expertPrompt = '' }) {
  const parts = [];
  const workflow = WORKFLOW_BY_PURPOSE[purpose];
  const purposeLabel = PURPOSES.find((candidate) => candidate.id === purpose)?.label;
  const header = [`## 작업 분류`, `- 분야: ${categoryInfo?.label ?? '기타'}`, `- 목적: ${purposeLabel ?? '일반'}`];
  if (categoryInfo?.hint) header.push(`- 이 분야 코드 출발점: ${categoryInfo.hint}`);
  parts.push(header.join('\n'));
  const residentText = residentCoreText(categoryInfo);
  if (residentText) parts.push(residentText);
  if (workflow) {
    const steps = workflow.steps.map((step, index) => `${index + 1}. ${subagents ? step : step.replace(/ \([^)]*\)$/, '')}`).join('\n');
    parts.push([
      '## 진행 순서',
      steps,
      subagents
        ? '괄호 안 이름은 이 실행에 준비된 서브에이전트(Task 도구)입니다.'
        : '각 단계를 직접 차례로 수행하세요.',
      workflow.report,
    ].filter(Boolean).join('\n'));
  }
  const expertText = subagentText({ subagents, expert, expertPrompt, label: categoryInfo?.label });
  if (expertText) parts.push(expertText);
  if (similarText) parts.push(similarText);
  return parts.join('\n\n');
}

// 담당 상주의 핵심(첫 턴 지시문용, 1000자). 없으면 ''
const RESIDENT_CORE_MAX = 1000;
export function residentCoreText(categoryInfo) {
  const core = String(categoryInfo?.core ?? '').trim().slice(0, RESIDENT_CORE_MAX);
  // 테스트 레시피(프로필 test): 허브 자동 확인이 프로젝트 테스트 명령 뒤에 붙여 돌림 (index.js autoCheckResults)
  const recipe = String(categoryInfo?.test ?? '').trim();
  if (!core && !recipe) return '';
  return [
    `## 담당 상주 (${categoryInfo.label ?? '이 분야'} 담당)`,
    core && `담당 상주가 정리한 이 분야의 핵심입니다. 코드와 다르면 코드를 믿으세요.\n${core}`,
    recipe && `테스트 레시피: 파일을 고친 턴이 끝나면 허브가 프로젝트 테스트 명령에 \`${recipe}\` 를 붙여 자동 확인합니다. 바꾼 동작이 이 레시피에 걸리는 테스트로 확인되게 하세요.`,
  ].filter(Boolean).join('\n');
}

// 서브에이전트 사용 규칙(서브에이전트를 쓰는 실행) 또는 분야 전문가 관점(지시문만 받는 실행)
function subagentText({ subagents, expert = false, expertPrompt = '', label }) {
  if (subagents) {
    return [
      '## 서브에이전트 사용',
      expert && `- \`${EXPERT_AGENT}\`: ${label ?? '이'} 분야 전문가(읽기 전용). 분야 코드 위치·관례·함정 조사나 여러 파일에 걸친 변경 범위 판단에 씁니다.`,
      '- 서브에이전트(목적별 단계 담당·분야 전문가)는 고칠 파일이 3개 이상이거나 따로 조사가 필요할 때만 부르고, 그 밖에는 직접 하세요 (호출마다 별도 맥락이라 사용량이 큼).',
      '- 서브에이전트는 모두 읽기 전용입니다. 파일 수정은 당신(메인)만 합니다.',
    ].filter(Boolean).join('\n');
  }
  return expertPrompt ? `## 분야 전문가 관점 (${label ?? '이 분야'})\n${expertPrompt}` : '';
}

// 허브 관리 작업용: 목적별 서브에이전트(YulGangS 전용) 없이 담당 상주 핵심 + 분야 전문가만. 둘 다 없으면 { text: '' }
export function expertRunOptions(guide, provider, { noSubagents = false, codegraph = false, expert = null } = {}) {
  const subagents = provider === 'claude' && !noSubagents;
  const label = guide.categoryInfo?.label ?? expert?.category?.label;
  const definition = subagents && expert ? expertAgent({ ...expert, label }, { codegraph }) : null;
  const join = (...parts) => parts.filter(Boolean).join('\n\n');
  const residentText = residentCoreText(guide.categoryInfo);
  if (definition) return { text: join(residentText, subagentText({ subagents: true, expert: true, label })), agents: { [EXPERT_AGENT]: definition } };
  return { text: join(residentText, subagents ? '' : subagentText({ subagents: false, expertPrompt: expert?.category?.expertPrompt ?? '', label })) };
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

// 실행 AI 에 맞춘 작업 안내 지시문·서브에이전트
// guide: 세션의 작업 안내 { purpose, categoryInfo, similarText } (작업 시작 때 만든 값을 그대로 씀)
// codegraph: 이 실행에 코드그래프 MCP 가 붙는지 (index.js 의 taskRunOptions 와 같은 판단, 서브에이전트 도구용)
// expert: 분야 전문가 재료 { category, notes, mapNames } (expertAgent). 서브에이전트를 못 쓰는 실행(Codex 메인·서브에이전트 끔)은
// 지시문만 받으므로 전문가 설명(expertPrompt)만 지시문에 넣음 (코드 출발점·지도·메모는 지시문·턴 요청에 이미 들어감)
export function guideRunOptions(guide, provider, { noSubagents = false, codegraph = false, expert = null } = {}) {
  if (!guide) return { text: '' };
  const isClaude = provider === 'claude';
  const subagents = isClaude && !noSubagents;
  const expertDefinition = subagents && expert ? expertAgent({ ...expert, label: guide.categoryInfo?.label ?? expert.category?.label }, { codegraph }) : null;
  return {
    text: purposeInstructions({ ...guide, subagents, expert: Boolean(expertDefinition), expertPrompt: subagents ? '' : expert?.category?.expertPrompt ?? '' }),
    ...(subagents && { agents: { ...purposeAgents(guide.purpose, { codegraph: isClaude && codegraph }), ...(expertDefinition && { [EXPERT_AGENT]: expertDefinition }) } }),
  };
}
