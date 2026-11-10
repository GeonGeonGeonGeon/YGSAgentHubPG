#if UNITY_EDITOR
// AgentHubPG 허브가 즉석 실행 동안만 두는 임시 파일. 실행이 끝나면 허브가 지움 (커밋하지 않음, .git/info/exclude)
// 원본: AgentHubPG/server/unity-scratch/AgentScratch.template.cs
//__USINGS__
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;

internal static partial class AgentScratch
{
    private const string RunId = "__RUN_ID__";
    private const int TimeoutSeconds = __TIMEOUT__;
    private const string ResultPath = @"__RESULT_PATH__";

    private static IEnumerator Run()
    {
//__CODE__
        yield break;
    }
}

// ── 도우미 (AI 코드에서 바로 호출) ──────────────────────────────────────────
// 대기: yield return 3 (프레임), yield return Until(조건, "설명"), yield return EnterPlay()
// 게임 입력: ClickUI(경로) · ClickWorld(오브젝트) · ClickScreen(x, y) · PressKey("LeftCtrl+S") · PressBinding("BTN_MMO_SKILL1") · TypeText(글자)
// 에디터 툴 입력: OpenWindow(타입) · ClickElement(타입, 질의) · EditorKey(타입, "^s") · EditorType(타입, 글자, 질의)
// 판정·보고: Expect(조건, "설명", 실제값) · Setup(조건, "설명") · Report(키, 값) · Note(글) · LogContains(글) · ErrorCount
// 찾기: Find(경로) · TextOf(오브젝트|요소) · Window(타입) · Element(타입, 질의) · ListTargets(필터) · ListElements(타입, 필터)
[InitializeOnLoad]
internal static partial class AgentScratch
{
    private static string s_state;
    private static Stack<IEnumerator> s_stack;
    private static int s_tick;
    private static int s_waitUntil;
    private static bool s_waitPlaying;
    private static DateTime s_startUtc;
    private static DateTime s_deadlineUtc;
    private static readonly List<string> s_steps = new List<string>();
    private static readonly List<string> s_notes = new List<string>();
    private static readonly Dictionary<string, string> s_values = new Dictionary<string, string>();
    private static readonly object s_logLock = new object();
    private static readonly List<string> s_logs = new List<string>();
    private static readonly List<string> s_firstErrors = new List<string>();
    private static int s_errorTotal;
    private static int s_exceptionTotal;
    private static bool s_usedGameInput;
    private static UnityEngine.InputSystem.InputSettings.EditorInputBehaviorInPlayMode s_savedEditorBehavior;
    private static UnityEngine.InputSystem.InputSettings.BackgroundBehavior s_savedBackground;
    private static Vector2 s_pointer;
    private static bool s_hasPointer;
    private static bool s_keysHeld;
    private static EditorWindow s_heldMouseWindow;
    private static Vector2 s_heldMousePoint;
    private static int s_heldMouseButton;

    /// <summary>true 면 실행 중 예외 로그가 있어도 fail 로 보지 않음</summary>
    private static bool AllowExceptions;

    private sealed class ScratchFailure : Exception
    {
        public readonly string Kind;
        public ScratchFailure(string kind, string message) : base(message) { Kind = kind; }
    }

    // ── 실행 ────────────────────────────────────────────────────────────────

    // 컴파일·리로드가 끝나면 스스로 시작. 같은 실행 ID 는 에디터 세션에 한 번만 (실행 중 리로드돼도 다시 돌지 않음)
    static AgentScratch()
    {
        string startedKey = "AgentHub.Scratch." + RunId;
        if (SessionState.GetBool(startedKey, false)) return;
        SessionState.SetBool(startedKey, true);
        EditorApplication.delayCall += StartScratch;
    }

    private static void StartScratch()
    {
        s_startUtc = DateTime.UtcNow;
        s_deadlineUtc = s_startUtc.AddSeconds(TimeoutSeconds);
        s_stack = new Stack<IEnumerator>();
        s_stack.Push(Run());
        s_waitUntil = 0;
        s_state = "running";
        Application.logMessageReceivedThreaded += OnScratchLog;
        EditorApplication.update += PumpScratch;
        AssemblyReloadEvents.beforeAssemblyReload += OnScratchReload;
        try { WriteResult("{\"state\":\"running\"}"); }
        catch (Exception ex) { Debug.LogError("[AgentScratch] start marker write failed: " + ex.Message); }
    }

    private static void OnScratchReload()
    {
        if (s_state == "running") FinishScratch("infra_error", "domain reload during run (script edit or compile)");
    }

    // 허브가 읽다가 반쯤 쓴 파일을 보지 않도록 임시 파일에 쓴 뒤 바꿔치기
    private static void WriteResult(string json)
    {
        string temp = ResultPath + ".tmp";
        System.IO.File.WriteAllText(temp, json, new System.Text.UTF8Encoding(false));
        if (System.IO.File.Exists(ResultPath)) System.IO.File.Delete(ResultPath);
        System.IO.File.Move(temp, ResultPath);
    }

    private static int CurrentFrame
    {
        get { return EditorApplication.isPlaying ? Time.frameCount : s_tick; }
    }

