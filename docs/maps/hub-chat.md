---
description: Hub management work (AgentHubPG project tasks) after 2026-11-13 - hub tasks, hub categories, chat-style task view (turn cards), build+restart, read-only legacy hub conversations
keywords: 허브 관리 작업, 허브 관리, AgentHubPG 프로젝트, 지난 허브 대화, 턴 카드, 대화형, 빌드 재시작, 재시작해야 적용, 허브 분야
verified: 2026-11-13
paths: server/index.js, server/yulgang.js, shared/hub-conversations.js, web/src/HubTurns.jsx, web/src/ChatView.jsx, web/src/ServerRestart.jsx, web/src/markdown.jsx
---
## 2026-11-14: tool registry / domain expert (not yet stamped)
- Hub tasks now get `toolsText` (active tools of the hub category + candidate guide) and, for Claude, only the `domain-expert` subagent via `yulgang.expertRunOptions` (`hubExpert` in `createTaskSession`; no purpose agents). Approving a tool candidate creates a hub task (category = the hub resident labelled `툴 제작` (random id, found by label), else `auto`; purpose feature) carrying `session.toolBuild`; see yulgang-unity map.
## Summary (2026-11-13 rewrite)
The two-pane hub management conversation (HubPanes.jsx, `/api/hub*`, Claude<->Codex ```peer relay, hub auto-review) was removed. Hub work is now a normal task whose project is the hub folder (`HUB_DIR`, the AgentHubPG root). Old `kind:'hub'` sessions are read-only history.

## Entry points
- Task creation: `POST /api/sessions` -> `createTaskSession` (server/index.js). `isHubTask = !parent && (mode==='hub' || isHubPath(requestCwd))`; `isHubPath` compares `path.resolve` lowercased with `HUB_DIR`. Hub tasks: `project = HUB_DIR`, `session.hubTask = true`, run options `{...hubRunOptions({provider, runOptions:{}}), model?, appendSystemPrompt: hubInstructions() + maps + ...}`; first hub task auto-registers HUB_DIR in `projectPaths`.
- `GET /api/settings` and `PUT /api/settings` responses include `hubDir: HUB_DIR` (not persisted; PUT builds settings from explicit fields).
- `POST /api/sessions/:id/messages` rejects `kind==='hub'` with 409 (read-only legacy).
- Build+restart: `POST /api/system/restart`, `GET /api/system/stale` (unchanged server side); UI moved to App rail + `ServerRestart.jsx`.

## Files
- server/index.js
  - `hubInstructions()` (no params now): README/doc-index handoff rules, restart note, token-saving rules, answer format (`바꾼 점`/`확인한 내용`/`남은 문제`). No peer section.
  - `hubRunOptions(session)`: `{...session.runOptions, noMcp:true, ...hubCodeToolOptions(HUB_DIR) (claude only), addDirs:[UPLOADS_DIR, other projectPaths]}`. Model is set by `createTaskSession` (chosen main model only). Reread guard / syntax check / access come from `workerTurnOptions` like any task (Codex main gets only sandbox access).
  - Settings: `hubModels` (default `DEFAULT_ROLE_MODELS` = opus:high / gpt-6-luna:high, 2026-11-24) = last hub task's role models `{main, review}` (`{provider, model}` each, legacy `{claude}` normalized; written in `createTaskSession` when it differs and `options.models` was given; hub tasks created without models (diagnostics/improve-loop) use `hubModels`); `hubAutoReview`/`hubReviewModels`/`hubReviewMinChars` removed.
  - Category choice: `yulgang.categoriesFor(residentCategories(), hub)` in `createTaskSession` (AI classify) and `workGuide` (keyword fallback, `fallback` = `hub-other` or `other`). Since 2026-11-16 the list comes from resident profiles docs/residents/<id>.md (server/residents.js), not `settings.categories` (seed only); see yulgang-unity map.
  - Hub tasks: `yulgang.expertRunOptions` text starts with `residentCoreText(guide.categoryInfo)` (`## 담당 상주`, resident core ≤1000 chars, frozen at task start) before the `domain-expert` rules; the expert prompt also carries the resident memory.
  - `TASK_REVIEW_MAX = 3` in `verifyWithCodex`: audit, then up to 2 confirm rounds; loop breaks only on pass/fail/`round >= TASK_REVIEW_MAX`; `confirmGuide(label, last)` wording depends on last round.
  - `continueAfterReattach`: `kind==='hub'` just returns. `sessionsInterruptedByRestart` = running non-detached sessions.
- server/yulgang.js: `HUB_CATEGORIES` (`hub-web`, `hub-server`, `hub-docs`, `hub-scripts`, `hub-other`, `hub-legacy` "지난 허브 대화", group `허브`) always appended by `sanitizeCategories`; `categoriesFor(categories, hub)` -> `{list, fallback}` (hub: `hub-*` minus `hub-legacy`; else non-`hub-*`); `resolveCategory(requested, prompt, categories, fallback)`.
- shared/hub-conversations.js: `groupHubConversations(sessions, {includeCurrent})` groups Claude/Codex pairs by `hubConversationId` (legacy 1 s pairing). App passes `includeCurrent:true`.
- web/src/App.jsx: `legacyHub` (useMemo) -> one sidebar entry per group (claude session else codex) with `category:'hub-legacy', closed:true`, plus `peerById`; `peerSession` for a selected hub session comes from it. Rail `refresh` button + palette `restart` -> `serverRestart.start`; `serverRestart.status` and `<StaleServerBanner>` render at top of `<main>`.
- web/src/ServerRestart.jsx: `useServerRestart()` -> `{state, start, status}`; `useStaleServerCode(runningKey)`; `StaleServerBanner`.
- web/src/ChatView.jsx: `useChatView()` (`hub:view` localStorage -> CSS vars, `결과만 보기` + `보기` popover), `isLongConversation` (context >= 80k, legacy Codex input >= 400k, or turnCount >= 12).
- web/src/SessionView.jsx: every session renders `.session-chat` and passes `hub={...}` to `EventLog` (turn cards always, except filter-search). `HubViewContext.Provider` wraps the view. `readOnlyLog = kind==='hub'` hides the message form. Hub tasks also get the input-dock model picks (`NextModelPicks`, PATCH `models`; empty Claude removes `runOptions.model`, 2026-11-13). Long-conversation alert + header badge with `이어서 새 작업`. No summary card on the task screen since 2026-11-14 (home review desk only, see web-shell map); the separate last-turn `남은 문제` list and its `새 작업으로` button (`turn.issues`/`issueItemsOf`, `onNewTask`, `.hub-open-issues`) were removed the same day (the final answer already contains them). `[`/`]` turn jump whenever `hub` is set.
- web/src/markdown.jsx (2026-12-07): paths in turn/summary text (inline-code `PathChip`, local markdown links) - `.md`/`.html`/`.htm` open Explorer with the file selected and bring that window to the front with focus, restoring it if minimized (POST `/api/reveal` -> `scripts/reveal-file.ps1`, ~1-2 s; the server is a background process, so plain explorer stays behind), other edited files open the diff, the rest copy the absolute path. Details in web-shell map.
- web/src/HubTurns.jsx: `isAnswerItem` excludes `event.source` (reviewer verify, Claude or Codex) so the final answer is the worker's; `isPassedReview` also matches `source` text/result passing `reviewPassed`; steps recognise `(Codex|Claude) 감사/반영 확인 통과`, `...에서 지적이 남았습니다`, and own-sent review requests (`relayFrom === provider` -> `→ Codex 검토 요청`); `RelayAnswer` "원문 보기" -> `scrollLogTo(log, at, {before:true})`.
- web/src/ui2-hub.css: all chat rules scoped `.session-chat` (was `.hub-pane`); pane/split/flow-strip rules deleted.
- (2026-12-01, not yet stamped) Hub residents (`hub-*`) take part in the memory review like any non-shared resident: memory limit 10000, 🛠 settings `기억 점검` row + auto review every 3 approved memory proposals (server/memory-review.js, data/memory-reviews.json; details in server-core / web-shell maps). `hub-other` (shared) is excluded.
- (2026-11-16, not yet stamped) The form picker is now labelled 팀/담당 and the add button `+ 담당 추가` (same `addCategory`, label passed through util `residentLabel`).
- web/src/NewSessionForm.jsx: `mode` derives from `isHubProject(projectPath)` when `settings.hubDir` is known; `setMode('hub')` -> `choosePath(hubDir)`, `'single'` -> first non-hub project; switching into the hub folder loads `settings.hubModels`. Category picker filters `hub-*` by mode; `addCategory` saves into the full list (hub ids prefixed `hub-`).
- web/src/Sidebar.jsx: project `TabList` at the top (no "all projects"); effect keeps `workspace` valid and follows the selected session's project only when that project changes.

## Flow
1. User picks the AgentHubPG tab or mode `허브 관리` -> form posts `mode:'hub'`/`cwd:HUB_DIR` -> hub task (main model's AI, hub instructions, codegraph/add-dirs for Claude) -> `runTaskTurn` -> auto checks -> `verifyWithCodex` (review model's AI, <= 3 rounds) like any task.
2. Task view shows turn cards; since 2026-11-14 reviewer verification events (`source` `Claude 검증`/`Codex 검증`), review requests and relay feedback (`relayKind:'review'`) are hidden (`isReviewItem`, also in search `일치만` list; `kind:'error'`/`isError` events stay) and the final answer header + SummaryCard header show a small `reviewNoteOf` badge (web-shell map).
3. Server edits -> stale banner via `/api/system/stale` -> rail `빌드 + 서버 재시작` / Alt+B.

## Pitfalls
- API errors (2026-11-13): hub task routes in server/index.js are registered through `catchAsyncRoutes(app)` (server/async-routes.js), so an async throw answers 500 `{error:"서버 오류: …"}` and is logged as `[API 오류]` by `apiErrorHandler` instead of killing the server mid hub task; details in server-core map Pitfalls.
- Static cache (2026-11-14): `/assets` (hashed build files) is served `immutable, maxAge 365d`, index.html revalidates, so a rebuild + restart shows the new UI on reload without cache busting (server-core map Pitfalls).
- Restarting the server stops running tasks (including the hub task that asked for it) unless detached runs are on.
- Host/Origin guard (2026-11-16): every request, hub screens included, must come via Host `127.0.0.1`/`localhost` on PORT or 5173 (vite dev); a foreign Origin gets 403 and its WebSocket is refused, so opening the hub by LAN IP / PC name shows nothing (server-core Pitfalls).
- `hubDir` exists only after server restart; before that the form falls back to the stored mode (`newTask:mode`).
- Saved custom shortcuts for removed actions (`hub`, `unseen-hub`, `hub-conversation-picker`, `hub-restart`) are ignored; `sidebar` lost its default Alt+B.
- Legacy hub sessions are `closed` only in the client copy; server data is unchanged. Relay state code is gone, so `session.relay` is never set.
- `.session-chat` CSS lives in the legacy layer (legacy.css imports ui2-hub.css); do not add bare element selectors.
