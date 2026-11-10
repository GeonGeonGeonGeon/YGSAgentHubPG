#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// AgentHub 배치모드 도우미. AgentHubPG 의 server/unity-batch.js 가 복사해 둠 (git 제외, 직접 고치지 말 것)
// 허브가 -batchmode -executeMethod AgentHubBatchHost.Start -agenthubBatch <폴더> 로 띄웠을 때만 동작:
// McpBridge 시작, 시작 씬 열기, 중지 요청 처리, 미리보기를 보는 쪽이 있을 때 화면을 JPEG 로 저장
[InitializeOnLoad]
public static class AgentHubBatchHost
{
    private const double TickInterval = 0.33;
    private const double ViewerTimeoutSeconds = 5.0;
    private const int FrameWidth = 640;
    private const int FrameHeight = 360;

    private static readonly string s_dir;
    private static double s_nextTick;

    private struct OverlayCanvas
    {
        public Canvas canvas;
        public Camera worldCamera;
        public float planeDistance;
    }

    static AgentHubBatchHost()
    {
        if (!Application.isBatchMode) return;
        s_dir = ArgValue("-agenthubBatch");
        if (string.IsNullOrEmpty(s_dir)) return;
        // 도메인 리로드(즉석 실행 컴파일)마다 다시 붙음. McpBridge 는 SessionState 로 스스로 다시 시작함
        EditorApplication.update += Tick;
    }

    // -executeMethod 진입점. -quit 없이 띄우므로 끝난 뒤에도 에디터가 계속 실행됨
    public static void Start()
    {
        if (string.IsNullOrEmpty(s_dir))
        {
            Debug.LogError("[AgentHubBatch] -agenthubBatch 인자가 없어 아무것도 하지 않습니다");
            return;
        }
        OpenStartScene();
        EnableBridge();
        WriteText("ready", DateTime.Now.ToString("o"));
    }

    private static void EnableBridge()
    {
        foreach (Assembly assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            Type type = assembly.GetType("UnityMcpBridge");
            MethodInfo method = type?.GetMethod("EnableBridgeForSession", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public);
            if (method == null) continue;
            method.Invoke(null, null);
            return;
        }
        Debug.LogError("[AgentHubBatch] UnityMcpBridge.EnableBridgeForSession 을 찾지 못해 브리지를 시작하지 못했습니다");
    }

    // -agenthubScene 경로, 없으면 열린 씬이 없을 때 빌드 설정의 첫 씬
    private static void OpenStartScene()
    {
        string scene = ArgValue("-agenthubScene");
        if (string.IsNullOrEmpty(scene))
        {
            if (!string.IsNullOrEmpty(EditorSceneManager.GetActiveScene().path)) return;
            foreach (EditorBuildSettingsScene entry in EditorBuildSettings.scenes)
            {
                if (entry.enabled && File.Exists(entry.path)) { scene = entry.path; break; }
            }
        }
        if (string.IsNullOrEmpty(scene)) return;
        try
        {
            EditorSceneManager.OpenScene(scene, OpenSceneMode.Single);
            Debug.Log("[AgentHubBatch] 씬 열기: " + scene);
        }
        catch (Exception ex)
        {
            Debug.LogWarning("[AgentHubBatch] 씬을 열지 못했습니다 (" + scene + "): " + ex.Message);
        }
    }

    private static void Tick()
    {
        double now = EditorApplication.timeSinceStartup;
        if (now < s_nextTick) return;
        s_nextTick = now + TickInterval;

        string stopPath = Path.Combine(s_dir, "stop");
        if (File.Exists(stopPath))
        {
            try { File.Delete(stopPath); } catch { }
            Debug.Log("[AgentHubBatch] 중지 요청을 받아 종료합니다");
            EditorApplication.Exit(0);
            return;
        }

        if (EditorApplication.isCompiling || EditorApplication.isUpdating || !ViewerWaiting()) return;
        try
        {
            CaptureFrame();
        }
        catch (Exception ex)
        {
            WriteText("frame-error", ex.Message);
            s_nextTick = now + 5;
        }
    }

    // 허브가 미리보기를 요청할 때마다 view 파일 시각을 갱신함. 최근 요청이 없으면 캡처하지 않음
    private static bool ViewerWaiting()
    {
        string path = Path.Combine(s_dir, "view");
        return File.Exists(path) && (DateTime.UtcNow - File.GetLastWriteTimeUtc(path)).TotalSeconds < ViewerTimeoutSeconds;
    }

    private static Camera PickCamera()
    {
        Camera main = Camera.main;
        if (main != null && main.isActiveAndEnabled && main.targetTexture == null) return main;
        Camera picked = null;
        foreach (Camera candidate in Camera.allCameras)
        {
            if (candidate.targetTexture == null && (picked == null || candidate.depth < picked.depth)) picked = candidate;
        }
        return picked;
    }

    private static void CaptureFrame()
    {
        Camera cam = PickCamera();
        if (cam == null) return;

        List<OverlayCanvas> overlays = new List<OverlayCanvas>();
        RenderTexture previousTarget = cam.targetTexture;
        RenderTexture previousActive = RenderTexture.active;
        RenderTexture rt = RenderTexture.GetTemporary(FrameWidth, FrameHeight, 24);
        Texture2D texture = null;
        try
        {
            // 화면에 바로 그리는 UI(Overlay)는 카메라 렌더에 찍히지 않아 캡처하는 동안만 Camera 모드로 바꿈
            foreach (Canvas canvas in UnityEngine.Object.FindObjectsOfType<Canvas>())
            {
                if (!canvas.isRootCanvas || canvas.renderMode != RenderMode.ScreenSpaceOverlay) continue;
                overlays.Add(new OverlayCanvas { canvas = canvas, worldCamera = canvas.worldCamera, planeDistance = canvas.planeDistance });
                canvas.renderMode = RenderMode.ScreenSpaceCamera;
                canvas.worldCamera = cam;
                canvas.planeDistance = Mathf.Min(cam.nearClipPlane + 0.1f, cam.farClipPlane * 0.5f);
            }
            if (overlays.Count > 0) Canvas.ForceUpdateCanvases();

            cam.targetTexture = rt;
            cam.Render();
            RenderTexture.active = rt;
            texture = new Texture2D(FrameWidth, FrameHeight, TextureFormat.RGB24, false);
            texture.ReadPixels(new Rect(0, 0, FrameWidth, FrameHeight), 0, 0);
            texture.Apply();

            string path = Path.Combine(s_dir, "frame.jpg");
            string tmp = path + ".tmp";
            File.WriteAllBytes(tmp, texture.EncodeToJPG(70));
            if (File.Exists(path)) File.Replace(tmp, path, null);
            else File.Move(tmp, path);
        }
        finally
        {
            foreach (OverlayCanvas overlay in overlays)
            {
                if (overlay.canvas == null) continue;
                overlay.canvas.renderMode = RenderMode.ScreenSpaceOverlay;
                overlay.canvas.worldCamera = overlay.worldCamera;
                overlay.canvas.planeDistance = overlay.planeDistance;
            }
            cam.targetTexture = previousTarget;
            RenderTexture.active = previousActive;
            RenderTexture.ReleaseTemporary(rt);
            if (texture != null) UnityEngine.Object.DestroyImmediate(texture);
        }
    }

    private static void WriteText(string name, string text)
    {
        try
        {
            Directory.CreateDirectory(s_dir);
            File.WriteAllText(Path.Combine(s_dir, name), text);
        }
        catch { }
    }

    private static string ArgValue(string name)
    {
        string[] args = Environment.GetCommandLineArgs();
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
        }
        return null;
    }
}
#endif