    private static void PumpScratch()
    {
        ++s_tick;
        if (s_state != "running") { EditorApplication.update -= PumpScratch; return; }
        if (DateTime.UtcNow > s_deadlineUtc) { FinishScratch("timeout", "timeoutSeconds " + TimeoutSeconds + " exceeded"); return; }
        // 플레이 시작·정지로 프레임 기준이 바뀌면 대기를 끝냄
        if (EditorApplication.isPlaying != s_waitPlaying) s_waitUntil = 0;
        if (CurrentFrame < s_waitUntil) return;

        try
        {
            while (s_stack.Count > 0)
            {
                IEnumerator top = s_stack.Peek();
                if (!top.MoveNext()) { s_stack.Pop(); continue; }
                object yielded = top.Current;
                IEnumerator nested = yielded as IEnumerator;
                if (nested != null) { s_stack.Push(nested); continue; }
                int frames = yielded is int ? Math.Max(1, (int)yielded) : 1;
                s_waitPlaying = EditorApplication.isPlaying;
                s_waitUntil = CurrentFrame + frames;
                return;
            }
            FinishScratch("pass", null);
        }
        catch (ScratchFailure failure)
        {
            FinishScratch(failure.Kind, failure.Message);
        }
        catch (Exception ex)
        {
            FinishScratch("script_error", ex.GetType().Name + ": " + ex.Message + ScratchLineOf(ex));
        }
    }

    // 허브가 @scratch:줄 을 AI 코드 줄 번호로 바꿈
    private static string ScratchLineOf(Exception ex)
    {
        System.Text.RegularExpressions.Match match = System.Text.RegularExpressions.Regex.Match(ex.StackTrace ?? string.Empty, @"AgentScratch\.cs:(\d+)");
        return match.Success ? " @scratch:" + match.Groups[1].Value : string.Empty;
    }

    private static void OnScratchLog(string condition, string stackTrace, LogType type)
    {
        lock (s_logLock)
        {
            if (s_logs.Count >= 300) s_logs.RemoveAt(0);
            s_logs.Add(condition ?? string.Empty);
            if (type == LogType.Error || type == LogType.Exception || type == LogType.Assert)
            {
                ++s_errorTotal;
                if (type == LogType.Exception) ++s_exceptionTotal;
                if (s_firstErrors.Count < 3) s_firstErrors.Add(type + ": " + Clip(condition, 300));
            }
        }
    }

    private static void FinishScratch(string result, string reason)
    {
        try { ReleaseHeldInput(); }
        catch (Exception ex) { s_notes.Add("release failed: " + ex.Message); }

        Application.logMessageReceivedThreaded -= OnScratchLog;
        EditorApplication.update -= PumpScratch;
        AssemblyReloadEvents.beforeAssemblyReload -= OnScratchReload;
        if (s_usedGameInput && UnityEngine.InputSystem.InputSystem.settings != null)
        {
            UnityEngine.InputSystem.InputSystem.settings.editorInputBehaviorInPlayMode = s_savedEditorBehavior;
            UnityEngine.InputSystem.InputSystem.settings.backgroundBehavior = s_savedBackground;
        }

        int errorTotal, exceptionTotal;
        List<string> firstErrors;
        lock (s_logLock) { errorTotal = s_errorTotal; exceptionTotal = s_exceptionTotal; firstErrors = new List<string>(s_firstErrors); }
        if (result == "pass" && exceptionTotal > 0 && !AllowExceptions)
        {
            result = "fail";
            reason = exceptionTotal + " exception(s) logged during run";
        }

        System.Text.StringBuilder json = new System.Text.StringBuilder(2048);
        json.Append("{\"state\":\"done\",\"result\":\"").Append(Esc(result)).Append('"');
        if (reason != null) json.Append(",\"reason\":\"").Append(Esc(Clip(reason, 500))).Append('"');
        json.Append(",\"elapsedMs\":").Append((int)(DateTime.UtcNow - s_startUtc).TotalMilliseconds);
        json.Append(",\"playMode\":").Append(EditorApplication.isPlaying ? "true" : "false");
        json.Append(",\"errors\":").Append(errorTotal).Append(",\"exceptions\":").Append(exceptionTotal);
        AppendArray(json, "firstErrors", firstErrors);
        AppendArray(json, "steps", s_steps);
        if (s_values.Count > 0)
        {
            json.Append(",\"values\":{");
            int index = 0;
            foreach (KeyValuePair<string, string> pair in s_values)
            {
                if (index++ > 0) json.Append(',');
                json.Append('"').Append(Esc(pair.Key)).Append("\":\"").Append(Esc(Clip(pair.Value, 1000))).Append('"');
            }
            json.Append('}');
        }
        AppendArray(json, "notes", s_notes);
        json.Append('}');
        s_state = "done";
        try { WriteResult(json.ToString()); }
        catch (Exception ex) { Debug.LogError("[AgentScratch] result write failed: " + ex.Message); }
    }

    private static void ReleaseHeldInput()
    {
        if (s_usedGameInput && EditorApplication.isPlaying)
        {
            UnityEngine.InputSystem.Mouse mouse = UnityEngine.InputSystem.Mouse.current;
            if (mouse != null && s_hasPointer) UnityEngine.InputSystem.InputSystem.QueueStateEvent(mouse, new UnityEngine.InputSystem.LowLevel.MouseState { position = s_pointer });
            UnityEngine.InputSystem.Keyboard keyboard = UnityEngine.InputSystem.Keyboard.current;
            if (keyboard != null && s_keysHeld) UnityEngine.InputSystem.InputSystem.QueueStateEvent(keyboard, new UnityEngine.InputSystem.LowLevel.KeyboardState());
        }
        if (s_heldMouseWindow != null)
            s_heldMouseWindow.SendEvent(new Event { type = EventType.MouseUp, mousePosition = s_heldMousePoint, button = s_heldMouseButton, clickCount = 1 });
        s_heldMouseWindow = null;
        s_keysHeld = false;
    }

