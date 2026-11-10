---
description: Hub management conversation (AgentHubSetting) - paired Claude/Codex hub sessions, system prompt, ```peer relay, auto work-review, conversation grouping and the two-pane UI
keywords: 허브 대화, 허브 관리, 관리 대화, peer, 주고받기, 자동 검토, 작업 검토, 대화 묶음, 새 대화, 좌우 구역
verified: 2026-10-22
paths: server/index.js, shared/hub-conversations.js, web/src/HubPanes.jsx
---
## 2026-10-23: shell_change in review requests (not yet stamped)
- Task turns (not hub sessions) may end with a `shell_change` tool event (files changed by shell/Unity editor, detected via git status diff before the turn settles; review-changes map). `changes.editsOfEvent` parses it without code, so `changedFilesInLastTurn` includes those files and `changedTextChars` returns Infinity like Codex file_change (never skipped as small).
## 2026-10-26: review-feedback answer is the final answer (not yet stamped)
- `afterHubTurn` guide for `isReview` answers (and the hub prompt's Claude collaboration rule) now tells Claude to rewrite the full final answer to the user's original request (conclusion/`바꾼 점` = original work + fixes, `확인한 내용` = per-finding fix/rebuttal), not just reply to the feedback. Peer-answer guide likewise says "final answer to the original request".
## 2026-10-27: separate peer-verification item (not yet stamped)
- `hubInstructions` answer format (withPeer only) adds `<peer> 검증` between `확인한 내용` and `남은 문제`: own checks vs. peer's commands/findings kept apart. Review-feedback guide and Claude rule: conclusion/`바꾼 점` merge draft + fixes into one final state (no draft/fix split), per-finding fix/rebuttal goes to `<peer> 검증` (was `확인한 내용`). Peer-answer guide also says to put peer results there.
## 2026-10-28: hub log reading UI (not yet stamped)
- New `web/src/HubTurns.jsx`: `buildTurns` (groupEvents items -> turns split at non-relay `user` events; per turn finalIndex, edited files, flow steps, stage/cost meta, question, `남은 문제` items), `useHubTurns` (expand state, anchor-preserving toggle, TOC jump), `useReadMark` (localStorage `hub:read:<id>`), `HubTurnList`/`HubTurnNav`, `HubMessage` (answer headline+sections via `parseAnswer`, ```peer block -> request card via `splitPeerBlock`, relay answers previewed), `HubPassedRow` (`delivered:false` review), `scrollPaneTo` (moved from HubPanes), `HubViewContext` ({resultsOnly}).
- SessionView: `SessionLog`/`EventLog` take `hub` ({sessionId, provider, cwd, busy, suggest, focusInput, openFile}) only from HubPane (inPane hub); turn mode unless filter-search. `EventRow` -> `EventRowBody` with `hub` prop. `LOG_MESSAGE_SELECTOR` is now descendant-based (`.event.event-*`, skipping tool groups); `[`/`]` jump `.hub-turn` in panes.
- markdown.jsx: `MarkdownContext` ({onPath, foldCode}) -> `PathChip`, folded `CodeBlock`. Null context = old behavior.
- HubPanes: `hub:view` (fontSize/lineHeight/measure -> CSS vars, resultsOnly, merged), `hub:split` + `.hub-splitter`, pane `data-slot`, `onStatus` -> `.hub-progress`, merged mode renders only providers[0] pane with `peerSession`. ui2-hub.css selectors now `:is(.event-log, .hub-turn-body) >`.
- hubInstructions token rules: one-line progress notes between tool calls.
## Entry points
- REST (server/index.js, section "허브 관리 대화" ~L965):
  - `GET /api/hub` (L999) -> `{ claude: summary|null, codex: summary|null }` (current = `kind==='hub' && !retired`, via `findHubSession`).
  - `POST /api/hub/:provider` (L1004) -> first message when no current session exists (409 if one does). Calls `createHubSession`, `titleHubSession`, `runHubTurn(session, withPeerStatus(...))`.
  - `POST /api/hub/:provider/reset` (L972) -> retires BOTH providers' current sessions (only those with a `user` event) and creates empty `status:'completed'` ones (`resetHubSessions`, L983).
  - `POST /api/sessions/:id/messages` (~L930): hub branch rejects with 409 while `relayBySessionId.has(id)`, else `titleHubSession` + `runHubTurn`. Also the path for the first message of an empty "new conversation".
  - `POST /api/sessions/:id/stop` (L941): if session is in a relay, stops requester AND responder, then `endRelay`.
  - Commit/hunks routes refuse `kind==='hub'`.
