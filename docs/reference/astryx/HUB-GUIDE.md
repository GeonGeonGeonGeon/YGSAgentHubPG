# Astryx 보존본 — 허브 UI 작업 안내

UI 작업(화면·팝업·레이아웃·스타일)을 할 때 읽는 안내서. 이 폴더(`docs/reference/astryx/`)는 원본 `astryx-main`(2026-11-11 삭제 예정)에서 AI 가 참고할 지식만 원래 상대 경로 그대로 옮겨 둔 보존본이다.

## 1. Astryx 는 무엇인가

- Meta 의 공개 웹 디자인 시스템 (Beta, 컴포넌트 150개 이상, 원본 저장소 `github.com/meta/astryx`). 보존본 버전 core·cli **0.7.14**
- 기반: React/ReactDOM **19 이상** + StyleX `^0.19.0` (Tailwind 도 지원). CLI 는 Node **22.13 이상**
- 라이선스 MIT, 저작권 Meta Platforms, Inc. — 복사·재배포 때 `LICENSE` 를 함께 둔다
- 구성: 컴포넌트 라이브러리(`@astryxdesign/core`) + 테마 + CLI(`@astryxdesign/cli`, 문서·템플릿·테마 생성을 AI 가 읽기 좋게 제공) + AI 스킬(`plugins/astryx/skills/astryx/SKILL.md`) + 원격 MCP(`https://astryx.atmeta.com/mcp`, `search`·`get` 도구, 미검증)

## 2. 작업 대상별 적용 방법

먼저 작업 대상이 어디인지 정하고 해당 절만 따른다.

### 2-1. 허브 화면 (`web/src`, React 18)

- 2026-11-11 사용자가 허브 화면 전체를 Astryx 로 옮기기로 결정했고, React 19 와 Astryx 0.7.13 이 설치됐다. 7장 순서대로 화면 단위로 옮기며(진행 상황도 7장), 새 화면·부품은 Astryx 부품으로 만든다. 아래 두 줄은 아직 옮기지 않은 화면에만 적용한다
- 허브 자체 디자인 시스템이 우선이다: 토큰은 `web/src/styles.css` 맨 위 `:root`, 규칙은 안내서 3장 `디자인 시스템`(`docs/guide/03-screens.md`). Astryx 와 충돌하면 허브 규칙을 따른다
- Astryx 는 설계·검토 기준으로만 쓴다: 아래 3장의 원칙과 4장의 점검표로 새 화면의 위계·간격·상태 표현을 정하고, 납품 전에 점검한다. Astryx 컴포넌트 이름은 "이런 패턴은 공용 부품으로 묶을 가치가 있다"는 신호로만 읽는다

### 2-2. YulGangS 게임 UI (Unity uGUI 프리팹·`Assets/Scripts/UI`)

- 컴포넌트·CLI·토큰 이름은 해당 없다 (웹 전용). 프로젝트의 기존 프리팹·아틀라스·UI 스크립트 관례가 항상 우선이다
- 새 창·팝업 배치나 개편처럼 설계 판단이 필요할 때만 3장의 일반 원칙(공간 위계·글자 위계·색 강조·상태·모션)을 참고한다. 버그 수정·데이터 연결 작업이면 읽지 않아도 된다

### 2-3. 새 웹 프로젝트 (React 19 로 새로 만들거나 이미 Astryx 를 쓰는 곳)

Astryx 를 정식으로 쓴다. 보존본 스킬(`plugins/astryx/skills/astryx/SKILL.md`)의 흐름:

1. 프로젝트 폴더에서 `npm install @astryxdesign/core @astryxdesign/theme-neutral @stylexjs/stylex` 와 `npm install -D @astryxdesign/cli`, 그다음 `npx astryx init` (프로젝트용 AI 지침 생성)
2. `astryx search '<필요한 것>'` → `astryx build "<아이디어>"`(어느 템플릿에서 시작할지·부족한 부분·순서 안내, 실제 빌드 아님) → `astryx template <이름> <경로>`(틀·간격·패딩 유지, 내용만 교체) → 부족한 부분은 `astryx template <Block>`, 컴포넌트는 `astryx component <Name>` 으로 props 확인 후 사용
3. 납품 전: 파일을 다시 읽어 raw `<div>`/`<span>`, `.css` import·`@apply`, 하드코딩 `#hex`/`px` 를 컴포넌트·토큰으로 바꾸고, 실제 빌드를 돌린다
- 설치 전 한 번 실행은 `npx @astryxdesign/cli …` (`npx astryx` 는 다른 패키지로 해석될 수 있음). `--dense`·`--json`·`astryx docs <topic> --index` 로 필요한 부분만 읽는다
- npm 배포 여부는 확인하지 못했다 (2026-11-11, 레지스트리 접근 실패). 설치가 안 되면 보존본 문서(아래 5장)를 직접 읽고, 소스가 필요하면 원본 저장소에서 다시 받는다

