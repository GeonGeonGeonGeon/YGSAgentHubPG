// Ez/Net/Common/RmiProxy.cs 가 부르는 Shinzi.Network.NetLogHook 은 Ez 밖(Unity 쪽)에 있어 빌드용 빈 구현을 넣음.
// run.js 는 Ez 소스가 NetLogHook 을 부르고 직접 정의하지는 않을 때만 이 파일을 함께 빌드
namespace Shinzi.Network
{
    public static class NetLogHook
    {
        public static void OnSend(Ez.Net.HostID remote, Ez.Buffer buf, Ez.Net.SendOptions options) { }
    }
}