- `restartServer()` (L1407) ends every relay ("서버 재시작으로...") before stopping sessions; `sessionsInterruptedByRestart` (L1304) counts relaying hub sessions as interrupted.
- Settings (~L174-182, PUT /api/settings ~L281-291): `hubAutoReview` (default true), `hubModels` (default `{claude:'sonnet'}`), `hubReviewModels` (default `{claude:'sonnet:low', codex:'low'}`), `hubReviewMinChars` (default 200, clamped 0-5000). Sanitized by `sanitizeHubModels` (L252).
- UI: App.jsx renders `<HubPanes>` when `hubOpen` (~L549) with `hubSessions = sessionSummaries.filter(kind==='hub')`; WebSocket `session`/`event` messages feed `useLiveSession`.

## Files
- server/index.js
  - Constants (L34-63): `HUB_DIR` (project root = hub cwd), `HUB_RELAY_MAX_HOPS=5`, `HUB_REVIEW_MAX=5`, `PEER_REQUEST_BLOCK = /```peer[^\n]*\n([\s\S]*?)```\s*$/` (must be at very end of answer), `PEER_MESSAGE_MAX_CHARS=6000`, `PEER_MESSAGE_HEAD_CHARS=4000`, `clipPeerMessage` (keeps head 4000 + tail 2000, notes omitted count), `reviewPassed(text)` (first non-empty line, stripped of md decoration/quotes/trailing period, must equal exactly `문제 없음`).
  - `hubInstructions(provider, {withPeer=true})` (L68): Korean appended system prompt: project intro, README handoff rules (don't read whole README, update relevant section), restart note, token-saving rules (incl. fixed user-facing answer format since 2026-10-23: one-line conclusion, then 바꾼 점/확인한 내용/남은 문제 ≤3 lines each, 1–3 recommendations, no tables/long summaries/code, question and peer block last; Claude gets it every run, Codex only in the first message), and (withPeer) collaboration rules: peer block format, one block at end, hop limit, 3000-char guidance, auto-review notice, reviewers must not edit, Claude has no shell (ask Codex), concurrent-edit caution. `withPeer:false` is used for hub tasks from the task list (`mode==='hub'` in POST /api/sessions; checklist-workflow).
  - `adaptersById` (L109) `{claude, codex}`; `peerProviderOf(provider)` (L1047).
  - `findHubSession(provider)` (L967), `createHubSession(provider, {status, conversationId})` (L1019): `sessions.createSession({kind:'hub', cwd:HUB_DIR, title:'허브 관리 대화 · <Label>', runOptions:{appendSystemPrompt}})`, sets `hubConversationId` (shares current peer's id, back-fills peer if missing; with `conversationId` creates a retired session in an old group).
  - `titleHubSession` (L1041): replaces default title with `fallbackTitle(prompt)`, async `applySummarizedTitle` if `autoTitle`.
  - `withPeerStatus` (L1050): appends a note to the user prompt if the peer hub session (incl. retired) is `running`.
  - Relay state (L1062-1085): `relayBySessionId: Map<sessionId, relay>` with relay `{requesterId, responderId, hops, participants[], kind:'request'|'review', reviews}`. `setRelayState` mirrors to `session.relay = {hops, maxHops, waitingFor}` and publishes; `endRelay(relay, note)` clears all participants and appends a `stage` event note to requester.
  - `hubRunOptions` (L1089): refreshes `appendSystemPrompt`, `model` from `hubModels`, `noMcp:true` (Claude `--strict-mcp-config`), `addDirs` = uploads + registered projectPaths (e.g. YulGangS) except HUB_DIR. For Claude it also spreads `hubCodeToolOptions(HUB_DIR)` from server/codegraph.js: adds the codegraph MCP via `--mcp-config` (`mcpConfig`, `mcpTools`) only when `.codegraph/` exists, and pre-allows `mcp__codegraph` and `Bash(node scripts/map-check.js:*)` (`allowedTools`). On Windows the MCP launches as `cmd /c codegraph serve --mcp`.
  - `runHubTurn(session, prompt, displayText, eventExtra, turnOptions)` (L1103) -> `sessions.runTurn(...)` then `afterHubTurn`.
  - `afterHubTurn(session, {status, resultText})` (L1110): core relay/review state machine (see Flow).
  - `reviewInstructions(provider)` (L1227): short one-shot reviewer prompt (no README, feedback only, Claude: write "실행 확인 필요").
  - Since 2026-10-23 `editSnippets` compacts snippets via server/review-diff.js (chain merge, trimmed context, whitespace/line-move/generated files listed by name) and `confirmRequest` (hub confirm too) says "지난 검증 이후" + do-not-reread note.
  - `eventsOfLastTurn`, `changedFilesInLastTurn`, `changedTextChars` (Infinity for Codex file_change without content), `reviewRequest` (user request <=1500, report <=3000, changed files, `editSnippets` <=8000 `REVIEW_SNIPPETS_MAX_CHARS`) (L1237-1293). Uses `changes.successfulToolEvents`/`editsOfEvent` (review-changes).
- server/sessions.js (session-runner): `runTurn(..., {fresh, runOptions})` (~L205) - `fresh` runs context-free one-shot, does not overwrite thread id/context size; result event tagged `freshRun:true` for cost (~L86, ~L146). `loadSessions` deletes stale `session.relay` (~L33); `summarize` sends `relay: null` explicitly (~L98).
- shared/hub-conversations.js: `groupHubConversations(sessions)` -> `[{id, createdAt, sessions:{[provider]: summary}}]` newest first, retired only. Groups by `hubConversationId`; legacy (no id) sessions paired when different providers created within 1000 ms, id `legacy:<sessionId>`.
- web/src/HubPanes.jsx: `HubPanes` (L169) header (`+ 새 대화` -> `api.resetHubSession`, `구현 후 자동 상호 검토` checkbox -> `saveSettings({hubAutoReview})`, `useServerRestart` build+restart button), shared `대화 선택` <select> over `groupHubConversations`, palette actions via `usePublishedActions('hub-conversations', ...)` (picker Alt+C, Alt+Up/Down, hub-restart Alt+Shift+R). `HubPane` (L304) per provider: model select (`hubModels`, Codex custom ID add -> `codexModelIds`), length badge (`isLongConversation`: context >=80k, or legacy Codex input >=400k, or >=12 turns -> "새 대화 권장"), `HubStart` when no session, else `<SessionView inPane>`. `useLiveSession` (L22) fetch + WS merge via `createEventSync`.
- web/src/SessionView.jsx: `peerSession` prop (L58) merges peer events (`source`, hides `event.relay` copies) behind toggle `hub:showPeer` - only passed from App.jsx (L589) for the non-pane view, NOT from HubPane. `hub-peer-bar` relay status `(hops/maxHops)` (L347-364), `hub-past-banner` for retired. Ctrl/Cmd+Enter or "새 대화로 즉시 실행" -> `runInNewChat` (L144) -> `api.sendInNewHubConversation` (reset + send to new id). Event labels/classes `event-relay event-relay-<request|review>` (L1267-1280).
- web/src/api.js (L21-32): `fetchHubSessions`, `startHubSession`, `resetHubSession`, `sendInNewHubConversation`.
- web/src/NewSessionForm.jsx `HubStart` (L654): first-message form -> `api.startHubSession`.

## Flow
1. User sends in a pane: no session -> `HubStart` -> `POST /api/hub/:provider`; existing -> `POST /api/sessions/:id/messages` (queued in UI while running/relaying, auto-sent after).
2. `runHubTurn` rebuilds runOptions (`hubRunOptions`) and calls session-runner `sessions.runTurn`; events stream to UI over WS (server-core `handleSessionChange`/broadcast).
3. `afterHubTurn`: non-`completed` status ends relay with note.
4. If this session is the relay responder: wrap answer `[<Label> 의 답변|검토 피드백]` + `clipPeerMessage`. Review + `reviewPassed` -> append as `user` event with `delivered:false` (not sent to model) and end relay. Otherwise `runHubTurn(requester, answer+guide, ..., {relay:'answer', relayKind, relayFrom})`.
5. Else look for trailing ```peer block -> `kind='request'` (clipped). No block -> auto review if files changed and `hubAutoReview!==false`; deferred (stage `reviewDeferred:true`) when the answer's last line ends with `?` (`endsWithQuestion`, Claude asking the user); a Claude peer-request turn with edits is also marked deferred. `turnStartIndex` walks back over previous turns whose last `reviewDeferred` marker is true, so the next review includes those edits; review/skip stages write `reviewDeferred:false`. Also skipped when all changed files are `.md`, or single file and `changedTextChars <= hubReviewMinChars`; body from `reviewRequest`, `kind='review'`.
6. Limits: `hops >= 5` -> end; `reviews >= 5` for review -> end. Target peer: if session is retired with group id, the same-group peer (or new retired one via `createHubSession({conversationId})`); else current peer (`findHubSession`) or newly created. Rejected if peer running or bound to another relay.
7. `hops++`, `setRelayState`, `stage` event "… 에게 요청/작업 검토 전달 (n/5)", `runHubTurn(peer, "[<Label> 의 요청|작업 검토 요청 (자동)]\n..."+guide, ..., {relay:'request'})`. Review uses `{fresh:true, runOptions:{appendSystemPrompt: reviewInstructions, model: hubReviewModels[peer]}}`; cost recorded by usage-cost via `freshRun`.
8. Loop returns to step 3 for the peer; ends when requester answers with no block and no edits (or limits/stop/failure).
9. `+ 새 대화`: `resetHubSessions` retires both with shared old `hubConversationId`, assigns a new id to fresh/reused empty sessions; running ones keep running as past conversations. UI `groupHubConversations` lists retired groups.

## Pitfalls
- Relay state is in-memory only (`relayBySessionId`); server restart ends relays, and `loadSessions` strips persisted `session.relay`. Restarting the server kills the hub conversation that requested it (warn user).
- server/ changes need restart; web/src/ needs build (`npm start` / "빌드 + 서버 재시작", which runs `npm run build` with `shell:true` on Windows). `--watch` dev mode refuses /api/system/restart.
- Codex receives `appendSystemPrompt` only on its first turn: prompt edits apply to Codex only in new conversations; Claude gets it every turn.
- Peer block regex needs the closing fence at the very end (`\s*$`); a block mid-answer or two blocks is not detected (only the last-ending one is captured).
- Hop counter `hops` is shared by requests and reviews (5 total); `reviews` separately capped at 5. Both reset per user message because a new user message starts a new relay (messages are rejected while relaying).
- `reviewPassed` is exact: "문제 없음이 아닙니다" is NOT a pass. Passed feedback is logged with `delivered:false`.
- Codex file_change has no before/after content: snippets omitted and `changedTextChars` returns Infinity (never skipped as small).
- No file locking: concurrent edits by both AIs are only discouraged by prompt text and `withPeerStatus`.
- Claude hub runs cannot use general Bash (only the pre-allowed `node scripts/map-check.js`); the prompt still says Claude has no shell. Reviewers must not edit files (prompt-enforced only).
- Retired sessions with a group must relay within their own `hubConversationId` group, never into the new current conversation.
- `sessions.createSession` defaults to `status:'running'`; a peer created in `afterHubTurn` must pass `status:'completed'` or the following `peer.status === 'running'` check rejects it and leaves an empty session stuck as running (fixed 2026-10-22).
- Legacy grouping (no `hubConversationId`) is heuristic (1 s window); some old pairs cannot be restored and show "기록 없음".
- HubPane does not pass `peerSession`, so the "함께 보기" merge only exists in the full SessionView route (App.jsx L589).
- Hub sessions are hidden from the left task list and excluded from concurrency limits (`queueIfCannotRun` skipped).
- Hub UI text/prompts are Korean; keep README section "## 7. 허브 관리 대화" (~L351-396) in sync when behavior changes.