    // ── 판정·보고 ──────────────────────────────────────────────────────────

    private static IEnumerator Until(Func<bool> condition, string what, int timeoutFrames = 300)
    {
        int waited = 0;
        while (!condition())
        {
            if (++waited > timeoutFrames) throw new ScratchFailure("timeout", "not met in " + timeoutFrames + " frames: " + what);
            yield return 1;
        }
        Step("until " + what + " ok (" + waited + "f)");
    }

    private static void Expect(bool condition, string what, object actual = null)
    {
        string actualText = actual != null ? " actual=" + Clip(actual.ToString(), 200) : string.Empty;
        Step("expect " + what + actualText + (condition ? " ok" : " FAIL"));
        if (!condition) throw new ScratchFailure("fail", "expected " + what + actualText);
    }

    private static void Setup(bool condition, string what)
    {
        if (!condition) throw new ScratchFailure("invalid_setup", what);
    }

    private static void Report(string key, object value)
    {
        s_values[key] = value == null ? "null" : value.ToString();
    }

    private static void Note(string text)
    {
        if (s_notes.Count < 20) s_notes.Add(Clip(text, 300));
    }

    private static void Step(string text)
    {
        if (s_steps.Count < 200) s_steps.Add(Clip(text, 300));
    }

    private static bool LogContains(string text)
    {
        lock (s_logLock) { return s_logs.Any(log => log.IndexOf(text, StringComparison.Ordinal) >= 0); }
    }

    private static int ErrorCount
    {
        get { lock (s_logLock) { return s_errorTotal; } }
    }

    // ── 플레이 ──────────────────────────────────────────────────────────────

    // 이 프로젝트는 플레이 진입 때 도메인 리로드가 꺼져 있어 실행이 플레이 안으로 이어짐
    private static IEnumerator EnterPlay()
    {
        if (!EditorApplication.isPlaying) EditorApplication.isPlaying = true;
        yield return Until(() => EditorApplication.isPlaying && !EditorApplication.isPaused, "play mode", 3000);
        yield return 5;
    }

    private static IEnumerator ExitPlay()
    {
        if (EditorApplication.isPlaying) EditorApplication.isPlaying = false;
        yield return Until(() => !EditorApplication.isPlaying, "edit mode", 3000);
    }

    // ── 게임 입력 (Input System 장치에 상태 이벤트, 실제 입력과 같은 경로) ──

    private static IEnumerator ClickUI(string path, string button = "left", int holdFrames = 1)
    {
        string hit;
        Vector2 point = ResolveUIPoint(path, out hit);
        QueueMouse(point, null);
        yield return 2;
        // 호버로 툴팁·팝업이 뜨거나 대상이 움직였을 수 있어 누르기 직전에 다시 확인
        Vector2 again = ResolveUIPoint(path, out hit);
        if ((again - point).sqrMagnitude > 1f) throw new ScratchFailure("fail", "target moved after hover: " + path + " " + Fmt(point) + " -> " + Fmt(again));
        QueueMouse(point, button);
        yield return Math.Max(1, holdFrames);
        QueueMouse(point, null);
        yield return 2;
        NoteRealMouse(point);
        Step("click " + path + " @" + Fmt(point) + " hit=" + hit + " ok");
    }

    // 화면 픽셀(왼쪽 아래 원점). 월드 클릭용이라 대상 확인 없이 최상단 UI hit 만 기록
    private static IEnumerator ClickScreen(float x, float y, string button = "left", int holdFrames = 1)
    {
        Setup(EditorApplication.isPlaying, "game input needs play mode (yield return EnterPlay())");
        Vector2 point = new Vector2(x, y);
        Vector2 view = Handles.GetMainGameViewSize();
        Setup(x >= 0 && y >= 0 && x < view.x && y < view.y, "point " + Fmt(point) + " outside game view " + Fmt(view));
        QueueMouse(point, null);
        yield return 2;
        QueueMouse(point, button);
        yield return Math.Max(1, holdFrames);
        QueueMouse(point, null);
        yield return 2;
        NoteRealMouse(point);
        Step("click screen @" + Fmt(point) + " hit=" + TopUIHit(point));
    }

    // 월드 오브젝트 탭. 게임과 같은 판정(MainCamera 레이 → ObjectPicker.Pick)으로 대상이 골라지는 화면 지점을 찾고,
    // 그 지점의 맨 위 UI 가 월드 터치용 EventTrigger 인지 확인한 뒤 누름. 탭은 이동 없이 눌렀다 뗌(15px 이하 규칙)
    private static IEnumerator ClickWorld(GameObject target, int holdFrames = 1)
    {
        Setup(target != null, "ClickWorld target is null");
        string hit;
        Vector2 point = ResolveWorldPoint(target, out hit);
        QueueMouse(point, null);
        yield return 2;
        Vector2 again = ResolveWorldPoint(target, out hit);
        if ((again - point).sqrMagnitude > 225f) throw new ScratchFailure("fail", "target moved after hover: " + PathOf(target) + " " + Fmt(point) + " -> " + Fmt(again));
        QueueMouse(point, "left");
        yield return Math.Max(1, holdFrames);
        QueueMouse(point, null);
        yield return 2;
        NoteRealMouse(point);
        Step("click world " + PathOf(target) + " @" + Fmt(point) + " ui=" + hit + " ok");
    }

