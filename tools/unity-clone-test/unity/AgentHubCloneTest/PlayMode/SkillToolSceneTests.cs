#if UNITY_EDITOR
using System;
using System.Collections;
using System.IO;
using System.Linq;
using System.Reflection;
using NUnit.Framework;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;
using UnityEngine.UIElements;

namespace AgentHub.CloneTest
{
    // 스킬툴(SkillTool 창)로 스킬테스트씬에 아무 캐릭터나 생성하고 스킬 하나를 써 보는 확인
    // 스킬툴의 '다시 재생'(스킬 행 더블클릭과 같은 경로: 캐릭터 생성 → SkillFactory.CreateSkill → SetCurrentSkill)을 그대로 탄다
    // 게임·툴 코드는 Assembly-CSharp(-Editor) 라 참조할 수 없어 리플렉션으로 호출
    // 오래 걸리고 툴 창을 열어 기본 자동 확인에서는 빼고, 이름을 지정했을 때만 실행
    //   node tools/unity-clone-test/run.js --no-edit --play AgentHub.CloneTest.SkillToolSceneTests.SummonAnyCharacterAndUseSkill
    // 고른 캐릭터·스킬은 <클론>/CloneTest/skilltool-last.txt 에 남김
    public class SkillToolSceneTests
    {
        private const string TEST_SCENE = "Assets/Tools/SkillTool/Editor/SkillTestScene.unity";
        private const float END_GRACE_SECONDS = 10f;
        private const BindingFlags ANY = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

