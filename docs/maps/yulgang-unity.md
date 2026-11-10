---
description: YulGangS-specific task guide (categories, purposes, per-purpose subagents, same-category reference tasks), Unity editor integration (McpBridge /exec, stdio MCP, scratch C# runs, status UI) and codegraph MCP attachment for tasks
keywords: 율강, YulGangS, 유니티, Unity, 에디터, 작업 분야, 분야, 목적, 서브에이전트, 참고 작업, McpBridge, 즉석 실행, 코드그래프
verified: 2026-10-22
paths: server/yulgang.js, server/codegraph.js, server/unity-bridge.js, server/unity-mcp.js, server/unity-scratch.js, server/unity-scratch/, server/unity-batch.js, server/unity-batch/, scripts/unity.js, web/src/UnityStatus.jsx, web/src/CategoriesEditor.jsx, docs/YulGangS-guide.md, server/codegraph-client.js
---
## 2026-10-23: real play path removed
- The play-trace feature (template `StartTrace`/`StopTrace`/`TracePlay`, server/play-trace.js, `/api/play-traces`, PlayTracePage) was removed the same day it was added. server/codegraph-client.js stays (`codegraphRootOf`, `callCodegraphTool`: one long-lived `codegraph serve --mcp` per root over line JSON-RPC, closed after 60 s idle by ending stdin) and is used by server/code-map.js.
## Entry points
- server/index.js imports `* as yulgang` (L22) and `unityStatus` (L17). Hook points:
  - `DEFAULT_SETTINGS.categories = yulgang.DEFAULT_CATEGORIES` (L179). Settings save runs `sanitizeCategories` (L282). Per-project flag `settings.projects[cwd].unity` (L206).
  - `workGuide({cwd,prompt,options,settings})` (L312) builds `session.guide` at task creation. `UNITY_EDITOR_WORDS` regex (L311) gates the project default for `investigate`.
  - `taskRunOptions(...)` (~L346) merges `guideOptions.text` (+ codegraph guide text) into `appendSystemPrompt` and passes `agents`; Unity and codegraph `mcpServers` are merged into one `mcpConfig` with combined `mcpTools`. `codegraphDirOf(cwd, isolated)` returns the task cwd only when it has `.codegraph/` and the task is not isolated (worktree would hit the original folder's index).
  - Task creation (~L443-481): guide -> `defaultEffortForPurpose` for unset models -> `guideRunOptions` -> sets `session.category/purpose/guide/options.unity`.
  - `GET /api/sessions/:id/similar` (L346), `GET /api/unity/status` (L367).
  - `PATCH /api/sessions/:id` (L650-679): `category` (validated against sanitized settings), `purpose`, `unity` toggle. Toggling unity rebuilds `session.runOptions`; it is refused for hub tasks and non-single sessions, and returns 409 while running.
- server/sessions.js has no yulgang/unity references. It runs whatever `session.runOptions` holds (session-runner).
- server/adapters/claude.js (L29-44): `--agents JSON`, `--mcp-config JSON`. `mcpTools` are added to `--allowedTools`. `noMcp` -> `--strict-mcp-config`, but the Unity config is still loaded.
- `server/unity-mcp.js` is not started by the hub. The Claude CLI spawns it per run as `process.execPath unity-mcp.js` (from `unityMcpConfig`). Codex can register it by hand in `~/.codex/config.toml` (docs/YulGangS-guide.md section 2).
- `scripts/unity.js` is a standalone CLI for Codex shell runs and for humans.
- Web: `<UnityStatus/>` in App.jsx sidebar (L735). `useUnityStatus` + `UnityStatusDetail` on HomePage. `<CategoriesEditor>` in StatsPage (L359). PURPOSES with hints live in web/src/util.js (L86). NewSessionForm shows `자동 (AI 판단)` with no preview (`guessCategory` removed 2026-10-29). SessionView header has category/purpose selects and a 🎮 unity toggle (L45-51). The api.js calls are `fetchUnityStatus` and `fetchSimilar`.
- Timer: `useUnityStatus` polls every 20 s, only while `!document.hidden`.

## Files
- server/yulgang.js. Pure helpers, no I/O except path resolution.
  - `DEFAULT_CATEGORIES`: `{id,label,group,keywords,hint}`. Groups are 파티, 전투, 패킷, plus `other`. `OTHER_CATEGORY='other'`.
  - `sanitizeCategories`: max 30 entries; id must match `/^[a-z0-9][a-z0-9-]{0,31}$/`, otherwise a random `c-xxxxxx` id; caps label 30, keywords 300, hint 1000, group 30, template 4000 chars; always re-appends `other`.
  - `resolveCategory(requested,prompt,categories)`: an explicit valid id wins; otherwise the category with the most keyword substring hits; fallback `other`. Since 2026-10-29 this is only the fallback for 'auto': `createTaskSession` (index.js) first awaits `classifyCategory(prompt, categories)` in server/title.js (haiku, no tools, 20 s, answer must be a listed id else null) and passes the id as `options.category`; skipped for quick answers and subtasks. A stage event `분야 자동 분류: …` records AI vs keyword fallback.
  - `PURPOSES` (bug, feature, sync, investigate, general), `sanitizePurpose` (default general), `defaultEffortForPurpose` (investigate=low, else medium).
  - `AGENTS`: 9 subagents (bug-symptom, bug-cause-tracer, bug-minimal-fix, regression-checker, impact-mapper, effort-estimator, packet-flow-tracer, code-explorer, unity-tester). Flags: `unity` (gets the MCP tools when unity is on) and `unityOnly`. `model` defaults to sonnet; haiku for symptom and explorer.
  - `AGENTS_BY_PURPOSE` maps purpose -> agent names. `purposeAgents(purpose,{unity,codegraph})` returns `{name:{description,prompt,tools,model}}`. Tools are Read/Grep/Glob (+ `CODEGRAPH_TOOLS` from server/codegraph.js when codegraph, except unity-tester); with unity on, `unity-tester` is appended (UNITY_TOOLS + Read).
  - `WORKFLOW_BY_PURPOSE` (steps and report format; no entry for general). `purposeInstructions({purpose,categoryInfo,similarText,subagents,unity})` builds the Korean markdown sections 작업 분류 / 진행 순서 / Unity 에디터 연동 and appends the similar-tasks text. `unity` is `'mcp'|'cli'|false`.
  - `similarTasks(all,{project,category,excludeId,limit=3,prompt})`: candidates are single, closed, same project+category, not failed/stopped, and pass the `sharesTopic` title-word filter. `similarTasksText` (300 chars of result each, 8 files, 2000 chars total). `taskDigest(session)` returns the `taskReports(events).main` result text (report of the last non-relay user turn, not the Codex-feedback follow-up) plus edited files (via changes.js `editsOfEvent`/`successfulToolEvents`).
  - `UNITY_MCP_NAME='yulgang_unity'`. `UNITY_TOOLS` = `mcp__yulgang_unity__unity_exec|unity_screenshot|unity_run|unity_batch`. Also `UNITY_MCP_PATH`, `UNITY_CLI_PATH`, `unityMcpConfig()`.
  - `guideRunOptions(guide,provider,{noSubagents,codegraph})` returns `{text, agents?, mcpConfig?, mcpTools?}`. Agents only for Claude when `noSubagents` is off. MCP only for Claude; Codex gets the 'cli' text.
- server/unity-bridge.js. HTTP client for YulGangS `Assets/Editor/McpBridge` (menu Tools/YG/Unity CLI Bridge).
  - Reads `%TEMP%/unity-mcp-port.txt` + `unity-mcp-token.tmp` (env `AGENTHUB_UNITY_TEMP`). `bridgeInfo()` returns `{port,token}|null`.
  - `callUnity(action,params,{timeoutMs=10000})` POSTs `http://127.0.0.1:<port>/exec` with header `X-Unity-MCP-Token` and body `{...params,action}`. Throws `BridgeError` on no-file, connect failure or non-2xx (maps 403/404/400/503).
  - `ACTIONS`. `READ_ACTIONS` is ACTIONS minus console_clear/select/refresh. `isBridgeFailure` flags HTTP 200 bodies with `status` error/busy.
  - `unityStatus()` returns `{state:'no-bridge'|'unreachable'|'error'|'connected', port?, detail?, status?}`. `status.unity` has `{isPlaying,isCompiling,isUpdating,compileFailed}`.
  - `findPngPath` recursively finds the first `.png` string in a response.
- server/unity-mcp.js. Hand-rolled line-delimited JSON-RPC stdio MCP server (`serverInfo.name 'yulgang-unity'`).
  - Methods: initialize, ping, tools/list, tools/call. Notifications (no id) are ignored.
  - Tools: `unity_exec{action∈READ_ACTIONS minus screenshot, params}`; `unity_screenshot{view game|scene,maxWidth}`, which returns the PNG as a base64 image when ≤5MB (timeout 20 s); `unity_run{code,usings,timeoutSeconds}` -> `runScratch`; `unity_batch{action:start|stop|status,scene}` -> unity-batch.js (start waits `READY_WAIT_MS`).
  - Results are clipped to 20k chars. Logs go to `data/unity-mcp.log` (truncated past 1MB).
- server/unity-scratch.js. Scratch C# runner.
  - `UNITY_PROJECT_DIR` (env `AGENTHUB_UNITY_PROJECT`, default `C:\Users\Admin\Documents\YulGangS\YulGangS`). Writes `Assets/Editor/AgentScratch/AgentScratch.cs`. Result file `%TEMP%/agenthub-unity/<runId>.json`.
  - Editor.log path from env `AGENTHUB_UNITY_EDITOR_LOG`, default `%LOCALAPPDATA%/Unity/Editor/Editor.log`. Lock port 47391 (env `AGENTHUB_UNITY_LOCK_PORT`).
  - Exports `RUN_TOOL_DESCRIPTION` (the AI-facing helper list), `buildScratchSource` (substitutes `//__USINGS__`, `//__CODE__`, `__RUN_ID__`, `__TIMEOUT__`, `__RESULT_PATH__`; returns codeStartLine), and `runScratch`.
  - Internals: `execute` (start wait 240 s, then a timeout+30 s result wait), `compileErrors`, `removeScratch` (cleanup wait 120 s / 30 s), `acquireLock`, `ensureGitExclude`, `mapLine` (line -> `code:N`|`helper:N`).
  - Result `{status, result:pass|fail|invalid_setup|timeout|script_error|compile_error|infra_error, reason, errors, steps, values, notes, elapsedMs, playMode, firstErrors, cleanup?}`.
- server/unity-scratch/AgentScratch.template.cs (~43KB, `#if UNITY_EDITOR`, `partial class AgentScratch`).
  - `[InitializeOnLoad]` static ctor uses `SessionState` key `AgentHub.Scratch.<RunId>` to run once, then `delayCall` -> `StartScratch`.
  - `PumpScratch` on `EditorApplication.update` drives a nested IEnumerator stack. `FinishScratch` writes `{state:'done',...}` atomically (via `.tmp` + move).
  - Helpers: ClickUI/ClickWorld/ClickScreen/PressKey/PressBinding/TypeText via Input System; OpenWindow/ClickElement/EditorKey/EditorType; Expect/Setup/Report/Note/LogContains/ErrorCount; Find/TextOf/Window/Element/ListTargets/ListElements; EnterPlay/ExitPlay/Until.
- server/unity-batch.js. Headless editor ("백그라운드 에디터") for when no human editor is open: spawns `Unity.exe -batchmode -projectPath <UNITY_PROJECT_DIR> -logFile <EDITOR_LOG> -executeMethod AgentHubBatchHost.Start -agenthubBatch <BATCH_DIR> [-agenthubScene p]` detached (no -quit, no -nographics). Shares the original project and Library (user decision: no clone).
  - State lives in `BATCH_DIR` = `%TEMP%/agenthub-unity/batch` so server, MCP and CLI processes see the same instance: `process.json` {pid,startedAt,projectDir,exe}, `start.lock` (wx, stale after 60 s), `stop`, `view`, `frame.jpg`, `ready`, `frame-error`.
  - Exports `findUnityExe` (env `AGENTHUB_UNITY_EXE`, else ProjectVersion.txt version via Hub `editors-v2.json` locations, `secondaryInstallPath.json`, Program Files default; this PC: `C:\Unity\Hub\Editor`), `batchStatus(bridge?)` -> stopped|starting|running|exited(+detail from Editor.log tail), `startBatch({scene,wait})` (refuses if bridge connected, `Temp/UnityLockfile` locked, or no exe; installs the host), `stopBatch` (stop file, 30 s, then `taskkill /T /F`; still alive after 5 s -> error and process.json kept), `readBatchFrame` (touches `view`, returns frame ≤10 s old), `READY_WAIT_MS` 8 min.
  - Uses `ensureGitExclude(projectDir, entries)` and `EDITOR_LOG` exported from unity-scratch.js. Routes: `/api/unity/status` adds `batch`; `POST /api/unity/batch/start|stop`; `GET /api/unity/batch/frame` (jpeg or 204). MCP tool `unity_batch{action,scene}` (in `UNITY_TOOLS`); CLI `batch-start [scene]|batch-stop|batch-status`.
- server/unity-batch/AgentHubBatchHost.cs. Copied to `Assets/Editor/AgentHubBatch/` (kept, rewritten only when changed, git-excluded with its `.meta`). Active only when `Application.isBatchMode` and `-agenthubBatch` is present. `Start()`: open start scene, invoke `UnityMcpBridge.EnableBridgeForSession` by reflection, write `ready`. `Tick` (every 0.33 s on `EditorApplication.update`): handle `stop` -> `EditorApplication.Exit(0)`; when `view` is <5 s old, render the camera to 640x360 JPEG (Overlay canvases switched to ScreenSpaceCamera during the capture and restored).
- Web: UnityStatus.jsx `useUnityStatus` also returns `batch`, `startBatch`, `stopBatch` (polls every 3 s while starting); `UnityStatusDetail` has start/view/stop buttons; `UnityBatchView` (exported, mounted at App root, portal to body) shows the bottom-right preview, open/size in a module store backed by localStorage `unityBatchView`.
- scripts/unity.js. `node scripts/unity.js <action> ['{json}']` or `run file.cs [timeoutSeconds]` / `run '{"file"|"code",...}'`. Exit codes: 0 ok, 1 bridge error or status error/busy, 2 bad args.
- web/src/UnityStatus.jsx. `useUnityStatus()` returns `{status,state,label,checking,check}`. `UnityStatusDetail` (home card: play/compile facts). `UnityStatus` (sidebar 🎮 button with dot and tooltip).
- web/src/CategoriesEditor.jsx. Props `{categories,onSave}`.
  - Internal model: groups `[{name, items}]` built by `toGroups` (uses shared/workflow.js `categoryPath`), flattened back by `toList`; `other` is kept separately and is fixed.
  - Each item has rename / reorder / delete and a `<details>` panel for keywords, hint, template.
  - Save is disabled for blank or duplicate names within a group, or when nothing changed. Parent remounts it with `key=JSON(categories)`.
- docs/YulGangS-guide.md. User how-to: verify the Unity link, register the MCP in Codex config.toml, refine category hints, close tasks so they become references, apply changes via "빌드 + 서버 재시작".
- Tests: server/yulgang.test.js, server/unity-scratch.test.js.
- server/codegraph.js: codegraph (@colbymchenry/codegraph) MCP for Claude runs. `hasCodegraphIndex(dir)`, `codegraphMcpConfig(dir)` (`cmd /c codegraph serve --mcp` on Windows, env `CODEGRAPH_MCP_TOOLS`; MCP starts in the Claude cwd so the index must be in the task cwd), `CODEGRAPH_TOOLS` (6 explicit tool names for subagents), `hubCodeToolOptions` (hub-chat: + `Bash(node scripts/map-check.js:*)`), `taskCodegraphOptions(dir)` -> `{mcpConfig, mcpTools:['mcp__codegraph'], text}` or null.

- 2026-10-22: `unity_run` accepts `saveAs` (pass → server/unity-tests.js `saveTest` into data/unity-tests/<id>.json, `recordRun`); server routes `/api/unity/tests*` rerun saved code via `runScratch`. server/auto-checks.js `unityCompileCheck` (task auto check, not exposed to AI) uses bridge `refresh` + status `compileFailed` + Editor.log `error CS` lines; `touchesUnityScripts` only for files under `UNITY_PROJECT_DIR`.

## Flow
1. web-shell: NewSessionForm sends `options.category` ('auto' or id), `purpose`, `unity` (prefill, otherwise the project default), `noSubagents`, `models`.
2. server-core `workGuide`:
   - sanitize categories, then `resolveCategory`.
   - label is `group / label`.
   - `similarTasks` over `sessions.listSessions()`, then `similarTasksText`.
   - unity = explicit option, else project flag; for `investigate` the project flag needs `UNITY_EDITOR_WORDS` in the prompt.
   - Result `guide = {category,purpose,unity,categoryInfo{label,hint},similarIds,similarText}` is stored on `session.guide`.
3. `guideRunOptions(guide, provider)` -> `taskRunOptions` -> `session.runOptions` (appendSystemPrompt + agents + mcpConfig/mcpTools). Also sets the default effort per purpose for worker and reviewer.
4. session-runner: the Claude adapter adds `--agents`, `--mcp-config`, `--allowedTools`. The Claude CLI spawns `unity-mcp.js` over stdio. Codex gets only the text, which tells it to use `node scripts/unity.js` (absolute UNITY_CLI_PATH).
5. Tool calls:
   - `unity_exec` / `unity_screenshot` -> `callUnity` -> McpBridge `/exec`.
   - `unity_run` -> `runScratch`, which goes through the following steps.
     - Preflight `status`: needs `compileFailed` defined, not playing, not compiling, no existing compile error.
     - Take the lock port, then write the scratch file, add `.git/info/exclude`, record `logStart`, and send `refresh`.
     - Poll for the result file; meanwhile `status.compileFailed` -> compile_error with mapped Editor.log lines.
     - Wait for `state:'done'` and map `@scratch:N` to `@code:N`.
     - `finally`: `removeScratch` (rm dir and `.meta`, refresh, wait for the compile), delete the result files, release the lock.
6. UI status: `useUnityStatus` -> `GET /api/unity/status` -> `unityStatus()` (3 s timeout).
7. Later changes:
   - PATCH category/purpose only re-labels (list, stats and similar lookup); the prompt and agents stay frozen.
   - PATCH unity rebuilds runOptions from the stored guide for the next run.
   - Work panel "같은 분야" tab -> `/api/sessions/:id/similar` (20 most recent, closed not required, `referenced` from `guide.similarIds`).
8. Reference accumulation depends on the user's "완료 처리" (`session.closed`) (checklist-workflow / hub-chat close flows).

## Pitfalls
- README and the docs disagree with the code. README says the last 5 reference tasks / 3000 chars and CategoriesEditor's hint says "최근 5개", but the code uses `SIMILAR_MAX=3`, `SIMILAR_TOTAL_CHARS=2000` plus the `sharesTopic` title filter. Trust the code. docs/YulGangS-guide.md step 1.3 says to tick "Unity 연동" in the new-task form; per README the form has no Unity checkbox (project default + 🎮 toggle in SessionView).
- The guide is frozen at task start (hint, similarText, agents). Editing categories affects only new tasks. The PATCH unity rebuild reuses the stale `guide.similarText` and `categoryInfo`.
- The category id is the stable key. Deleted categories show as "삭제된 분야". `other` can never be removed; `sanitizeCategories` re-adds it. Keep `guessCategory` (web) in sync with `resolveCategory`. Keep web `PURPOSES` (util.js) in sync with server `PURPOSES`.
- Keep `RUN_TOOL_DESCRIPTION` in sync with the template helper list. After editing the template, verify it with a real run: YulGangS has a `List<T>.Take` void extension, so Linq Take on a List fails to compile (use `FirstItems`).
- Restart vs rebuild:
  - The template is read per run, and unity-mcp.js / unity-scratch.js are loaded fresh by each spawned MCP or CLI process, so edits apply on the next Claude run without a hub restart.
  - yulgang.js, unity-bridge.js and index.js changes need a server restart.
  - web/src needs a rebuild. Restarting kills the running hub chat.
- Scratch runs:
  - Each run compiles twice (create + delete, tens of seconds each). It starts in edit mode only; play is entered from inside the code via `EnterPlay()`, which relies on the project's EnterPlayModeOptions with domain reload off.
  - A domain reload during a run -> infra_error.
  - If the run ends while playing, the delete-compile is deferred.
  - The lock is a TCP port, not a file: it is freed automatically when the process dies, and only one scratch run is possible across MCP and CLI processes.
- `refresh`, `select` and `console_clear` are deliberately hidden from the AI (`READ_ACTIONS`). The bridge has no play/menu/execute_method.
- The bridge returns logical errors as HTTP 200 `{status:'error'|'busy'}`. Always check `isBridgeFailure`.
- Windows specifics:
  - Bridge files live in `%TEMP%`; the bridge port is 5500-5510.
  - The bridge's screenshot path is hardcoded in YulGangS to `C:\Dev\agent-hub\results\screenshots`.
  - PowerShell breaks JSON quoting, so use `run file.cs`.
  - The Codex sandbox may block `node scripts/unity.js`.
  - The `unityMCP` entry at 127.0.0.1:8080 in Codex config is not Unity (Vuplex WebView uses that port).
- CategoriesEditor caveat: open tabs hold the whole old settings object, and saving any setting overwrites `data/settings.json`. Refresh the tab after editing the file by hand.
- Batch editor: only one Unity can open the project, so it alternates with the human editor. Unverified on a real run (as of 2026-10-22): staying alive without -quit, play mode and camera capture in batchmode, the UnityLockfile check. Batch play mode may run unthrottled (CPU).
- Not implemented: virtual touch input; the packet category's hint path is unconfirmed (the server source is not in the repo).
