using System.Collections;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;

namespace AgentHub.CloneTest
{
    // 게임 첫 장면(빌드 설정 0번)을 Play 로 띄워 일정 시간 오류 없이 도는지 확인
    // 처리되지 않은 예외·Debug.LogError 가 나오면 테스트 러너가 실패로 처리 (LogAssert 기본 동작)
    // 게임 코드는 Assembly-CSharp 라 이 asmdef 에서 참조할 수 없어 장면 단위로만 확인
    public class InGameSmokeTests
    {
        private const float RUN_SECONDS = 20f;

        [UnityTest]
        public IEnumerator FirstSceneRunsWithoutErrors()
        {
            Assert.Greater(SceneManager.sceneCountInBuildSettings, 0, "빌드 설정에 장면이 없음");
            yield return SceneManager.LoadSceneAsync(0);

            float end = Time.realtimeSinceStartup + RUN_SECONDS;
            while (Time.realtimeSinceStartup < end)
                yield return null;

            Assert.IsTrue(SceneManager.GetActiveScene().isLoaded, "첫 장면이 로드되지 않음");
        }
    }
}