        [UnityTest, Explicit("스킬툴 창을 열어 스킬을 재생하므로 이름을 지정했을 때만 실행")]
        public IEnumerator SummonAnyCharacterAndUseSkill()
        {
            // 이전 실행의 성공 기록이 남지 않도록 먼저 덮어씀. 실패로 끝나면 TearDown 이 마지막 단계와 실패를 씀
            lastSummary_ = "캐릭터·스킬 고르기 전";
            WriteSummary(lastSummary_ + "\n결과: 실행 중");

            var toolType = AppDomain.CurrentDomain.GetAssemblies()
                .Select(assembly => assembly.GetType("SkillTool"))
                .FirstOrDefault(type => type != null && typeof(EditorWindow).IsAssignableFrom(type));
            Assert.IsNotNull(toolType, "SkillTool 창 타입을 찾지 못함");

            // 씬 시작·창 초기화(테이블·프리팹 로드)의 기존 오류는 실패로 치지 않고 요약에만 남김. 캐릭터 생성·스킬 사용부터는 엄격히 확인
            // 정리(구독 해제·오류 무시 해제·창 닫기)는 어느 경로로 실패해도 도는 TearDown 에서
            var startupErrors = new System.Collections.Generic.List<string>();
            collectStartupError_ = (message, _, type) =>
            {
                if (type == LogType.Error || type == LogType.Exception)
                    startupErrors.Add(message.Split('\n')[0]);
            };
            LogAssert.ignoreFailingMessages = true;
            Application.logMessageReceived += collectStartupError_;
            yield return EditorSceneManager.LoadSceneAsyncInPlayMode(TEST_SCENE, new LoadSceneParameters(LoadSceneMode.Single));
            // SkillTestSceneManager.Start(싱글톤·테스트맵 준비)가 돌 때까지
            yield return WaitUntil(() => GameObject.Find("SceneManager") != null, 10f, "테스트씬의 SceneManager 가 생기지 않음");
            yield return new WaitForSeconds(1f);

            openedTool_ = Resources.FindObjectsOfTypeAll(toolType).Length == 0;
            var tool = EditorWindow.GetWindow(toolType);
            tool_ = tool;
            {
                // 창 초기화(캐릭터 목록·프리팹 로드)의 기존 오류도 씬 시작과 같이 기록만
                yield return WaitUntil(() => Field(tool, "skillTableDataView_") != null, 10f, "스킬툴 창이 초기화되지 않음");
                Application.logMessageReceived -= collectStartupError_;
                LogAssert.ignoreFailingMessages = false;

                // 스킬 이벤트 모드여야 중앙 목록이 스킬 테이블
                var modeTypeEnum = toolType.Assembly.GetType("SkillToolEditModeType");
                var skillEventMode = Enum.Parse(modeTypeEnum, "SkillEvent");
                if (!Equals(Property(tool, "CurrentEditModeType"), skillEventMode))
                    Invoke(tool, "ChangeEditMode", skillEventMode);

                // 창에서 지금 고른 게임 모드·종류의 캐릭터 중 프리팹과 액티브 스킬이 있는 첫 캐릭터
                // (게임 모드·종류는 EditorPrefs 에 저장돼 원본 에디터와 공유되므로 바꾸지 않음)
                var gameMode = Field(tool, "currentGameMode_");
                var entityType = Field(tool, "currentEntityType_");
                var key = Activator.CreateInstance(typeof(ValueTuple<,>).MakeGenericType(gameMode.GetType(), entityType.GetType()), gameMode, entityType);
                var entityMap = (IDictionary)Field(tool, "entityDataMap_");
                var entities = entityMap.Contains(key) ? entityMap[key] as IList : null;
                Assert.IsTrue(entities is { Count: > 0 }, $"스킬툴 목록이 비어 있음: {gameMode}·{entityType}");

                var skillList = (ListView)Field(tool, "skillTableDataView_");
                object entity = null;
                foreach (var candidate in entities)
                {
                    if (Property(candidate, "PrefabObject") as GameObject == null)
                        continue;
                    Invoke(tool, "LoadEntity", candidate);
                    if (skillList.itemsSource is { Count: > 0 })
                    {
                        entity = candidate;
                        break;
                    }
                }
                Assert.IsNotNull(entity, $"프리팹과 액티브 스킬이 있는 캐릭터가 없음: {gameMode}·{entityType} (스킬 검색어가 걸려 있는지 확인)");

                // 행 선택 → 스킬 이벤트·최대 시간 로드(OnSkillTableSelect), 다시 재생 → 캐릭터 생성 후 스킬 적용
                skillList.SetSelection(0);
                var skillRow = skillList.selectedItem;
                Assert.IsNotNull(skillRow, "스킬 행을 선택하지 못함");
                yield return null;
                Invoke(tool, "ReplaySelectedSkill");

                var testObject = Field(tool, "testObject_");
                Assert.IsNotNull(testObject, "캐릭터가 생성되지 않음");
                var controller = SkillController(testObject);
                Assert.IsNotNull(controller, "캐릭터의 SkillController 를 찾지 못함");

                // 스킬툴 최대 시간은 ms 단위 (SetCurrentSkill 이 0.001 을 곱해 skillDuration_ 에 넣음)
                float durationSec = (float)Field(controller, "skillDuration_");
                string summary = $"{gameMode}·{entityType} 캐릭터 {Property(entity, "CharacterIndex")} {Property(entity, "Name")}, "
                    + $"스킬 {SkillIndex(skillRow)} ({skillRow.GetType().Name}), 길이 {durationSec:0.##}s"
                    + (startupErrors.Count > 0 ? $"\n씬 시작 기존 오류 {startupErrors.Count}건(무시): {string.Join(" | ", startupErrors.Distinct().Take(5))}" : "");
                lastSummary_ = summary;
                WriteSummary(summary + "\n결과: 재생 중");

                // 고른 스킬이 그대로 적용돼 재생을 시작했는지
                var skill = Field(controller, "currentSkill_");
                Assert.IsNotNull(skill, "스킬이 적용되지 않음 (currentSkill_ 없음)");
                Assert.AreEqual(SkillIndex(skillRow)?.ToString(), Invoke(skill, "GetSkillIndex")?.ToString(), "적용된 스킬 인덱스가 고른 스킬과 다름");
                Assert.AreEqual(true, Field(controller, "isPlaying_"), "스킬 재생이 시작되지 않음");
                Assert.Greater(durationSec, 0f, "스킬 길이가 0");

                // 정상 완료(ProcTrack: 시간 끝 + 남은 이벤트 없음 → OnCompleteSkill → OnEndSkill)는 Stop() 이 시간을 0 으로 되돌리기 전에
                // onEndSkill 콜백을 부르므로, 그 순간의 시간·남은 이벤트·스킬을 기록해 완료 조건(IsTimeFinish && eventList_ 비어 있음)을 그대로 확인
                bool ended = false;
                float endedAtSec = 0f;
                int eventsLeft = -1;
                object endedSkill = null;
                var onEndSkillField = controller.GetType().GetField("onEndSkill", ANY);
                Assert.IsNotNull(onEndSkillField, "SkillController.onEndSkill 을 찾지 못함");
                Action onEnd = () =>
                {
                    ended = true;
                    endedAtSec = (float)Field(controller, "currentTime_");
                    eventsLeft = (int)Property(Field(controller, "eventList_"), "Count");
                    endedSkill = Field(controller, "currentSkill_");
                };
                onEndSkillField.SetValue(controller, (Action)onEndSkillField.GetValue(controller) + onEnd);

                // 끝날 때까지 기다림(길이 + 여유). 예외·LogError 는 LogAssert 기본 동작으로 실패
                float reachedSec = 0f;
                float end = Time.realtimeSinceStartup + durationSec + END_GRACE_SECONDS;
                while (!ended && Field(controller, "isPlaying_") is true)
                {
                    reachedSec = Mathf.Max(reachedSec, (float)Field(controller, "currentTime_"));
                    if (Time.realtimeSinceStartup > end)
                        Assert.Fail($"스킬이 {durationSec + END_GRACE_SECONDS:0.#}초 안에 끝나지 않음 (진행 {reachedSec:0.##}/{durationSec:0.##}s)");
                    yield return null;
                }
                Assert.IsTrue(ended, $"스킬이 완료 처리(OnEndSkill) 없이 멈춤 (진행 {reachedSec:0.##}/{durationSec:0.##}s)");
                Assert.AreSame(skill, endedSkill, "완료된 스킬이 적용한 스킬과 다름");
                Assert.GreaterOrEqual(endedAtSec, durationSec, $"스킬이 끝까지 재생되지 않고 끝남 ({endedAtSec:0.##}/{durationSec:0.##}s)");
                Assert.AreEqual(0, eventsLeft, "실행되지 않은 스킬 이벤트가 남은 채 끝남");
                Assert.AreEqual(true, Property(testObject, "IsActive"), "재생 중 캐릭터가 비활성화됨");

                WriteSummary($"{summary}\n결과: {skill.GetType().Name} {endedAtSec:0.##}/{durationSec:0.##}s 끝까지 재생, 남은 이벤트 0, 완료 처리됨");
                Debug.Log($"[SkillToolSceneTests] {summary}");
                passed_ = true;
            }
        }