    private static Vector2 ResolveWorldPoint(GameObject target, out string hit)
    {
        Setup(EditorApplication.isPlaying, "game input needs play mode (yield return EnterPlay())");
        Setup(CameraManager.HasSingleton() && CameraManager.instance.MainCamera != null, "no MainCamera (CameraManager)");
        Camera camera = CameraManager.instance.MainCamera;
        // BaseObjectImpl 은 컴포넌트가 아니라 BaseObject(MonoBehaviour)의 impl
        Shinzi.SZObject.BaseObject baseObject = target.GetComponentInParent<Shinzi.SZObject.BaseObject>();
        Shinzi.SZObject.BaseObjectImpl targetImpl = baseObject != null ? baseObject.impl : null;
        Setup(targetImpl != null, "target has no BaseObject impl: " + PathOf(target));
        if (!target.activeInHierarchy) throw new ScratchFailure("fail", "target inactive: " + PathOf(target));

        // 렌더러 범위 중심, 위아래 1/4 지점, 위치 순으로 시도
        Renderer[] renderers = targetImpl.gameObject.GetComponentsInChildren<Renderer>();
        List<Vector3> candidates = new List<Vector3>();
        if (renderers.Length > 0)
        {
            Bounds bounds = renderers[0].bounds;
            foreach (Renderer renderer in renderers) bounds.Encapsulate(renderer.bounds);
            candidates.Add(bounds.center);
            candidates.Add(bounds.center + Vector3.up * bounds.extents.y * 0.5f);
            candidates.Add(bounds.center - Vector3.up * bounds.extents.y * 0.5f);
        }
        candidates.Add(targetImpl.transform.position + Vector3.up);

        Vector2 view = Handles.GetMainGameViewSize();
        string lastPicked = "none";
        foreach (Vector3 world in candidates)
        {
            Vector3 screen = camera.WorldToScreenPoint(world);
            if (screen.z <= 0 || screen.x < 0 || screen.y < 0 || screen.x >= view.x || screen.y >= view.y) continue;
            Shinzi.SZObject.BaseObjectImpl picked = ObjectPicker.Pick(camera.ScreenPointToRay(screen));
            if (picked != targetImpl) { lastPicked = picked != null ? PathOf(picked.gameObject) : "none"; continue; }

            Vector2 point = new Vector2(screen.x, screen.y);
            hit = TopUIHit(point);
            UnityEngine.EventSystems.EventSystem eventSystem = UnityEngine.EventSystems.EventSystem.current;
            Setup(eventSystem != null, "no EventSystem");
            var hits = new List<UnityEngine.EventSystems.RaycastResult>();
            eventSystem.RaycastAll(new UnityEngine.EventSystems.PointerEventData(eventSystem) { position = point }, hits);
            GameObject handler = hits.Count > 0 ? UnityEngine.EventSystems.ExecuteEvents.GetEventHandler<UnityEngine.EventSystems.IPointerDownHandler>(hits[0].gameObject) : null;
            if (handler == null || handler.GetComponent<UnityEngine.EventSystems.EventTrigger>() == null)
                throw new ScratchFailure("fail", "world tap blocked by UI " + hit + " at " + Fmt(point));
            return point;
        }
        throw new ScratchFailure("fail", "no screen point picks " + PathOf(target) + " (off screen or covered, picker chose " + lastPicked + ")");
    }

    private static IEnumerator PressKey(string keys, int holdFrames = 1)
    {
        string[] names = keys.Split('+');
        UnityEngine.InputSystem.Key[] parsed = new UnityEngine.InputSystem.Key[names.Length];
        for (int i = 0; i < names.Length; ++i)
            Setup(Enum.TryParse(names[i].Trim(), true, out parsed[i]) && parsed[i] != UnityEngine.InputSystem.Key.None, "unknown Key: " + names[i]);
        yield return PressKeys(parsed, holdFrames, keys);
    }

    // InputEX 바인딩 ID("BTN_MMO_SKILL1") 또는 "맵/액션". 플레이어가 바꾼 키 반영
    private static IEnumerator PressBinding(string binding, int holdFrames = 1)
    {
        UnityEngine.InputSystem.Key[] keys = ResolveBindingKeys(binding);
        yield return PressKeys(keys, holdFrames, binding + "=" + string.Join("+", keys.Select(k => k.ToString()).ToArray()));
    }

    private static IEnumerator PressKeys(UnityEngine.InputSystem.Key[] keys, int holdFrames, string label)
    {
        UnityEngine.InputSystem.Keyboard keyboard = UnityEngine.InputSystem.Keyboard.current;
        Setup(EditorApplication.isPlaying, "game input needs play mode (yield return EnterPlay())");
        Setup(keyboard != null, "no Keyboard device");
        BeginGameInput();
        UnityEngine.InputSystem.InputSystem.QueueStateEvent(keyboard, new UnityEngine.InputSystem.LowLevel.KeyboardState(keys));
        s_keysHeld = true;
        yield return Math.Max(1, holdFrames);
        UnityEngine.InputSystem.InputSystem.QueueStateEvent(keyboard, new UnityEngine.InputSystem.LowLevel.KeyboardState());
        s_keysHeld = false;
        yield return 2;
        Step("key " + label + " ok");
    }