## 3. 핵심 원칙 (허브·Unity 에도 통하는 것)

`node_modules/@astryxdesign/cli/assets/docs/principles.doc.mjs`, `docs/design/*.md` 요약.

- 부품 우선: 공용 부품이 있는 패턴은 부품으로 만든다. 없는 props·부품을 지어내지 않는다 (먼저 문서 확인)
- 틀 먼저: 화면 껍데기와 영역 배분을 정한 뒤 내용을 채운다. 빈 화면에서 시작하지 말고 비슷한 기존 화면(템플릿)에서 시작해 틀·간격·패딩을 유지한다
- 조밀한 데이터는 행으로: 표·목록은 구분선 있는 행으로 가장자리까지. 카드는 위젯·갤러리·설정 묶음에만 쓰고, 목록 항목마다 카드로 감싸지 않는다
- 의미 토큰: 색·간격·모서리·그림자는 용도 이름의 토큰으로. 하드코딩 색·px 금지 (테마·다크 모드가 자동으로 맞음)
- 공간 위계 (`spatial-hierarchy.md`): 가까운 것이 관련된 것. 간격은 요소 안 < 묶음 사이 < 구역 사이 순으로 커진다. 테두리·카드를 더하기 전에 간격·정렬로 묶음을 만든다. 한 간격만 반복하지 말고 위계가 보이게 차이를 둔다. 좁은 폭·빈 상태·오류 상태에서도 묶음 관계가 유지돼야 한다
- 상태 표현: 사람이 바꾸는 상태(hover·press·focus·선택, `user-states.md`), 시스템 상태(비활성·로딩·처리 중·결과 알림, `system-states.md`), AI 상태(생각 중·스트리밍·도구 실행·대기, `agentic-states.md` — 허브의 작업 진행 표시에 특히 참고)를 구분해 표현한다
- 배지는 장식이 아니다: 개수·열거형 상태에만. 상태 표시는 점(StatusDot)·토큰 모양으로
- 입력은 제어형(value + onChange), 이동은 라우터 연동 링크로
- 모션은 의미가 있을 때만, 감속 모션 설정(reduced motion)에서는 즉시 바뀌거나 짧은 cross-fade (`motion.md`·`reduced-motion.md`)

## 4. 납품 전 점검표

`node_modules/@astryxdesign/cli/assets/docs/is-my-code-good.doc.mjs` 의 공통 기준을 줄인 것. 항목마다 `좋음`·`손볼 것`·`확인 못 함` 으로 판단하고, 증거가 없는 것을 통과로 치지 않는다.

1. 앱 맞춤: 같은 일을 하는 옆 화면과 껍데기·머리줄·동작 버튼·간격·밀도를 비교했다. 문서화된 앱 관례는 일반 패턴과 달라도 결함이 아니다
2. 부품: 공용 부품이 맡을 수 있는 패턴을 raw 요소로 다시 만들지 않았다 (raw 요소를 PascalCase 도우미로 감싼 것도 같은 문제)
3. 아이콘: 아이콘 부품으로 그렸다 (raw SVG 남발 금지)
4. 스타일: 부품 props·토큰으로 먼저 해결했고, 남은 사용자 정의 규칙마다 이유가 있다. 간격 값을 바꿀 때는 픽셀→단계 대응을 추측하지 않고 토큰 표를 확인했다
5. 레이아웃: 구조·위계·간격·반응형이 레이아웃 부품으로 표현됐다
6. 상태: 빈·로딩·오류·긴 내용·상호작용 상태를 실제로 그려 봤다. 좁은 폭·넓은 폭·각 테마(허브는 미드나이트/클래식, 화면 밀도 3단계)를 확인했다
7. 건강: import 가 해석되고, 도달 가능한 상태를 다 처리하며, 죽은 코드가 없다. 빌드·검사를 실제로 돌렸고, 못 돌린 것은 못 돌렸다고 남겼다

## 5. 보존본 지도 (질문별로 읽을 파일)

모든 경로는 이 폴더 기준이고, `node_modules/@astryxdesign/` 경로만 허브 루트 기준이다(2026-11-14 보존본 `packages/` 사본(0.7.14)을 지우고 설치본(0.7.13) 문서를 보게 함). `.doc.mjs` 는 JS 객체로 된 문서라 `title`·`text`·`items` 값만 읽으면 된다. 큰 파일은 Grep 으로 `title:` 을 찾아 필요한 범위만 읽는다. 이 폴더는 허브 루트 `.ignore`·`codegraph.json` 에서 검색·색인을 빼 두었으므로, 찾을 때는 Grep 의 경로를 이 폴더로 직접 지정한다.

