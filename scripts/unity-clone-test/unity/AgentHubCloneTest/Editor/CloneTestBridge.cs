using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using UnityEditor;
using UnityEditor.Compilation;
using UnityEditor.TestTools.TestRunner.Api;
using UnityEngine;

namespace AgentHub.CloneTest
{
    // ParrelSync 클론 에디터를 상주 테스트 실행기로 쓰는 파일 브리지
    // 클론 루트(.clone 표식 파일이 있는 폴더)의 CloneTest/requests/*.json 을 하나씩 처리하고 EditMode·PlayMode 테스트 실행
    // CloneTest/results/<id>.json·<id>.xml 에 결과 기록. 원본 에디터에서는 아무것도 하지 않음
    // AgentHubPG scripts/unity-clone-test 에서 관리. run.js 가 원본 Assets/AgentHubCloneTest 로 복사하고(git 은 .git/info/exclude 로 제외) 요청을 보냄
    [InitializeOnLoad]
    public static class CloneTestBridge
    {
        private const double POLL_INTERVAL = 1.0;
        private const double STATUS_INTERVAL = 5.0;
        // Refresh 직후에는 컴파일 시작이 한두 프레임 늦어 isCompiling 이 false 로 보일 수 있음
        private const double COMPILE_GRACE_SEC = 2.0;
        private const int DEFAULT_TIMEOUT_SEC = 900;
        private const int MAX_COMPILE_ERRORS = 50;

        private const string PHASE_COMPILE = "compile";
        private const string PHASE_TEST = "test";
        // 시간 초과로 취소한 실행이 끝나기를 기다리는 단계. 끝나기 전에 다음 요청을 받으면 두 실행이 겹침
        private const string PHASE_CANCEL = "cancel";
        private const double CANCEL_WAIT_SEC = 120;

        private const string PLATFORM_EDIT = "EditMode";
        private const string PLATFORM_PLAY = "PlayMode";

        private static readonly string _root;
        private static readonly string _baseDir;
        private static readonly string _requestsDir;
        private static readonly string _resultsDir;
        private static readonly string _statePath;
        private static readonly string _statusPath;

        private static Job _job;
        private static double _nextPoll;
        private static double _nextStatus;
        private static TestRunnerApi _api;

        public static bool IsPlayModeRunActive => _job is { platform: PLATFORM_PLAY } && (_job.phase == PHASE_TEST || _job.phase == PHASE_CANCEL);

        [Serializable]
        private class Request
        {
            public string id;
            public string type;
            public string filter;
            public string platform;
            public int timeoutSec;
        }

        [Serializable]
        private class Job
        {
            public string id;
            public string type;
            public string filter;
            public string platform;
            public int timeoutSec;
            public string phase;
            public long startedTicks;
            public long phaseStartedTicks;
            public double refreshSec;
            public bool forcedCompile;
            public string runGuid;
            public List<string> compileErrors = new();
        }

        [Serializable]
        private class Failure
        {
            public string name;
            public string message;
            public string stackTrace;
        }

        [Serializable]
        private class Result
        {
            // passed·failed·refreshed·compileError·noTests·timeout·error
            public string status;
            public string id;
            public string type;
            public string filter;
            public string platform;
            public string message;
            public int total;
            public int passed;
            public int failed;
            public int skipped;
            public double refreshSec;
            public double testSec;
            public double durationSec;
            public string[] compileErrors = Array.Empty<string>();
            public Failure[] failures = Array.Empty<Failure>();
            public string xmlPath;
            public string finishedAt;
        }

        [Serializable]
        private class Status
        {
            public string updatedAt;
            public long updatedAtUnixMs;
            public bool isCompiling;
            public bool isPlaying;
            public string processingId;
        }