    private static IEnumerator TypeText(string text)
    {
        UnityEngine.InputSystem.Keyboard keyboard = UnityEngine.InputSystem.Keyboard.current;
        Setup(EditorApplication.isPlaying, "game input needs play mode (yield return EnterPlay())");
        Setup(keyboard != null, "no Keyboard device");
        BeginGameInput();
        foreach (char character in text)
        {
            UnityEngine.InputSystem.InputSystem.QueueTextEvent(keyboard, character);
            yield return 1;
        }
        Step("type " + Clip(text, 40) + " ok");
    }

    private static UnityEngine.InputSystem.Key[] ResolveBindingKeys(string binding)
    {
        UnityEngine.InputSystem.Keyboard keyboard = UnityEngine.InputSystem.Keyboard.current;
        Setup(keyboard != null, "no Keyboard device");
        UnityEngine.InputSystem.InputAction action;
        bool found = binding.Contains("/") ? Shinzi.InputEX.TryGetAction(binding, out action) : Shinzi.InputEX.TryGetBindingAction(binding, out action);
        Setup(found, "binding not found: " + binding);

        // composite 는 구성 키를 모두 함께 누르는 modifier 계열만. 2DVector 등은 동시에 누르면 값이 상쇄되므로 건너뜀
        var bindings = action.bindings;
        string skipped = null;
        for (int i = 0; i < bindings.Count; ++i)
        {
            if (bindings[i].isPartOfComposite) continue;
            List<UnityEngine.InputSystem.Key> keys = new List<UnityEngine.InputSystem.Key>();
            bool keyboardOnly = true;
            if (bindings[i].isComposite)
            {
                string composite = bindings[i].GetNameOfComposite() ?? string.Empty;
                if (!new[] { "OneModifier", "TwoModifiers", "ButtonWithOneModifier", "ButtonWithTwoModifiers" }.Contains(composite, StringComparer.OrdinalIgnoreCase)) { skipped = composite; continue; }
                for (int j = i + 1; j < bindings.Count && bindings[j].isPartOfComposite; ++j)
                {
                    var part = UnityEngine.InputSystem.InputControlPath.TryFindControl(keyboard, bindings[j].effectivePath) as UnityEngine.InputSystem.Controls.KeyControl;
                    if (part == null) { keyboardOnly = false; break; }
                    keys.Add(part.keyCode);
                }
            }
            else
            {
                var control = UnityEngine.InputSystem.InputControlPath.TryFindControl(keyboard, bindings[i].effectivePath) as UnityEngine.InputSystem.Controls.KeyControl;
                if (control == null) keyboardOnly = false;
                else keys.Add(control.keyCode);
            }
            if (keyboardOnly && keys.Count > 0) return keys.ToArray();
        }
        throw new ScratchFailure("invalid_setup", "no keyboard binding for " + binding + (skipped != null ? " (unsupported composite " + skipped + ", use PressKey)" : string.Empty));
    }

    // 에디터 포커스와 관계없이 주입 입력이 게임 뷰로 가도록 실행 동안만 설정 변경
    private static void BeginGameInput()
    {
        if (s_usedGameInput) return;
        UnityEngine.InputSystem.InputSettings settings = UnityEngine.InputSystem.InputSystem.settings;
        s_savedEditorBehavior = settings.editorInputBehaviorInPlayMode;
        s_savedBackground = settings.backgroundBehavior;
        settings.editorInputBehaviorInPlayMode = UnityEngine.InputSystem.InputSettings.EditorInputBehaviorInPlayMode.AllDeviceInputAlwaysGoesToGameView;
        settings.backgroundBehavior = UnityEngine.InputSystem.InputSettings.BackgroundBehavior.IgnoreFocus;
        s_usedGameInput = true;
    }

    private static void QueueMouse(Vector2 point, string button)
    {
        UnityEngine.InputSystem.Mouse mouse = UnityEngine.InputSystem.Mouse.current;
        Setup(mouse != null, "no Mouse device");
        BeginGameInput();
        var state = new UnityEngine.InputSystem.LowLevel.MouseState { position = point };
        if (button != null) state = state.WithButton(ParseButton(button), true);
        UnityEngine.InputSystem.InputSystem.QueueStateEvent(mouse, state);
        s_pointer = point;
        s_hasPointer = true;
    }

    // Left 0·Right 1·Middle 2 라 IMGUI Event.button 값으로도 씀
    private static UnityEngine.InputSystem.LowLevel.MouseButton ParseButton(string button)
    {
        if (button == "right") return UnityEngine.InputSystem.LowLevel.MouseButton.Right;
        if (button == "middle") return UnityEngine.InputSystem.LowLevel.MouseButton.Middle;
        return UnityEngine.InputSystem.LowLevel.MouseButton.Left;
    }

    private static void NoteRealMouse(Vector2 injected)
    {
        UnityEngine.InputSystem.Mouse mouse = UnityEngine.InputSystem.Mouse.current;
        if (mouse == null) return;
        Vector2 now = mouse.position.ReadValue();
        if ((now - injected).sqrMagnitude > 4f) Note("real mouse moved during input (pointer " + Fmt(now) + ")");
    }