- AI 사용법 전체: `plugins/astryx/skills/astryx/SKILL.md`(1.8KB), `node_modules/@astryxdesign/cli/assets/docs/working-with-ai.doc.mjs`, `node_modules/@astryxdesign/cli/assets/docs/tree/agent-guidance.doc.mjs`
- 원칙·규칙: `node_modules/@astryxdesign/cli/assets/docs/principles.doc.mjs` (짧은 판 `principles.doc.dense.mjs`)
- 결과 점검: `node_modules/@astryxdesign/cli/assets/docs/is-my-code-good.doc.mjs`
- 시작하기·스타일: `node_modules/@astryxdesign/cli/assets/docs/{getting-started,styling-overview,spacing,color,shape,elevation,motion,theme}.doc.mjs`
- 토큰·레이아웃: `node_modules/@astryxdesign/cli/assets/docs/tree/{tokens,tokens-usage,layout,layout-spacing,responsive,build-the-template}.doc.mjs`, 종류별 토큰 `tree/tokens-{spacing,color,radius,shadow,typography,type-scale,duration,ease,…}.doc.mjs`, 실제 값은 `node_modules/@astryxdesign/core/src/theme/tokens.ts`·`tokens.stylex.ts`, 테마는 `node_modules/@astryxdesign/theme-neutral/`(설치한 neutral 테마만)
- 디자인 명세(사람이 정한 시각·상호작용 의도): `docs/design/` — `README.md`(목록), `spatial-hierarchy`·`control-rhythm`·`shape-relationships`·`elevation-hierarchy`·`typography-hierarchy`·`mobile-typography`·`iconography`·`color-emphasis`·`motion`·`reduced-motion`·`bidirectionality`(RTL)·`user-states`·`system-states`·`agentic-states`·`ordered-collection-reordering`·`template-composition`
- 컴포넌트별 props·변형·예제·접근성: `node_modules/@astryxdesign/core/src/**/<Name>.doc.mjs` (예: Grep 으로 `name: 'Button'` 검색)
- 페이지·블록 템플릿 예제: `node_modules/@astryxdesign/cli/assets/templates/pages/<이름>/template.doc.mjs`(ai-chat·checkout-wizard·canvas-editor 등), `node_modules/@astryxdesign/cli/assets/templates/blocks/components/<부품>/*.tsx`
- CLI 설명: `node_modules/@astryxdesign/cli/README.md`, `node_modules/@astryxdesign/cli/assets/docs/tree/{cli,commands,quick-start}.doc.mjs`

## 6. 주의

- `AGENTS.md`(원본 루트)는 Astryx 저장소 기여·스펙·PR 검토 규칙이다. 허브·YulGangS 작업에는 따르지 않는다. 원본 `CLAUDE.md` 는 이 폴더를 읽는 AI 가 그 규칙을 따르지 않도록 안내문으로 바꿔 두었다
- 보존본은 문서·템플릿·토큰만 담고 컴포넌트 소스·CLI 실행 코드·문서 사이트는 없다. 이것만으로 CLI 나 컴포넌트를 실행할 수 없다
- 원본 전체(약 351MiB: 소스·문서 사이트·Storybook·예제 앱)는 보존하지 않았다

## 7. 허브 전면 이식: 설치와 순서 (2026-11-11 결정)

### 진행 상황