        static CloneTestBridge()
        {
            _root = Path.GetDirectoryName(Application.dataPath);
            if (string.IsNullOrEmpty(_root) || !File.Exists(Path.Combine(_root, ".clone")))
                return;

            _baseDir = Path.Combine(_root, "CloneTest");
            _requestsDir = Path.Combine(_baseDir, "requests");
            _resultsDir = Path.Combine(_baseDir, "results");
            _statePath = Path.Combine(_baseDir, "state.json");
            _statusPath = Path.Combine(_baseDir, "status.json");
            Directory.CreateDirectory(_requestsDir);
            Directory.CreateDirectory(_resultsDir);

            _job = LoadJob();

            // TestRunnerApi 콜백은 도메인 리로드 때 사라지므로 로드마다 다시 등록
            _api = ScriptableObject.CreateInstance<TestRunnerApi>();
            _api.RegisterCallbacks(new Callbacks());

            CompilationPipeline.compilationStarted += OnCompilationStarted;
            CompilationPipeline.assemblyCompilationFinished += OnAssemblyCompilationFinished;
            AssemblyReloadEvents.beforeAssemblyReload += WriteStatus;
            EditorApplication.update += Update;
            WriteStatus();
        }

        private static void Update()
        {
            double now = EditorApplication.timeSinceStartup;
            if (now >= _nextStatus)
            {
                _nextStatus = now + STATUS_INTERVAL;
                WriteStatus();
            }

            if (now < _nextPoll)
                return;
            _nextPoll = now + POLL_INTERVAL;

            try
            {
                if (_job == null)
                    PickRequest();
                else
                    Advance();
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                if (_job != null)
                    Finish(new Result { status = "error", message = e.Message });
            }
        }

        private static void PickRequest()
        {
            if (EditorApplication.isCompiling || EditorApplication.isUpdating)
                return;

            string path = Directory.GetFiles(_requestsDir, "*.json").OrderBy(File.GetCreationTimeUtc).FirstOrDefault();
            if (path == null)
                return;

            string fileId = Path.GetFileNameWithoutExtension(path);
            Request request;
            try
            {
                request = JsonUtility.FromJson<Request>(File.ReadAllText(path));
            }
            catch (Exception e)
            {
                request = null;
                Debug.LogWarning($"[CloneTest] 요청 읽기 실패 {path}: {e.Message}");
            }
            File.Delete(path);

            long nowTicks = DateTime.UtcNow.Ticks;
            _job = new Job
            {
                id = string.IsNullOrEmpty(request?.id) ? fileId : request.id,
                type = request?.type ?? "",
                filter = request?.filter ?? "",
                platform = string.IsNullOrEmpty(request?.platform) ? PLATFORM_EDIT : request.platform,
                timeoutSec = request is { timeoutSec: > 0 } ? request.timeoutSec : DEFAULT_TIMEOUT_SEC,
                startedTicks = nowTicks,
                phaseStartedTicks = nowTicks,
                phase = PHASE_COMPILE,
            };

            if (request == null)
            {
                Finish(new Result { status = "error", message = "요청 JSON 을 읽지 못함" });
                return;
            }
            if (_job.type != "refresh" && _job.type != "test")
            {
                Finish(new Result { status = "error", message = $"알 수 없는 type '{_job.type}' (refresh|test)" });
                return;
            }
            if (_job.platform != PLATFORM_EDIT && _job.platform != PLATFORM_PLAY)
            {
                Finish(new Result { status = "error", message = $"알 수 없는 platform '{_job.platform}' ({PLATFORM_EDIT}|{PLATFORM_PLAY})" });
                return;
            }
            if (EditorApplication.isPlaying)
            {
                Finish(new Result { status = "error", message = "클론 에디터가 Play 중이라 실행할 수 없음" });
                return;
            }

            // Refresh 가 도메인 리로드를 부를 수 있어 상태를 먼저 파일에 저장
            SaveJob();
            WriteStatus();
            AssetDatabase.Refresh();
        }