    private static Vector2 ResolveUIPoint(string path, out string hit)
    {
        Setup(EditorApplication.isPlaying, "game input needs play mode (yield return EnterPlay())");
        UnityEngine.EventSystems.EventSystem eventSystem = UnityEngine.EventSystems.EventSystem.current;
        Setup(eventSystem != null, "no EventSystem");
        Setup(eventSystem.currentInputModule is UnityEngine.InputSystem.UI.InputSystemUIInputModule,
            "UI input module is " + (eventSystem.currentInputModule != null ? eventSystem.currentInputModule.GetType().Name : "null") + ", injected input needs InputSystemUIInputModule");

        GameObject target = Find(path);
        Setup(target != null, "target not found: " + path);
        string full = PathOf(target);
        if (!target.activeInHierarchy) throw new ScratchFailure("fail", "target inactive: " + full);
        RectTransform rect = target.transform as RectTransform;
        Canvas canvas = target.GetComponentInParent<Canvas>();
        Setup(rect != null && canvas != null, "target is not UI: " + full + " (world click: ClickScreen)");

        Canvas root = canvas.rootCanvas;
        Camera camera = root.renderMode == RenderMode.ScreenSpaceOverlay ? null : root.worldCamera;
        Vector2 point = RectTransformUtility.WorldToScreenPoint(camera, rect.TransformPoint(rect.rect.center));
        Vector2 view = Handles.GetMainGameViewSize();
        if (point.x < 0 || point.y < 0 || point.x >= view.x || point.y >= view.y)
            throw new ScratchFailure("fail", "target " + full + " at " + Fmt(point) + " outside game view " + Fmt(view));

        var pointerData = new UnityEngine.EventSystems.PointerEventData(eventSystem) { position = point };
        var hits = new List<UnityEngine.EventSystems.RaycastResult>();
        eventSystem.RaycastAll(pointerData, hits);
        GameObject top = hits.Count > 0 ? hits[0].gameObject : null;
        hit = top != null ? PathOf(top) : "none";
        if (top == null) throw new ScratchFailure("fail", "nothing hit at " + full);

        // 맨 위 hit 가 대상 안이거나, 이벤트를 받는 조상이 대상 안이어야 함
        GameObject handler = UnityEngine.EventSystems.ExecuteEvents.GetEventHandler<UnityEngine.EventSystems.IPointerClickHandler>(top)
            ?? UnityEngine.EventSystems.ExecuteEvents.GetEventHandler<UnityEngine.EventSystems.IPointerDownHandler>(top);
        bool topInTarget = top == target || top.transform.IsChildOf(target.transform);
        bool handlerInTarget = handler != null && (handler == target || handler.transform.IsChildOf(target.transform));
        if (handler == null || !(topInTarget || handlerInTarget))
            throw new ScratchFailure("fail", "blocked by " + hit + (handler != null ? " (handler " + PathOf(handler) + ")" : string.Empty));

        UnityEngine.UI.Selectable selectable = handler.GetComponent<UnityEngine.UI.Selectable>();
        if (selectable != null && !selectable.IsInteractable()) throw new ScratchFailure("fail", "not interactable: " + PathOf(handler));
        return point;
    }

    private static string TopUIHit(Vector2 point)
    {
        UnityEngine.EventSystems.EventSystem eventSystem = UnityEngine.EventSystems.EventSystem.current;
        if (eventSystem == null) return "none";
        var hits = new List<UnityEngine.EventSystems.RaycastResult>();
        eventSystem.RaycastAll(new UnityEngine.EventSystems.PointerEventData(eventSystem) { position = point }, hits);
        return hits.Count > 0 ? PathOf(hits[0].gameObject) : "none";
    }

    // ── 게임 오브젝트 ──────────────────────────────────────────────────────

    // 비활성 포함. 경로 전체 또는 끝부분 일치
    private static GameObject Find(string path)
    {
        GameObject found = GameObject.Find(path);
        if (found != null) return found;
        string trimmed = path.TrimStart('/');
        foreach (Transform transform in Resources.FindObjectsOfTypeAll<Transform>())
        {
            if (!transform.gameObject.scene.IsValid() || EditorUtility.IsPersistent(transform)) continue;
            string full = PathOf(transform.gameObject);
            if (full == trimmed || full.EndsWith("/" + trimmed, StringComparison.Ordinal)) return transform.gameObject;
        }
        return null;
    }

    private static string PathOf(GameObject target)
    {
        if (target == null) return "null";
        string path = target.name;
        for (Transform parent = target.transform.parent; parent != null; parent = parent.parent) path = parent.name + "/" + path;
        return path;
    }

    private static string TextOf(GameObject target)
    {
        if (target == null) return null;
        TMPro.TMP_Text tmp = target.GetComponentInChildren<TMPro.TMP_Text>(true);
        if (tmp != null) return tmp.text;
        UnityEngine.UI.Text legacy = target.GetComponentInChildren<UnityEngine.UI.Text>(true);
        return legacy != null ? legacy.text : null;
    }