- [x] 설치 (2026-11-11): `package.json` devDependencies 에 react·react-dom `^19.3.1`, `@astryxdesign/core`·`theme-neutral`·`cli` `^0.7.13`(npm 최신이 보존본 0.7.14 보다 한 단계 낮음), `@stylexjs/stylex ^0.19.0`
- [x] 1단계 기초 (2026-11-11): 아래 이식 순서 1~3 — `npm run astryx` 스크립트, `main.jsx` 의 CSS 순서·`<Theme mode="dark">`, `web/src/astryx-setup.css`(층 순서·한글 글꼴)·`legacy.css`(기존 CSS 를 legacy 층으로), 허브 테마 속성 `data-theme` → `data-hub-theme`·저장 키 `uiTheme` → `hubTheme`, 기본 테마 `Astryx`(허브 토큰을 Astryx 의미 토큰에 연결, 미드나이트·클래식은 선택으로 남김). 화면 부품은 그대로라 색·글꼴·모서리·그림자만 Astryx 로 바뀐다
- [x] 1단계 앱 틀 ① 아이콘 레일·전역 안내 (2026-11-11): 레일 단추 → `IconButton`(`ui2.jsx` `RailButton`, Unity 상태 단추 포함), 검토 수 → `Badge`, 허브·Unity 상태 점 → `StatusDot`, 연결 끊김·알림 제안·불러오기 실패 → `Banner`. 빌드 확인(층 순서·legacy 층·글꼴 @import 위치 포함), 화면 확인 전
- 빌드 확인 방법: 허브 대화의 Codex 샌드박스에서는 `npm run build` 가 설정 파일 묶기 중 상위 폴더 읽기 거부로 실패한다. 설정을 Node 로 직접 읽어 `data/build-check` 로 빌드하면 된다: `node --input-type=module -e "const {build}=await import('vite'); const cfg=(await import('./vite.config.js')).default; await build({...cfg, configFile:false, build:{outDir:process.cwd()+'/data/build-check', emptyOutDir:true}});"` (실행 중인 서버가 `web/dist` 를 그대로 내보내므로 거기에 쓰지 않음)
- [x] 1단계 앱 틀 ② 작업 목록 조작부 (2026-11-11, `Sidebar.jsx`): 보기 전환 `SegmentedControl`, 프로젝트·AI·분야 `Selector`, 검색 `TextInput`, 요약·빠른 필터·여러 개 선택 `ToggleButton`, 도구 단추 `Button`/`IconButton`, 진행단계 `InfoTip`, 조건 칩 `Token`, 빈 상태 `EmptyState`. 화면 확인 전
- [x] 1단계 앱 틀 ③ 작업 목록 행·구역·분야 트리 줄·일괄 처리 막대·우클릭 메뉴 (2026-11-11, `Sidebar.jsx`): 우클릭 메뉴 → `ContextMenu`(행마다, `items` 데이터 방식, Shift+F10·메뉴 키·길게 누르기, 예전 `menuId` 상태·바깥 클릭 effect·`.row-menu` CSS 삭제), 호버 단추 → `IconButton`(호버 단추·메뉴 모두 `rowActions` 한 목록), 구역·분류 머리글 접기 → `Button` ghost(`GroupToggle`, 개수는 단추 밖 글자), `모두 완료 처리`·`분야 선택`(머리글 오른쪽 `group-actions` 로 옮김, float 제거)·`더 보기`·일괄 처리 막대 → `Button`, 실패·중단·승인 요청·허브·`테스트?` → `Badge`, 안 읽음 점 → `StatusDot`. 아이콘은 `icons.jsx` 에 pin·check·undo·pause·play·archive·copy·refresh·chevronDown·warning 추가. 행 본체는 raw `<button class="session-item">` 유지(↑↓·Home·End·P 키 이동이 `.session-item`·`data-session-id` 에 의존, 한 줄 고정 배치). 화면 확인 전
- 부품 고르며 뺀 것: `Collapsible`(트리거가 큰 글자 17px semibold·내용에 본문 글꼴 강제라 조밀한 사이드바에 안 맞고, legacy 층으로는 덮을 수 없음), `TreeList`(살펴보지 않음, 행 키보드 이동을 바꾸게 되어 이번 범위 밖). `xstyle`·`triggerXstyle` 은 `vite.config.js` 에 StyleX 컴파일러가 없어(플러그인 react 만) 쓰지 않음 → Astryx 부품 겉 배치는 감싸는 요소·`className` 으로
- CSS 주의 (2026-11-11): Astryx 는 버튼·입력칸의 여백·배경 초기화를 reset 층에 맡기는데 legacy 층이 그 위라, `styles.css` 의 전역 `button, input, select, textarea` 규칙을 `:not(:where([class^="x"], [class*=" x"]))` 로 Astryx(StyleX 원자 클래스 `x…`) 요소에서 뺐다. 새 legacy CSS 에 맨 요소 선택자나 `.상자 button` 같은 자손 선택자를 쓰면 Astryx 부품 안쪽까지 닿으니 `>` 나 클래스로 쓴다
- [x] 작업 완료 알림 토스트는 4단계에서 Astryx 토스트로 바꿈(아래)
- [x] 2단계 공용 부품 ① 확인 창·측면 시트 (2026-11-11): 여러 화면이 쓰는 허브 공용 부품을 호출부 API 그대로 두고 속만 바꿈. `ConfirmDialog.jsx` `useConfirm` → `Dialog` + `Layout`(`DialogHeader`·`LayoutContent`·`LayoutFooter` 의 `HStack` 단추, 대상·영향 본문은 허브 마크업 유지, `role="alertdialog"`·`aria-describedby`, 처음 포커스는 `data-autofocus`), `SideSheet.jsx` → `Drawer`(`purpose="form"`, 폭 520) + `DrawerHeader`(✕) + `Layout`(감싸는 `form` 은 `display: contents`). 호출부 두 곳(`ProjectSettings.jsx`·`CategoriesEditor.jsx`)은 `id`·`initialFocusRef` 를 빼고 바닥 단추만 `Button` 으로. 화면 확인 전
- 함정 (2026-11-11): 닫힌(`isOpen=false`) Astryx `Dialog`·`Drawer` 도 `<dialog aria-modal="true">` 를 DOM 에 남긴다. 허브는 `document.querySelector('[aria-modal="true"]')` 로 '대화상자 열림' 을 판단해 단축키를 멈추므로(8곳), Astryx 대화상자는 열려 있을 때만 마운트한다(닫히며 없어져도 Dialog·Drawer 가 연 요소로 포커스를 돌려줌, 닫힘 애니메이션은 없음). 늘 마운트해야 하는 대화상자가 생기면 그 검사를 `dialog[open]` 기준으로 바꿀 것
- [x] 2단계 공용 부품 ② 복사 단추·작업 메뉴 (2026-11-11): `markdown.jsx` `CopyButton`(9곳, Astryx 에 복사 전용 부품이 없어 `Button` ghost sm + 아이콘 copy→check, `복사됨` 1.5초)과 코드 블록 `펼치기/접기` → `Button`, 코드 블록 머리줄 여백을 28px 단추에 맞춤, `UpdateNotice` 의 명령 복사도 `CopyButton`. `SessionView.jsx` 의 직접 만든 `MoreMenu`(열기·↑↓·Esc·바깥 클릭 처리 60줄) 삭제 → Astryx `MoreMenu`(`items` 에 `isDisabled`·`variant: 'destructive'`·`{type:'divider'}`, `alignment="end"`). `.copy-button`·`.more-menu*` CSS 삭제. 화면 확인 전
- 작업 방식 (2026-11-11 사용자 요청 "한 번에 여러 번"): 파일이 겹치지 않는 묶음으로 나눠 에이전트 여러 개가 동시에 옮기고, 허브 대화가 문서 갱신·Codex 빌드 확인을 한꺼번에 한다. 에이전트 지침에는 이 장의 함정(셸 금지·xstyle 금지·aria-modal·legacy CSS 선택자·`containerClassName`)을 그대로 넣는다. CSS 파일은 함께 고치므로 Edit 직전에 다시 읽게 한다
- [x] 3단계 전역 흐름 + 화면별 홈·통계·diff (2026-11-11, 에이전트 4개 동시): ① `CommandPalette`·`ShortcutHelp`·`UpdateNotice`·`DiffViewer` → `Dialog`(팔레트 목록·diff 표·미니맵·줄 댓글은 허브 마크업 유지, `DiffLayoutToggle` → `SegmentedControl`), `.dialog-backdrop`·`.dialog`·`.palette-backdrop`·`.dialog-wide`·`.diff-viewer*` CSS 삭제, `useModalFocus.js` 는 쓰는 곳 없음(파일 유지) ② `NewSessionForm`·`ClarifyPanel`·`ModelSelect`·`attachments` → `TextArea`·`Selector`·`CheckboxInput`·`Button`/`ToggleButton`·`DropdownMenu`(내 프롬프트)·`Banner`·`Token`·`RadioList`·`Spinner` (Astryx 칸은 이름표가 늘 위라 한 줄 배치는 숨긴 이름표 + `NamedField`) ③ 설정·통계(`StatsPage`·`AutomationSettings`·`OrphanCleanup`·`DiagnosticsSection`·`WorkSignalsSection`·`CodeMapView`·`CategoriesEditor` 본문) → `Switch`·`Selector`·`TextInput`/`TextArea`·`TimeInput`·`CheckboxInput`·`Table`·`Banner`·`EmptyState` ④ `HomePage` → `List`/`ListItem`(검토 데스크)·`Button`/`IconButton`/`ToggleButton`·`Kbd`·`Banner`·`EmptyState`·`Spinner`·`StatusDot`(장부 행은 7열 격자라 raw 유지). 아이콘 추가: arrowUp·arrowDown·trash·close·paperclip·file. 함께 고침: Sidebar 의 `Selector`·`TextInput` `className` → `containerClassName`(그동안 무시됐음), 레일 단추 Alt 힌트(`RailButton` 이 tooltip 에서 `data-shortcut` 을 뽑음). 화면 확인 전
- 함정 (2026-11-11): Astryx 입력 부품(`TextInput`·`Selector`·`TextArea` 등)은 `className` 을 받지 않고(개발 경고만) `containerClassName`·`controlClassName` 을 쓴다. Astryx 단추는 `title` 대신 `tooltip` 이라 `title*="Alt+"` 로 찾는 Alt 키 힌트에 걸리지 않으니 `data-shortcut` 을 단다. `TextArea` 의 `maxLength` 는 글자 수만 보여 주고 막지 않는다(설정 분야 시트는 onChange 에서 자름). 인라인 `style` 은 Astryx 의 margin·height 를 legacy 층으로 덮을 수 없을 때만(팔레트 위치·diff 창 높이)
- 동작이 달라진 점 (에이전트 보고, 화면 확인 필요): 대화상자 바깥 누름은 누르고 떼는 것까지 바깥이어야 닫힘, 설정 표가 화면 폭을 채우고 글자 열 왼쪽 정렬, 설정 행 삭제가 휴지통 아이콘, 고아 작업 공간의 위험 표시가 줄 빨강 → 경고 아이콘, 예약 작업 시각이 24시간 `TimeInput`, 오류 글이 `Banner`, 홈 검토 데스크 선택 표시 `aria-current`, 첨부 칩 ✕ 이름이 Astryx 영어 "Remove …"
- [x] 4단계 화면별 나머지 (2026-11-11, 에이전트 3개 동시, 빌드 확인 전·화면 확인 전): ① 작업 화면 `SessionView`·`TaskChecklist`·`TaskWorkflow`·`RunInterventions`·`TaskAutomationCards`·`AlertTray` → 머리줄 `Selector`·`ToggleButton`·`Badge`·`Link`, 안내 상자(대기·완료 처리·실패·병합·맥락 큼·권한 요청·계획 승인·자동 재시도·헛돌기·비용 상한) 모두 `Banner`(공통 `session-banner`), 비용 상한 `NumberInput`, 체크리스트 편집 `Selector`·`TextInput`·`IconButton`, 로그 검색 `TextInput`·`CheckboxInput`. raw 유지: 메시지 입력 textarea(허브 입력 도크가 직계 textarea 배치에 기댐)·목차 칩(`.report-toc-chip.active`)·로그 본문·미니맵·체크리스트 트리 줄 ② 작업 패널 `WorkPanel`·`PanelParts`·`NotesBox`·`SplitPanel`·`BlameView` → `CheckboxInput`(조각 일부 선택 `indeterminate`, 못 고르는 파일 `disabledMessage`)·`TextInput`·`Selector`·`TextArea`·`Button`·`ToggleButton`(blame)·`Badge`·`Banner`·`Spinner`, `PanelParts` 의 `EmptyState`·`ErrorState`·`Skeleton` 은 이름·props 유지하고 속만 Astryx, `TokenFlow`·`TaskReceipt` 는 색만 토큰(`--color-data-categorical-*`). raw 유지: 세로 탭(`TabList` 는 가로 전용, `wp-tab-{id}` 포커스)·변경 파일 행(`data-path` ↑↓)·diff 줄 단추·blame 표 ③ 허브 대화 `HubPanes`·`HubTurns` → `Button`·`CheckboxInput`·`Selector`(대화 선택, Alt+C 는 focus 후 `click()`)·보기 메뉴 `Popover`(`isModal=false`) 안 `SegmentedControl`·지시 목차 `DropdownMenu`·`Badge`·`StatusDot`·`Banner`·`EmptyState`, `Usage` 홈 카드 `ProgressBar`(제목 줄 미니 막대는 최소 폭 48px 라 raw), `UnityStatus` 홈 카드·미리보기 → `StatusDot`·`Button`·`IconButton`·`Banner` ④ 완료 알림 → Astryx `ToastViewport`(오른쪽 아래, 최대 4개)+`useToast`(`App.jsx` `DoneToasts`), 제목은 href 없는 `Link` 라 눌러서 작업 열기 유지. 아이콘 추가: minus·info·pencil
- 함정 (2026-11-11 4단계): legacy 층은 Astryx 부품 층보다 아래라 Astryx 단추에 직접 건 `display`·`position` 은 듣지 않는다 → 감싸는 요소에 건다. 닫힌 상태를 읽던 `:has(> .history-toggle[aria-expanded])` 는 감싸는 div 의 `data-expanded` 로 바꿨다. `Popover` 는 기본(`isModal=true`)이면 열린 동안 `aria-modal` 이 붙어 허브 단축키가 멈추니 `isModal={false}`. 토스트 표면은 반전색이라 허브 토큰(:root 고정)이 아니라 Astryx 토큰만 쓴다. Astryx 부품마다 `astryx-<부품>-<부분>` 고정 클래스가 붙어 legacy CSS 에서 겨눌 수 있다. `BaseProps` 는 `title` 을 타입에서 빼지만 실행 시 DOM 까지 전달되고, `Banner` 의 `title` 은 본문 제목이다
- 동작이 달라진 점 (4단계, 화면 확인 필요): 띠 모양 안내가 카드형 `Banner`, 결과 요약 판정색은 배지로만, '지금 반영' Alt 힌트 `⇧Enter`, 체크리스트 삭제·이동 아이콘 단추, blame 단추가 눌림 토글, 범위 밖 파일 목록이 경고 상자 안 접이식, 허브 보기 메뉴 선택 칸이 단추 묶음·바깥 누름/Esc 로 닫힘, 토스트는 반전색 카드·호버/포커스 시 멈춤·F6 이동·5개째부터 대기열·같은 작업은 제자리 덮어씀
- 확인할 것 (4단계): Alt+C 로 대화 선택 목록이 열리는지, 토스트가 확인 창 위로 뜨는지, `Popover` 안 `SegmentedControl` 폭, `Banner`·`Badge` 의 `className` 이 바깥 요소에 붙는지(`.session-view > .error` 순서가 기댐), `TextInput onBlur` 로 제목 저장, `NumberInput` 비웠을 때, `disabledMessage` 체크박스의 ↑↓ 이동
- 쓰는 곳 없는 것(지우지 않음, `ModelAuction.jsx`·`useModalFocus.js` 는 2026-11-14 삭제): CSS `.work-panel-tab*`·`.wp-tab-short/-long`·`.review-badge-protected/-afterCheck`(`.work-panel-empty` 는 마무리 ② 에서 삭제)
- [x] 마무리 ② 안 쓰는 legacy CSS 삭제 (2026-11-11, 빌드 확인 전·화면 확인 전): Codex 가 CSS 클래스를 web/src 의 JS·JSX·server JS 와 대조한 스캔(동적 조합 `접두사-${…}` 는 보류)에서 '안 쓰임 확실' 로 나온 61개(+ 함께 죽은 `.hub-tabs button`)의 규칙을 `styles.css`·`ui2-forms.css` 에서 지웠다. 예: 예전 사이드바 2줄 행·과거 기록 압축 행·체크리스트 진척 막대·허브 탭 막대·통계 카드·분야 필터/태그·`danger-*`·`sr-only`·`diff-add/remove/hunk`·`ledger-dot`. 선택자 목록·`:is()` 안의 것은 그 이름만 뺐고, `:not(.sidebar-collapsed)` 처럼 부정에 쓰인 것은 규칙이 늘 적용되므로 그대로 뒀다. 동적 의심 79개(`tone-*`·`report-part-*`·`event-*`·`hub-section-*` 등)는 지우지 않음
- 코드로 확인한 '확인할 것' (2026-11-11): `Banner`·`Badge` 의 `className` 은 바깥 요소에 합쳐짐(소스 `dist/Banner/Banner.js`·`dist/Badge/Badge.js`), `NumberInput` 은 `hasClear` 없으면 올바른 숫자만 onChange 로 넘기고 blur·Enter 에 반영(비우면 마지막 값 유지), `TextInput onBlur` 는 실제 input 에 붙음. 나머지(Alt+C 목록 열림, 토스트·확인 창 겹침, Popover 안 SegmentedControl 폭, `disabledMessage` 체크박스 ↑↓)는 화면에서만 확인 가능
- 남은 일 (2026-11-11 마무리 ② 후): 사용자 화면 점검 — `npm start` 로 빌드·재시작(허브 대화가 끊김) 후 위 '확인할 것' 의 화면 항목과 '동작이 달라진 점', 테마 3개·밀도 3단계·좁은 폭을 보고 고칠 것을 알려 주면 그때 고친다. 코드로 할 이식 작업은 끝
- 다음 후보 (2026-11-11 사용자가 "크게 달라진 게 안 느껴진다" → 시안 요청): 부품 속만 바꾼 지금 상태에서 체감 변화를 내려면 ① 틀·간격을 Astryx 템플릿·간격 토큰 기준으로 다시 짜기 ② 작업 목록 행을 두 줄 `List`/`ListItem` 으로(↑↓·Home·End 이동 다시 맞춤) ③ 강조색을 무채색 대신 파랑으로. 정적 시안 `docs/design/astryx-redesign-mockup.html`(+ 같은 이름 `.png` 가 있으면 그것). 사용자 결정 전
- [x] 마무리 ① 하드코딩 색 정리 (2026-11-11, 4단계와 함께 Codex 빌드 확인 성공 — 경고는 번들 500kB 초과뿐, 화면 확인 전): `styles.css`·`ui2-diff.css`·`ui2-session.css` 의 전용 색 약 75곳을 토큰으로. 규칙은 허브 토큰 우선(미드나이트·클래식 테마도 따라감) → 없으면 Astryx 토큰(diff 바탕 `--color-syntax-added/removed`, 단어 강조 `--color-success-muted`/`--color-on-success-muted`, 글자 `--color-text-success/error/info/purple/yellow`, 보고서 구역·AI 점·코드 지도 `--color-icon-<색>`) → 옅은 바탕은 `color-mix(in srgb, var(--color-info|warning) N%, transparent)`, 불투명해야 하는 요약 카드 바탕(아래 더 보기 그라데이션이 덮음)은 `color-mix(…, var(--surface-card))`. JS: 확장자 표식 색(`panel-utils.js`)은 `var(--color-icon-<색>)` 문자열, 통계 원그래프(`StatsPage.jsx`)는 `--color-data-categorical-*` 이고 SVG `fill` 속성은 `var()` 를 못 읽어 `style={{ fill }}` 로. 남긴 숫자 색: 테마 정의, favicon SVG 데이터 URL(CSS 변수 불가), 마스크 `#000`, 쓰는 곳 없는 `.review-badge-afterCheck`·`.model-auction-table`. 동작 변화: 미드나이트·클래식에서도 diff·안내 바탕 등이 Astryx 색조를 따른다
- `npx astryx init` 은 아직 돌리지 않았다 (아래 설치 6)