        private static void Advance()
        {
            if (_job.phase == PHASE_CANCEL)
            {
                if (SecondsSince(_job.phaseStartedTicks) > CANCEL_WAIT_SEC)
                {
                    Debug.LogWarning($"[CloneTest] 취소한 테스트 실행 {_job.runGuid} 이 {CANCEL_WAIT_SEC}초 안에 끝나지 않아 다음 요청을 받음");
                    _job = null;
                    DeleteJob();
                    WriteStatus();
                }
                return;
            }

            if (SecondsSince(_job.startedTicks) > _job.timeoutSec)
            {
                Job timedOut = _job;
                bool testing = timedOut.phase == PHASE_TEST;
                if (testing)
                    TestRunnerApi.CancelTestRun(timedOut.runGuid);
                Finish(new Result { status = "timeout", message = $"{timedOut.timeoutSec}초 안에 끝나지 않음 (단계 {timedOut.phase})" });
                if (testing)
                {
                    timedOut.phase = PHASE_CANCEL;
                    timedOut.phaseStartedTicks = DateTime.UtcNow.Ticks;
                    _job = timedOut;
                    SaveJob();
                    WriteStatus();
                }
                return;
            }

            if (_job.phase != PHASE_COMPILE)
                return;
            if (EditorApplication.isCompiling || EditorApplication.isUpdating || SecondsSince(_job.phaseStartedTicks) < COMPILE_GRACE_SEC)
                return;

            // 바뀐 스크립트가 없으면 컴파일이 돌지 않아 이전 오류가 수집되지 않으므로 한 번 강제 컴파일
            if (EditorUtility.scriptCompilationFailed && _job.compileErrors.Count == 0 && !_job.forcedCompile)
            {
                _job.forcedCompile = true;
                _job.phaseStartedTicks = DateTime.UtcNow.Ticks;
                SaveJob();
                CompilationPipeline.RequestScriptCompilation();
                return;
            }

            _job.refreshSec = SecondsSince(_job.startedTicks);
            if (EditorUtility.scriptCompilationFailed || _job.compileErrors.Count > 0)
            {
                Finish(new Result { status = "compileError", message = "스크립트 컴파일 오류" });
                return;
            }
            if (_job.type == "refresh")
            {
                Finish(new Result { status = "refreshed" });
                return;
            }

            _job.phase = PHASE_TEST;
            _job.phaseStartedTicks = DateTime.UtcNow.Ticks;
            SaveJob();
            WriteStatus();

            // PlayMode 실행은 Play 진입·종료 때 도메인 리로드가 일어나므로 진행 상태는 state.json 으로 이어감
            // 테스트 러너가 Assets/InitTestScene<guid>.unity 를 저장하려 하면 ParrelSync 가 모달 창으로 막아 에디터가 멈춤
            // 실행 동안 이 에디터에서만 ParrelSync 차단을 끄고 SaveBlocker 가 대신 모든 저장을 막음 (에디터 안 실행에는 저장이 필요 없음)
            TestMode mode = TestMode.EditMode;
            if (_job.platform == PLATFORM_PLAY)
            {
                mode = TestMode.PlayMode;
                if (!SetParrelSyncBlockCache(false))
                {
                    Finish(new Result { status = "error", message = "ParrelSync BoolPreference.valueCache 를 찾지 못해 PlayMode 를 실행하지 않음 (ParrelSync 버전 확인)" });
                    return;
                }
            }
            var filters = new List<Filter>();
            if (string.IsNullOrEmpty(_job.filter))
            {
                filters.Add(new Filter { testMode = mode });
            }
            else
            {
                // groupNames 는 정규식, testNames 는 전체 이름 일치. 둘 중 하나에 맞으면 실행 (Filter 배열은 OR)
                // '!' 로 시작하면 그 정규식에 맞는 테스트를 뺀 나머지. testNames 에 넣으면 OR 로 전부 실행되므로 groupNames 만
                filters.Add(new Filter { testMode = mode, groupNames = new[] { _job.filter } });
                if (!_job.filter.StartsWith("!"))
                    filters.Add(new Filter { testMode = mode, testNames = new[] { _job.filter } });
            }
            _job.runGuid = _api.Execute(new ExecutionSettings(filters.ToArray()));
            SaveJob();
        }