    // 누를 수 있는 UI(interactable Selectable·EventTrigger) 경로를 values.targets 에 최대 40개
    private static void ListTargets(string filter = null)
    {
        Setup(EditorApplication.isPlaying, "ListTargets needs play mode");
        List<GameObject> candidates = new List<GameObject>();
        foreach (UnityEngine.UI.Selectable selectable in UnityEngine.Object.FindObjectsByType<UnityEngine.UI.Selectable>(FindObjectsSortMode.None))
            if (selectable.IsInteractable()) candidates.Add(selectable.gameObject);
        foreach (UnityEngine.EventSystems.EventTrigger trigger in UnityEngine.Object.FindObjectsByType<UnityEngine.EventSystems.EventTrigger>(FindObjectsSortMode.None))
            candidates.Add(trigger.gameObject);

        List<string> lines = new List<string>();
        foreach (GameObject candidate in candidates)
        {
            string path = PathOf(candidate);
            string text = TextOf(candidate);
            if (!string.IsNullOrEmpty(filter) && path.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0 && (text == null || text.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0)) continue;
            lines.Add(string.IsNullOrEmpty(text) ? path : path + " \"" + Clip(text, 30) + "\"");
        }
        Report("targets", lines.Count + " found: " + string.Join(" | ", FirstItems(lines, 40)));
    }

    // ── 에디터 툴 입력 (EditorWindow.SendEvent, UI Toolkit·IMGUIContainer 공통) ──

    private static IEnumerator OpenWindow(string typeName, int width = 0, int height = 0)
    {
        Type type = TypeCache.GetTypesDerivedFrom<EditorWindow>().FirstOrDefault(t => t.Name == typeName || t.FullName == typeName);
        Setup(type != null, "EditorWindow type not found: " + typeName);
        EditorWindow window = EditorWindow.GetWindow(type);
        if (width > 0 && height > 0) window.position = new Rect(window.position.x, window.position.y, width, height);
        window.Focus();
        // 레이아웃이 잡힐 때까지 대기
        yield return 5;
        Step("open " + typeName + " ok");
    }

    private static EditorWindow Window(string typeName)
    {
        return Resources.FindObjectsOfTypeAll<EditorWindow>().FirstOrDefault(w => w.GetType().Name == typeName || w.GetType().FullName == typeName);
    }