        private Application.LogCallback collectStartupError_;
        private EditorWindow tool_;
        private bool openedTool_;
        private bool passed_;
        private string lastSummary_;

        // WaitUntil 같은 중첩 코루틴의 실패는 테스트 메서드의 finally 로 오지 않을 수 있어 정리는 TearDown 에서
        [TearDown]
        public void CleanUp()
        {
            if (collectStartupError_ != null)
                Application.logMessageReceived -= collectStartupError_;
            LogAssert.ignoreFailingMessages = false;
            if (openedTool_ && tool_ != null)
                tool_.Close();
            if (!passed_ && lastSummary_ != null)
                WriteSummary($"{lastSummary_}\n결과: 실패 (실패 이유는 테스트 결과 메시지)");
        }

        private static IEnumerator WaitUntil(Func<bool> condition, float timeoutSec, string message)
        {
            float end = Time.realtimeSinceStartup + timeoutSec;
            while (!condition())
            {
                if (Time.realtimeSinceStartup > end)
                    Assert.Fail(message);
                yield return null;
            }
        }

        private static object SkillController(object testObject)
        {
            var skillComponent = Property(testObject, "SkillComponent") ?? Field(testObject, "SkillComponent");
            return skillComponent == null ? null : Property(skillComponent, "SkillController") ?? Field(skillComponent, "SkillController");
        }

        private static object SkillIndex(object skillRow) => Property(skillRow, "Index") ?? Field(skillRow, "Index");

        private static void WriteSummary(string summary)
        {
            var dir = Path.Combine(Path.GetDirectoryName(Application.dataPath), "CloneTest");
            Directory.CreateDirectory(dir);
            File.WriteAllText(Path.Combine(dir, "skilltool-last.txt"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {summary}\n");
        }

        private static object Field(object target, string name)
        {
            for (var type = target.GetType(); type != null; type = type.BaseType)
            {
                var field = type.GetField(name, ANY);
                if (field != null)
                    return field.GetValue(target);
            }
            return null;
        }

        private static object Property(object target, string name)
        {
            for (var type = target.GetType(); type != null; type = type.BaseType)
            {
                var property = type.GetProperty(name, ANY);
                if (property != null)
                    return property.GetValue(target);
            }
            return null;
        }

        private static object Invoke(object target, string name, params object[] args)
        {
            var method = target.GetType().GetMethods(ANY).FirstOrDefault(m => m.Name == name && m.GetParameters().Length == args.Length);
            Assert.IsNotNull(method, $"{target.GetType().Name}.{name} 메서드를 찾지 못함");
            return method.Invoke(target, args);
        }
    }
}
#endif