        private static void OnCompilationStarted(object _)
        {
            if (_job?.phase != PHASE_COMPILE)
                return;
            _job.compileErrors.Clear();
            SaveJob();
        }

        private static void OnAssemblyCompilationFinished(string assembly, CompilerMessage[] messages)
        {
            if (_job?.phase != PHASE_COMPILE)
                return;
            foreach (CompilerMessage message in messages)
            {
                if (message.type != CompilerMessageType.Error || _job.compileErrors.Count >= MAX_COMPILE_ERRORS)
                    continue;
                string text = $"{message.file}({message.line}): {message.message}";
                if (!_job.compileErrors.Contains(text))
                    _job.compileErrors.Add(text);
            }
            SaveJob();
        }

        private class Callbacks : ICallbacks
        {
            public void RunStarted(ITestAdaptor testsToRun) { }
            public void TestStarted(ITestAdaptor test) { }
            public void TestFinished(ITestResultAdaptor result) { }

            public void RunFinished(ITestResultAdaptor result)
            {
                // 시간 초과로 취소한 실행은 결과를 이미 썼으므로 상태만 비우고 다음 요청을 받음
                if (_job?.phase == PHASE_CANCEL)
                {
                    _job = null;
                    DeleteJob();
                    WriteStatus();
                    return;
                }
                if (_job?.phase != PHASE_TEST)
                    return;
                try
                {
                    string xmlPath = Path.Combine(_resultsDir, _job.id + ".xml");
                    WriteAtomic(xmlPath, BuildXml(result));

                    var failures = new List<Failure>();
                    CollectFailures(result, failures);
                    int total = result.PassCount + result.FailCount + result.SkipCount + result.InconclusiveCount;
                    Finish(new Result
                    {
                        status = total == 0 ? "noTests" : result.FailCount > 0 ? "failed" : "passed",
                        message = total == 0 ? $"필터 '{_job.filter}' 에 맞는 {_job.platform} 테스트가 없음" : null,
                        total = total,
                        passed = result.PassCount,
                        failed = result.FailCount,
                        skipped = result.SkipCount + result.InconclusiveCount,
                        testSec = SecondsSince(_job.phaseStartedTicks),
                        failures = failures.ToArray(),
                        xmlPath = xmlPath.Replace('\\', '/'),
                    });
                }
                catch (Exception e)
                {
                    Debug.LogException(e);
                    Finish(new Result { status = "error", message = e.Message });
                }
            }
        }

        private static void CollectFailures(ITestResultAdaptor result, List<Failure> into)
        {
            if (result.HasChildren)
            {
                foreach (ITestResultAdaptor child in result.Children)
                    CollectFailures(child, into);
                return;
            }
            if (result.TestStatus != TestStatus.Failed)
                return;
            into.Add(new Failure { name = result.FullName, message = result.Message, stackTrace = result.StackTrace });
        }

        // Unity -runTests 의 -testResults 와 같은 test-run 루트로 감싼 NUnit3 XML
        private static string BuildXml(ITestResultAdaptor result)
        {
            int total = result.PassCount + result.FailCount + result.SkipCount + result.InconclusiveCount;
            string outcome = total == 0 ? "Passed" : result.FailCount > 0 ? "Failed" : "Passed";
            var sb = new StringBuilder();
            sb.Append("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n");
            sb.Append($"<test-run id=\"2\" testcasecount=\"{total}\" result=\"{outcome}\" total=\"{total}\" passed=\"{result.PassCount}\" failed=\"{result.FailCount}\" inconclusive=\"{result.InconclusiveCount}\" skipped=\"{result.SkipCount}\" duration=\"{result.Duration:0.###}\">\n");
            sb.Append(result.ToXml().OuterXml);
            sb.Append("\n</test-run>\n");
            return sb.ToString();
        }