    // 질의: 요소 이름 또는 ".클래스" 를 공백으로 이어 내려감, 끝의 [n] 은 n번째
    private static UnityEngine.UIElements.VisualElement Element(string typeName, string query)
    {
        EditorWindow window = Window(typeName);
        if (window == null) return null;
        UnityEngine.UIElements.VisualElement current = window.rootVisualElement;
        if (string.IsNullOrEmpty(query)) return current;
        foreach (string rawToken in query.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries))
        {
            string token = rawToken;
            int index = 0;
            System.Text.RegularExpressions.Match match = System.Text.RegularExpressions.Regex.Match(token, @"^(.*)\[(\d+)\]$");
            if (match.Success) { token = match.Groups[1].Value; index = int.Parse(match.Groups[2].Value); }
            List<UnityEngine.UIElements.VisualElement> list = token.StartsWith(".")
                ? UnityEngine.UIElements.UQueryExtensions.Query(current, null, token.Substring(1)).ToList()
                : UnityEngine.UIElements.UQueryExtensions.Query(current, token.TrimStart('#'), (string)null).ToList();
            list.Remove(current);
            if (index >= list.Count) return null;
            current = list[index];
        }
        return current;
    }

    private static bool IsVisible(UnityEngine.UIElements.VisualElement element)
    {
        if (element == null || element.panel == null || element.worldBound.width <= 0 || element.worldBound.height <= 0) return false;
        for (UnityEngine.UIElements.VisualElement e = element; e != null; e = e.parent)
            if (e.resolvedStyle.display == UnityEngine.UIElements.DisplayStyle.None || !e.visible) return false;
        return true;
    }

    private static string TextOf(UnityEngine.UIElements.VisualElement element)
    {
        if (element == null) return null;
        var field = element as UnityEngine.UIElements.INotifyValueChanged<string>;
        if (field != null) return field.value;
        var text = element as UnityEngine.UIElements.TextElement ?? UnityEngine.UIElements.UQueryExtensions.Q<UnityEngine.UIElements.TextElement>(element, null, (string)null);
        return text != null ? text.text : null;
    }

    private static string Describe(UnityEngine.UIElements.VisualElement element)
    {
        if (element == null) return "none";
        return element.GetType().Name + (string.IsNullOrEmpty(element.name) ? string.Empty : "#" + element.name);
    }

    private static Vector2 ResolveElementPoint(string typeName, string query, float offsetX, float offsetY, out EditorWindow window, out string hit)
    {
        window = Window(typeName);
        Setup(window != null, "window not open: " + typeName + " (yield return OpenWindow(...))");
        UnityEngine.UIElements.VisualElement element = Element(typeName, query);
        Setup(element != null, "element not found: " + query);
        if (!IsVisible(element)) throw new ScratchFailure("fail", "element hidden or zero size: " + query);
        if (!element.enabledInHierarchy) throw new ScratchFailure("fail", "element disabled: " + query);

        Rect bound = element.worldBound;
        Vector2 point = offsetX >= 0 && offsetY >= 0 ? bound.position + new Vector2(offsetX, offsetY) : bound.center;
        Setup(bound.Contains(point), "offset " + Fmt(point - bound.position) + " outside element " + query);
        UnityEngine.UIElements.VisualElement picked = element.panel.Pick(point);
        hit = Describe(picked);
        if (picked == null || !(picked == element || element.Contains(picked))) throw new ScratchFailure("fail", "blocked by " + hit + " at " + query);
        return point;
    }

    // offset 은 요소 좌상단 기준(생략하면 가운데). IMGUI 로 그리는 영역은 offset 으로 지점 지정
    private static IEnumerator ClickElement(string typeName, string query, float offsetX = -1, float offsetY = -1, string button = "left", int holdFrames = 1)
    {
        EditorWindow window;
        string hit;
        Vector2 point = ResolveElementPoint(typeName, query, offsetX, offsetY, out window, out hit);
        window.SendEvent(new Event { type = EventType.MouseMove, mousePosition = point });
        yield return 1;
        // 호버로 레이아웃·팝업이 바뀌었을 수 있어 누르기 직전에 다시 확인
        EditorWindow windowAgain;
        Vector2 again = ResolveElementPoint(typeName, query, offsetX, offsetY, out windowAgain, out hit);
        if (windowAgain != window || (again - point).sqrMagnitude > 1f) throw new ScratchFailure("fail", "element moved after hover: " + query);
        int buttonIndex = (int)ParseButton(button);
        window.SendEvent(new Event { type = EventType.MouseDown, mousePosition = point, button = buttonIndex, clickCount = 1 });
        s_heldMouseWindow = window;
        s_heldMousePoint = point;
        s_heldMouseButton = buttonIndex;
        yield return Math.Max(1, holdFrames);
        window.SendEvent(new Event { type = EventType.MouseUp, mousePosition = point, button = buttonIndex, clickCount = 1 });
        s_heldMouseWindow = null;
        yield return 2;
        Step("click " + typeName + " " + query + " @" + Fmt(point) + " hit=" + hit + " ok");
    }

    // key 는 Event.KeyboardEvent 문법("^s", "return", "a")
    private static IEnumerator EditorKey(string typeName, string key, string query = null)
    {
        EditorWindow window = FocusEditorTarget(typeName, query);
        Event down = Event.KeyboardEvent(key);
        window.SendEvent(down);
        yield return 1;
        window.SendEvent(new Event(down) { type = EventType.KeyUp });
        yield return 2;
        Step("editor key " + key + " " + typeName + (query != null ? " " + query : string.Empty) + " ok");
    }

    private static IEnumerator EditorType(string typeName, string text, string query = null)
    {
        EditorWindow window = FocusEditorTarget(typeName, query);
        yield return 1;
        foreach (char character in text)
        {
            window.SendEvent(new Event { type = EventType.KeyDown, character = character });
            yield return 1;
        }
        Step("editor type " + Clip(text, 40) + " ok");
    }

    private static EditorWindow FocusEditorTarget(string typeName, string query)
    {
        EditorWindow window = Window(typeName);
        Setup(window != null, "window not open: " + typeName + " (yield return OpenWindow(...))");
        window.Focus();
        if (string.IsNullOrEmpty(query)) return window;
        UnityEngine.UIElements.VisualElement element = Element(typeName, query);
        Setup(element != null, "element not found: " + query);
        if (!IsVisible(element) || !element.enabledInHierarchy) throw new ScratchFailure("fail", "element hidden or disabled: " + query);
        element.Focus();
        return window;
    }

    // 이름 있는 포커스 가능 요소·IMGUIContainer 를 values.elements 에 최대 40개
    private static void ListElements(string typeName, string filter = null)
    {
        EditorWindow window = Window(typeName);
        Setup(window != null, "window not open: " + typeName);
        List<string> lines = new List<string>();
        foreach (UnityEngine.UIElements.VisualElement element in UnityEngine.UIElements.UQueryExtensions.Query<UnityEngine.UIElements.VisualElement>(window.rootVisualElement, null, (string)null).ToList())
        {
            if (string.IsNullOrEmpty(element.name) || !(element.focusable || element is UnityEngine.UIElements.IMGUIContainer)) continue;
            if (!string.IsNullOrEmpty(filter) && element.name.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0) continue;
            string text = TextOf(element);
            lines.Add(Describe(element) + (string.IsNullOrEmpty(text) ? string.Empty : " \"" + Clip(text, 30) + "\"") + (IsVisible(element) && element.enabledInHierarchy ? string.Empty : " (unusable)"));
        }
        Report("elements", lines.Count + " found: " + string.Join(" | ", FirstItems(lines, 40)));
    }

    // ── 문자열 ──────────────────────────────────────────────────────────────

    private static string Fmt(Vector2 point)
    {
        return Mathf.RoundToInt(point.x) + "," + Mathf.RoundToInt(point.y);
    }

    // 프로젝트에 List 용 void Take 확장 메서드가 있어 Linq Take 대신 씀
    private static string[] FirstItems(List<string> items, int max)
    {
        return items.GetRange(0, Math.Min(max, items.Count)).ToArray();
    }

    private static string Clip(string text, int max)
    {
        if (string.IsNullOrEmpty(text) || text.Length <= max) return text ?? string.Empty;
        return text.Substring(0, max) + "...";
    }

    private static string Esc(string text)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;
        return text.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n").Replace("\t", "\\t");
    }

    private static void AppendArray(System.Text.StringBuilder json, string name, List<string> items)
    {
        if (items.Count == 0) return;
        json.Append(",\"").Append(name).Append("\":[");
        for (int i = 0; i < items.Count; ++i)
        {
            if (i > 0) json.Append(',');
            json.Append('"').Append(Esc(items[i])).Append('"');
        }
        json.Append(']');
    }
}
#endif
