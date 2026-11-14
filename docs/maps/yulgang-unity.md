---
description: YulGangS-specific task guide (categories, purposes, per-purpose subagents, same-category reference tasks) and codegraph MCP attachment for tasks
keywords: 율강, YulGangS, 작업 분야, 분야, 목적, 서브에이전트, 참고 작업, 코드그래프
verified: 2026-11-14
paths: server/yulgang.js, server/codegraph.js, web/src/CategoriesEditor.jsx, docs/YulGangS-guide.md, server/codegraph-client.js, server/tools-registry.js, tools/registry.json
---
## 2026-11-13: Unity editor integration removed
- Deleted: McpBridge client (server/unity-bridge.js), stdio MCP (server/unity-mcp.js), scratch C# runs (server/unity-scratch*), headless batch editor (server/unity-batch*), saved Unity tests (server/unity-tests.js, `/api/unity/*`), scripts/unity.js, web/src/UnityStatus.jsx, the `unity` task/project option, the `unity-tester` agent, `autoCompileCheck`.
- Backup: ../YGSAgentHubPG-backups/unity-mcp-2026-11-13. Unity file-format handling (.meta commits, asset extensions in review-changes) remains.
## 2026-10-23: real play path removed
- The play-trace feature (template `StartTrace`/`StopTrace`/`TracePlay`, server/play-trace.js, `/api/play-traces`, PlayTracePage) was removed the same day it was added. server/codegraph-client.js stays (`codegraphRootOf`, `callCodegraphTool`: one long-lived `codegraph serve --mcp` per root over line JSON-RPC, closed after 60 s idle by ending stdin) and is used by server/code-map.js.
## Entry points
- server/index.js imports `* as yulgang`. Hook points:
  - `DEFAULT_SETTINGS.categories = yulgang.DEFAULT_CATEGORIES`. Settings save runs `sanitizeCategories`.
  - `workGuide({cwd,prompt,options,settings})` builds `session.guide` at task creation.
  - `taskRunOptions(...)` merges `guideOptions.text` (+ codegraph guide text) into `appendSystemPrompt` and passes `agents`; the codegraph `mcpServers` become `mcpConfig` with `mcpTools` (`mcpParts` is codegraph only). `codegraphDirOf(cwd, isolated)` returns the task cwd only when it has `.codegraph/` and the task is not isolated (worktree would hit the original folder's index).
  - Task creation (`createTaskSession`): guide -> `defaultEffortForPurpose` for unset models -> `guideRunOptions` -> sets `session.category/purpose/guide`.
  - `GET /api/sessions/:id/similar`.
  - `PATCH /api/sessions/:id`: `category` (validated against sanitized settings), `purpose`.
- server/sessions.js has no yulgang references. It runs whatever `session.runOptions` holds (session-runner).
- server/adapters/claude.js: `--agents JSON`, `--mcp-config JSON` (codegraph). `mcpTools` are added to `--allowedTools`. `noMcp` -> `--strict-mcp-config`, but the codegraph config is still loaded.
- Web: `<CategoriesEditor>` is rendered by `SettingsPage` in StatsPage.jsx (summary + `분야 편집`; the editing sheet is described below). PURPOSES with hints live in web/src/util.js. NewSessionForm shows `자동 (AI 판단)` with no preview (`guessCategory` removed 2026-10-29). SessionView header has category/purpose selects. The api.js call is `fetchSimilar`.

## Files
- server/yulgang.js. Pure helpers, no I/O except path resolution.
  - `DEFAULT_CATEGORIES`: `{id,label,group,keywords,hint}`. Groups are 파티, 전투, 패킷, plus `other`. `OTHER_CATEGORY='other'`.
  - `sanitizeCategories`: max 30 entries; id must match `/^[a-z0-9][a-z0-9-]{0,31}$/`, otherwise a random `c-xxxxxx` id; caps label 30, keywords 300, hint 1000, group 30, template 4000, checklistHints 1000, expertPrompt 2000 chars; always re-appends `other`.
  - `resolveCategory(requested,prompt,categories)`: an explicit valid id wins; otherwise the category with the most keyword substring hits; fallback `other`. Since 2026-10-29 this is only the fallback for 'auto': `createTaskSession` (index.js) first awaits `classifyCategory(prompt, categories)` in server/title.js (haiku, no tools, 20 s, answer must be a listed id else null) and passes the id as `options.category`; skipped for quick answers and subtasks. A stage event `분야 자동 분류: …` records AI vs keyword fallback.
  - `PURPOSES` (bug, feature, sync, investigate, general), `sanitizePurpose` (default general), `defaultEffortForPurpose` (investigate=low, else medium).
  - `AGENTS`: 8 subagents (bug-symptom, bug-cause-tracer, bug-minimal-fix, regression-checker, impact-mapper, effort-estimator, packet-flow-tracer, code-explorer). `model` defaults to sonnet; haiku for symptom and explorer.
  - `AGENTS_BY_PURPOSE` maps purpose -> agent names. `purposeAgents(purpose,{codegraph})` returns `{name:{description,prompt,tools,model}}`. Tools are Read/Grep/Glob (+ `CODEGRAPH_TOOLS` from server/codegraph.js when codegraph).
  - `WORKFLOW_BY_PURPOSE` (steps and report format; no entry for general). `purposeInstructions({purpose,categoryInfo,similarText,subagents})` builds the Korean markdown sections 작업 분류 / 진행 순서 and appends the similar-tasks text.
  - `similarTasks(all,{project,category,excludeId,limit=3,prompt})`: candidates are single, closed, same project+category, not failed/stopped, and pass the `sharesTopic` title-word filter. `similarTasksText` (300 chars of result each, 8 files, 2000 chars total). `taskDigest(session)` returns the `taskReports(events).main` result text (report of the last non-relay user turn, not the Codex-feedback follow-up) plus edited files (via changes.js `editsOfEvent`/`successfulToolEvents`).
  - `expertAgent({category,label,notes,mapNames},{codegraph})` (2026-11-14): one read-only `domain-expert` (`EXPERT_AGENT`, sonnet) per task built from the task category's `expertPrompt`/hint/keywords/checklistHints, the last 15 category notes (2000 chars, notes.js `notesOf`) and the attached map paths `docs/maps/<name>.md`; null only when expertPrompt, hint, keywords, checklistHints, notes and map names are all empty. `expertRunOptions(guide,provider,{noSubagents,codegraph,expert})` gives hub tasks the expert alone (`hubExpert` in index.js).
  - `guideRunOptions(guide,provider,{noSubagents,codegraph,expert})` returns `{text, agents?}`. Agents (purpose agents + `domain-expert`) only for Claude when `noSubagents` is off; then the text has a `## 서브에이전트 사용` section (call subagents only for 3+ files or separate investigation; only the main edits files). Codex main / noSubagents get no agents, only `## 분야 전문가 관점` with the expertPrompt text (hint, maps, notes already reach them via the prompt/turn context).
- server/tools-registry.js (2026-11-14). Hub tool registry `<HUB_DIR>/tools/registry.json` `{tools:[{name,purpose,command,input,category,status,verifiedAt,failCount,test?}]}` + `tools/<name>/` (files, `tool.json`, test). `toolsGuideText` (active tools of the task category only, commands rewritten to the absolute hub path, rule "registered tools first, report `툴 미사용: 이름 — 이유`"), `TOOL_CANDIDATE_GUIDE`, `toolRunsOf` (Bash/PowerShell input or Codex `shell` command matching `invocationOf`: registered launcher tokens (e.g. `node`) + the `tools/<name>/…` entry (or the entry alone) at the start of a command segment (`commandSegments` splits on ; & | ( ) outside quotes) with an exact file-name end, so `cat`/`echo`/quoted text and `run.js.bak` are not runs; Claude results paired by toolUseId, Codex only `shell` events queue for order pairing because file_change/mcp have no result; `source` events skipped), `applyToolRuns` (success resets failCount, `TOOL_FAIL_LIMIT`=2 consecutive failures -> inactive), `storeToolCandidates` (`session.toolCandidates [{id,task,evidence,io,status,buildId,toolName?}]`, max 10, dedup by task), `toolBuildPrompt`, `builtToolNames`, `readManifest` (needs command + test), `registerTool`. Tests: server/tools-registry.test.js.
- web/src/CategoriesEditor.jsx. Props `{categories,onSave}`.
  - The settings card shows only a group summary + `분야 편집`; editing happens in `CategoriesSheet`, mounted only while open, inside `SideSheet` (since 2026-11-11 an Astryx `Drawer`, `purpose="form"`: Esc / header ✕ / 닫기 close it, a scrim click does not). Closing with unsaved changes asks `useConfirm` (Astryx `Dialog`, rendered as the sheet's sibling) `버리고 닫기`; cancelling leaves the sheet open. Initial focus = first group-name input (`GroupName isFirst` → `data-autofocus`). Footer buttons are Astryx `Button`.
  - Internal model: groups `[{name, items}]` built by `toGroups` (uses shared/workflow.js `categoryPath`), flattened back by `toList`; `other` is kept separately and is fixed.
  - Each item has rename / reorder / delete and a `<details>` panel for keywords, hint, template, checklist hints, expert prompt (`분야 전문가 설명`, 2000 chars). Since 2026-11-11 the fields are Astryx `TextInput`/`TextArea` (TextArea `maxLength` only counts, so onChange truncates to 4000/1000), ↑↓ are `IconButton`s, delete (`대분류 삭제`/`삭제`) is a ghost `Button` with a trash icon; `GroupName` sets `data-autofocus` on the first group-name input via ref (not `hasAutoFocus`, which would steal focus on rename).
  - Save is disabled for blank or duplicate names within a group, or when nothing changed. Parent remounts it with `key=JSON(categories)`.
- docs/YulGangS-guide.md. User how-to: refine category hints, close tasks so they become references, apply changes via "빌드 + 서버 재시작".
- Tests: server/yulgang.test.js.
- server/codegraph.js: codegraph (@colbymchenry/codegraph) MCP for Claude runs. `hasCodegraphIndex(dir)`, `codegraphMcpConfig(dir)` (`cmd /c codegraph serve --mcp` on Windows, env `CODEGRAPH_MCP_TOOLS`; MCP starts in the Claude cwd so the index must be in the task cwd), `CODEGRAPH_TOOLS` (6 explicit tool names for subagents), `hubCodeToolOptions` (hub-chat: + `Bash(node scripts/map-check.js:*)`), `taskCodegraphOptions(dir)` -> `{mcpConfig, mcpTools:['mcp__codegraph'], text}` or null.

## Flow
1. web-shell: NewSessionForm sends `options.category` ('auto' or id), `purpose`, `noSubagents`, `models`.
2. server-core `workGuide`:
   - sanitize categories, then `resolveCategory`.
   - label is `group / label`.
   - `similarTasks` over `sessions.listSessions()`, then `similarTasksText`.
   - Result `guide = {category,purpose,categoryInfo{label,hint},similarIds,similarText}` is stored on `session.guide`.
3. `guideRunOptions(guide, provider, {expert})` (maps are now picked before it so the expert gets map names) -> `taskRunOptions` (+ `toolsText` from index.js `toolsGuideFor`, also in hub-task runOptions; not for quick) -> `session.runOptions` (appendSystemPrompt + agents + codegraph mcpConfig/mcpTools). Also sets the default effort per purpose for worker and reviewer.
4. session-runner: the Claude adapter adds `--agents`, `--mcp-config`, `--allowedTools`. Codex gets only the text.
5. Later changes:
   - PATCH category/purpose only re-labels (list, stats and similar lookup); the prompt and agents stay frozen.
   - Work panel "같은 분야" tab -> `/api/sessions/:id/similar` (20 most recent, closed not required, `referenced` from `guide.similarIds`).
6. Tools (index.js): sessions.js strips `<agenthub-tool-candidate>` in work turns and calls `setToolCandidateHook` -> `storeToolCandidates` + stage. `POST /api/sessions/:id/tool-candidates/:cid/approve` creates a hub task (category hub-scripts, purpose feature) with `session.toolBuild {sourceId,candidateId,category,registered}`; `/reject` marks rejected. `runTaskEndChecks` -> `trackToolRuns` (events since `session.toolRunsSeen`, stage on deactivation) and, for an unregistered toolBuild after a non-question turn, `registerToolBuild` (tool.json edited in this task -> `runTestCommand` in HUB_DIR, 5 min -> `registerTool` only on pass, candidate gets `toolName`). UI: SessionView `ToolCandidateCard`.
7. Reference accumulation depends on the user's "완료 처리" (`session.closed`) (checklist-workflow / hub-chat close flows).

## Pitfalls
- Tool registry writes happen only in `trackToolRuns` and `registerToolBuild`; the AI is told not to edit tools/registry.json but nothing blocks it. Tool text and the expert are frozen at task start (a tool deactivated mid-task stays in that task's prompt). Codex main gets appendSystemPrompt (tools, candidate guide, expert text) on its first turn only. Hub tasks get tools text and the expert only (no purpose agents/workflow; they do not use guideRunOptions).
- README and the docs disagree with the code. README says the last 5 reference tasks / 3000 chars and CategoriesEditor's hint says "최근 5개", but the code uses `SIMILAR_MAX=3`, `SIMILAR_TOTAL_CHARS=2000` plus the `sharesTopic` title filter. Trust the code.
- The guide is frozen at task start (hint, similarText, agents). Editing categories affects only new tasks.
- The category id is the stable key. Deleted categories show as "삭제된 분야". `other` can never be removed; `sanitizeCategories` re-adds it. Keep `guessCategory` (web) in sync with `resolveCategory`. Keep web `PURPOSES` (util.js) in sync with server `PURPOSES`.
- Restart vs rebuild: yulgang.js and index.js changes need a server restart. web/src needs a rebuild. Restarting kills the running hub chat.
- CategoriesEditor caveat: open tabs hold the whole old settings object, and saving any setting overwrites `data/settings.json`. Refresh the tab after editing the file by hand.
- Not implemented: the packet category's hint path is unconfirmed (the server source is not in the repo).