### 설치 (사용자가 허브 폴더의 cmd 창에서 실행)

1. Node 확인: `node -v` 가 **22.13 이상**이어야 CLI 가 돈다. 낮으면 Node LTS 를 새로 설치(`winget install OpenJS.NodeJS.LTS` 또는 nodejs.org)하고 창을 새로 연다
2. React 19: `npm install -D react@19 react-dom@19` (허브는 react 를 devDependencies 에 둠, 서버는 React 를 안 씀)
3. Astryx: `npm install -D @astryxdesign/core @astryxdesign/theme-neutral @astryxdesign/cli @stylexjs/stylex@^0.19.0`
   - core·테마·CLI 는 같은 릴리스여야 한다 (테마가 core 정확한 버전을 peer 로 요구). 보존본과 맞추려면 셋 다 `@0.7.14`
4. (선택) 전역 CLI: `npm install -g @astryxdesign/cli` — 어느 폴더에서나 `astryx` 명령을 쓴다 (프로젝트 안에서는 프로젝트 버전이 우선)
5. 확인: `npm ls react react-dom @astryxdesign/core`, `npx astryx --version`, `npx astryx component Button --dense`
6. 하지 말 것: `npx astryx init` 은 아직 돌리지 않는다. 허브에 `CLAUDE.md` 가 있어 그 안에 컴포넌트 목록·규칙 블록(`<!-- ASTRYX:START -->`)을 써 넣는데, 허브 대화·작업마다 통째로 읽혀 맥락이 커진다. 필요하면 블록 크기를 본 뒤 정한다
7. (선택) 원격 MCP: `claude mcp add --transport http astryx https://astryx.atmeta.com/mcp` (모든 프로젝트에 쓰려면 `-s user`). CLI 로 충분하면 생략. 미검증