        private static void Finish(Result result)
        {
            Job job = _job;
            _job = null;
            DeleteJob();
            if (job.platform == PLATFORM_PLAY)
                SetParrelSyncBlockCache(null);

            result.id = job.id;
            result.type = job.type;
            result.filter = job.filter;
            result.platform = job.platform;
            result.refreshSec = job.refreshSec;
            result.durationSec = SecondsSince(job.startedTicks);
            result.compileErrors = job.compileErrors.ToArray();
            result.finishedAt = DateTime.Now.ToString("o");
            try
            {
                WriteAtomic(Path.Combine(_resultsDir, job.id + ".json"), JsonUtility.ToJson(result, true));
            }
            catch (Exception e)
            {
                Debug.LogException(e);
            }
            WriteStatus();
        }

        private static void WriteStatus()
        {
            var status = new Status
            {
                updatedAt = DateTime.Now.ToString("o"),
                updatedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                isCompiling = EditorApplication.isCompiling,
                isPlaying = EditorApplication.isPlaying,
                processingId = _job?.id ?? "",
            };
            try
            {
                WriteAtomic(_statusPath, JsonUtility.ToJson(status, true));
            }
            catch (IOException)
            {
                // 실행 스크립트가 읽는 중이면 다음 주기에 다시 씀
            }
        }

        private static Job LoadJob()
        {
            if (!File.Exists(_statePath))
                return null;
            try
            {
                Job job = JsonUtility.FromJson<Job>(File.ReadAllText(_statePath));
                return string.IsNullOrEmpty(job?.id) ? null : job;
            }
            catch (Exception e)
            {
                Debug.LogWarning($"[CloneTest] 처리 중 요청 상태를 읽지 못함: {e.Message}");
                return null;
            }
        }

        private static void SaveJob()
        {
            if (_job != null)
                WriteAtomic(_statePath, JsonUtility.ToJson(_job));
        }

        private static void DeleteJob()
        {
            if (File.Exists(_statePath))
                File.Delete(_statePath);
        }

        private static void WriteAtomic(string path, string text)
        {
            string tmp = path + ".tmp";
            File.WriteAllText(tmp, text, new UTF8Encoding(false));
            if (File.Exists(path))
                File.Replace(tmp, path, null);
            else
                File.Move(tmp, path);
        }

        // ParrelSync 저장 차단 설정(AssetModPref)은 모든 에디터가 함께 쓰는 EditorPrefs 라 값은 그대로 두고 이 에디터의 캐시만 바꿈
        // 테스트 러너의 저장은 Play 진입 전에 일어나고, 진입 때 도메인 리로드로 캐시가 비워져 EditorPrefs 값으로 돌아감. null 은 다시 읽게 함
        private static readonly FieldInfo ParrelSyncPrefCache =
            typeof(ParrelSync.BoolPreference).GetField("valueCache", BindingFlags.NonPublic | BindingFlags.Instance);

        private static bool SetParrelSyncBlockCache(bool? value)
        {
            if (ParrelSyncPrefCache == null || ParrelSyncPrefCache.FieldType != typeof(bool?))
                return false;
            ParrelSyncPrefCache.SetValue(ParrelSync.Preferences.AssetModPref, value);
            return true;
        }

        private static double SecondsSince(long utcTicks)
            => (DateTime.UtcNow.Ticks - utcTicks) / (double)TimeSpan.TicksPerSecond;
    }

    // PlayMode 실행 동안 클론의 에셋 저장을 막음. 클론은 Assets 를 원본과 함께 쓰므로 저장하면 원본 프로젝트에 기록됨
    public class CloneTestSaveBlocker : AssetModificationProcessor
    {
        private static string[] OnWillSaveAssets(string[] paths)
        {
            if (!CloneTestBridge.IsPlayModeRunActive || paths.Length == 0)
                return paths;
            foreach (string path in paths)
                Debug.Log($"[CloneTest] PlayMode 실행 중이라 저장하지 않음: {path}");
            return Array.Empty<string>();
        }
    }
}
