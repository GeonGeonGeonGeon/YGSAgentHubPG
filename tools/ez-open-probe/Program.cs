// ez-open-probe 측정 프로그램. run.js 가 임시 빌드 폴더로 복사해 YulGangS Share/Ez 소스와 함께 빌드
//   probe <ip> <port> <count> <timeoutMs> <gapMs> : HybridSingleClient 로 접속해 키 교환(Open) 응답까지 걸린 시간을 회차별로 출력
//   serve <port> <seconds>                        : 127.0.0.1 에 HybridServer 를 띄움 (test.js 의 정상 응답 서버)
using System;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;
using Ez.Net.Hybrid;

static class Program
{
    const BindingFlags F = BindingFlags.NonPublic | BindingFlags.Instance;

    static int Main(string[] args)
    {
        AppDomain.CurrentDomain.UnhandledException += (s, e) => Console.WriteLine("UNHANDLED " + e.ExceptionObject);
        if (args.Length == 3 && args[0] == "serve") return Serve(int.Parse(args[1]), int.Parse(args[2]));
        if (args.Length == 6 && args[0] == "probe")
            return Probe(IPAddress.Parse(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4]), int.Parse(args[5]));
        Console.WriteLine("usage: probe <ip> <port> <count> <timeoutMs> <gapMs> | serve <port> <seconds>");
        return 2;
    }

    static int Probe(IPAddress ip, int port, int count, int timeoutMs, int gapMs)
    {
        for (int i = 0; i < count; i++)
        {
            var client = new HybridSingleClient();
            string result = null;
            var sw = Stopwatch.StartNew();
            client.HandleOpen = s => result = "open";
            client.HandleOpenFail = (s, r) => result = "openfail:" + r;
            client.HandleClose = (s, r) => result = "close:" + r;
            client.Start();
            try { client.Connect(new IPEndPoint(ip, port)); }
            catch (Exception e) { result = "connect-error:" + e.GetType().Name; }
            while (result == null && sw.ElapsedMilliseconds < timeoutMs) { client.Update(); Thread.Sleep(5); }
            long ms = sw.ElapsedMilliseconds;
            Console.WriteLine($"RESULT {i} {result ?? "timeout"} {ms} {SessionState(client)}");
            client.Stop();
            if (i < count - 1) Thread.Sleep(gapMs);
        }
        return 0;
    }

    // 키 교환이 멈춘 단계를 보려고 세션 내부 필드를 읽음 (필드 이름이 바뀌면 그 항목만 ? 로)
    static string SessionState(HybridSingleClient client)
    {
        object sess = Field(client, "_session");
        if (sess == null) return "session=none";
        var rb = Field(sess, "_tcpRecvBuf") as Ez.Buffer;
        var sk = Field(sess, "_tcpSock") as Socket;
        var sendList = Field(sess, "_tcpSendList") as System.Collections.ICollection;
        string avail = "?", connected = "?";
        try { if (sk != null) { avail = sk.Available.ToString(); connected = sk.Connected.ToString(); } } catch (ObjectDisposedException) { avail = "disposed"; }
        return $"state={Field(sess, "_state") ?? "?"} recvSize={(rb == null ? "?" : rb.Size.ToString())} avail={avail} connected={connected} sending={Field(sess, "_tcpSending") ?? "?"} sendList={(sendList == null ? "?" : sendList.Count.ToString())}";
    }

    static object Field(object obj, string name)
    {
        try { return obj.GetType().GetField(name, F)?.GetValue(obj); } catch { return null; }
    }

    static int Serve(int port, int seconds)
    {
        var server = new HybridServer();
        server.Start(new EndPoint[] { new IPEndPoint(IPAddress.Loopback, port) }, null);
        Console.WriteLine("LISTENING " + port);
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < seconds * 1000L) { server.Update(); Thread.Sleep(5); }
        server.Stop();
        return 0;
    }
}