### 이식 순서 (AI 작업, `migration-setup.doc.mjs` 권장 순서를 허브에 맞춤)

1. `package.json` 에 `"astryx": "node node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs"` 스크립트 추가
2. 진입점(`web/src/main.jsx`): 층 순서 선언 CSS 를 가장 먼저 import → `@astryxdesign/core/reset.css`·`astryx.css`·테마 CSS → `<Theme theme={neutralTheme} mode=…>` 로 `<App/>` 감싸기. 허브의 미드나이트/클래식 테마 설정을 `mode`(dark/light)에 연결하고 따로 도는 다크 모드 장치를 두지 않는다
3. 기존 허브 CSS(`styles.css`·`ui2-*.css`)는 층 없이 두면 Astryx 를 덮어쓰므로 명시한 층(예: `@layer reset, legacy, astryx-base, astryx-theme;`)에 넣는다. 그다음 기초 확인 화면으로 부품 여백이 유지되는지 본다
4. 고정 틀부터: 앱 껍데기·사이드바·머리줄 → 공용 부품(Button·IconButton·TextInput·Switch·CheckboxInput·Selector·TabList·Dialog·AlertDialog·Banner·Toast·Badge·Card·Table·ListItem) → 전역 흐름(명령 팔레트·설정·테마 전환·새 작업 폼·확인 창) → 화면별(홈·세션·작업 패널·허브 대화·통계·diff)
5. 화면 하나를 옮길 때마다 라이트/다크, 화면 밀도, 키보드, 좁은 폭, 빈·로딩·오류 상태를 4장 점검표로 확인한다. 미리보기는 `npm run dev:web`(Vite 개발 서버, 허브 서버 재시작 없음)으로 하고, 단계가 끝날 때만 `빌드 + 서버 재시작` 한다 (재시작하면 실행 중인 허브 대화가 끊김)
