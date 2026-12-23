using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Reflection;
using System.Runtime;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using KeyboardPerfect;
using KeyboardPerfect.Engine;

const int FirstPort = 47821;
var PortFile = Path.Combine(Win.Data, "adresse.txt");
var showWindow = !args.Contains("--ohne-fenster");
if (args.Contains("--pruefe-ton")) { CheckAudio(); return 0; }
// Hörbar: spielt Klicks und nimmt sie mit dem Mikrofon auf
if (args.Contains("--miss-verzoegerung"))
{
    Console.OutputEncoding = Encoding.UTF8;
    var tests = new List<AudioConfig> { new("exclusive"), new("exclusive", "", 10), new("shared") };
    tests.AddRange(AudioOutput.AsioDrivers().Select(n => new AudioConfig("asio", n)));
    foreach (var c in tests) try { Console.WriteLine(LatencyProbe.Measure(c)); } catch (Exception e) { Console.WriteLine($"{c}: {e.Message}"); }
    return 0;
}
try { return Run(); }
catch (Exception e) { Message(e.ToString()); return 1; }

int Run()
{
    GCSettings.LatencyMode = GCLatencyMode.SustainedLowLatency;
    // Läuft das Programm schon, nur dessen Fenster noch einmal öffnen
    using var single = new Mutex(true, "KeyboardPerfect.Laeuft", out var first);
    if (!first) { if (showWindow) OpenWindow(File.ReadAllText(PortFile)); return 0; }

    // Ein eigener kleiner Webserver, weil der von Windows je nach Adresse Administratorrechte verlangt
    TcpListener listener = null!;
    var port = FirstPort;
    for (; ; port++)
    {
        listener = new TcpListener(IPAddress.Loopback, port);
        try { listener.Start(); break; }
        catch (SocketException) when (port < FirstPort + 20) { }
    }
    var url = $"http://127.0.0.1:{port}/";
    Directory.CreateDirectory(Path.GetDirectoryName(PortFile)!);
    File.WriteAllText(PortFile, url);

    var clients = new List<Channel<string>>();
    void Broadcast(string m) { lock (clients) foreach (var c in clients) c.Writer.TryWrite(m); }

    using var fontStream = Resource("GeneralUser-GS.sf2")!;
    using var styleStream = Resource("styles-native.json")!;
    using var host = new Host(Sampler.ReadFont(fontStream), JsonSerializer.Deserialize<List<Style>>(styleStream, Style.Json)!, Broadcast);

    // Wird das letzte Fenster geschlossen, endet das Programm; ein Neuladen der Seite überlebt die Wartezeit
    var done = new ManualResetEventSlim();
    var leave = new Timer(_ => { lock (clients) if (clients.Count == 0) done.Set(); });
    if (showWindow) { leave.Change(120_000, Timeout.Infinite); OpenWindow(url); }
    else
    {
        // Für Tests: MIDI-Meldungen als Hex-Zeilen von der Standardeingabe
        Console.WriteLine(url);
        new Thread(() =>
        {
            while (Console.ReadLine() is { } line)
            {
                var d = Convert.FromHexString(line.Replace(" ", ""));
                host.Input.Inject(d);
            }
        }) { IsBackground = true }.Start();
    }

    _ = Task.Run(async () =>
    {
        while (true)
        {
            var c = await listener.AcceptTcpClientAsync();
            _ = Task.Run(async () => { using (c) try { c.NoDelay = true; await Handle(c.GetStream()); } catch { } });
        }
    });

    async Task Handle(NetworkStream net)
    {
        var head = new StringBuilder();
        var one = new byte[1];
        while (!head.ToString().EndsWith("\r\n\r\n"))
        {
            if (head.Length > 16384 || await net.ReadAsync(one) == 0) return;
            head.Append((char)one[0]);
        }
        var lines = head.ToString().Split("\r\n");
        var headers = lines.Skip(1).Select(l => l.Split(':', 2)).Where(x => x.Length == 2)
            .GroupBy(x => x[0].Trim().ToLowerInvariant()).ToDictionary(g => g.Key, g => g.First()[1].Trim());
        Task Reply(string status, string extra = "") => net.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 {status}\r\nConnection: close\r\n{extra}\r\n")).AsTask();

        // Nur die eigene Oberfläche bedienen, keine fremden Webseiten
        if (headers.GetValueOrDefault("host") != $"127.0.0.1:{port}" || headers.TryGetValue("origin", out var origin) && origin + "/" != url) { await Reply("403 Forbidden"); return; }
        if (headers.TryGetValue("sec-websocket-key", out var key))
        {
            var accept = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            await net.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"));
            await Client(WebSocket.CreateFromStream(net, true, null, TimeSpan.FromSeconds(30)));
            return;
        }
        var name = Path.GetFileName(lines[0].Split(' ')[1].Split('?')[0]);
        if (name == "") name = "index.html";
        using var s = Resource(name);
        if (s == null) { await Reply("404 Not Found", "Content-Length: 0\r\n"); return; }
        var type = Path.GetExtension(name) switch { ".html" => "text/html; charset=utf-8", ".js" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8", ".json" => "application/json", _ => "application/octet-stream" };
        await Reply("200 OK", $"Content-Type: {type}\r\nContent-Length: {s.Length}\r\nCache-Control: no-cache\r\n");
        await s.CopyToAsync(net);
    }

    async Task Client(WebSocket ws)
    {
        var box = Channel.CreateBounded<string>(new BoundedChannelOptions(2000) { FullMode = BoundedChannelFullMode.DropOldest });
        lock (clients) clients.Add(box);
        leave.Change(Timeout.Infinite, Timeout.Infinite);
        var writer = Task.Run(async () =>
        {
            await foreach (var m in box.Reader.ReadAllAsync())
                await ws.SendAsync(Encoding.UTF8.GetBytes(m), WebSocketMessageType.Text, true, CancellationToken.None);
        });
        try
        {
            var buf = new byte[1 << 16];
            var ms = new MemoryStream();
            while (ws.State == WebSocketState.Open)
            {
                var r = await ws.ReceiveAsync(buf, CancellationToken.None);
                if (r.MessageType == WebSocketMessageType.Close) break;
                ms.Write(buf, 0, r.Count);
                if (!r.EndOfMessage) continue;
                var data = ms.ToArray();
                ms.SetLength(0);
                if (r.MessageType == WebSocketMessageType.Binary) host.OwnFont(data);
                else
                    try { host.Receive(Encoding.UTF8.GetString(data)); }
                    catch (Exception e) { box.Writer.TryWrite(JsonSerializer.Serialize(new { t = "error", message = e.Message })); }
            }
        }
        catch (WebSocketException) { }
        finally
        {
            box.Writer.Complete();
            bool last;
            lock (clients) { clients.Remove(box); last = clients.Count == 0; }
            if (last) { host.Silence(); if (showWindow) leave.Change(4000, Timeout.Infinite); }
            try { await writer; } catch { }
            ws.Dispose();
        }
    }

    done.Wait();
    listener.Stop();
    return 0;
}

/// Öffnet jede Ausgabeart mit verschiedenen Puffern je drei Sekunden lang still und schreibt, was das Gerät hergibt
static void CheckAudio()
{
    Console.OutputEncoding = Encoding.UTF8;
    foreach (var d in AudioOutput.Devices()) Console.WriteLine($"Gerät: {d.Name}{(d.Bluetooth ? " (Bluetooth)" : "")}");
    foreach (var n in AudioOutput.AsioDrivers()) Console.WriteLine($"ASIO-Treiber: {n}");
    foreach (var driver in new[] { "exclusive", "shared" })
        foreach (var ms in new[] { 0.0, 3, 5, 10 })
            try
            {
                using var o = AudioOutput.Open(new(driver, "", ms));
                var calls = 0;
                o.Failed = e => Console.WriteLine($"  Abbruch: {e}");
                o.Start((l, r) => { l.Clear(); r.Clear(); calls++; });
                Thread.Sleep(3000);
                var i = o.Info;
                Console.WriteLine($"{driver}, {ms} ms gewünscht: {i.Driver}, {i.DeviceName}, {i.SampleRate} Hz, Puffer {1000.0 * i.BufferFrames / i.SampleRate:F2} ms, rechnerisch {i.LatencyMs} ms, {calls} Aufrufe, {o.Dropouts} Aussetzer. {i.Note}");
            }
            catch (Exception e) { Console.WriteLine($"{driver}, {ms} ms gewünscht: {e.GetType().Name} {e.HResult:X8} {e.Message}"); }
    using var midi = new MidiInput((_, _, _) => { }, _ => { });
    Thread.Sleep(500);
    Console.WriteLine($"MIDI-Eingänge: {string.Join(", ", midi.Current.All)} {midi.Current.Error}");
}

static Stream? Resource(string name) => Assembly.GetExecutingAssembly().GetManifestResourceStream("ui/" + name);

/// Oberfläche als eigenes Fenster in Edge oder Chrome, sonst im Standardbrowser
static void OpenWindow(string url)
{
    var profile = Path.Combine(Win.Data, "Fenster");
    string[] roots = [Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)];
    foreach (var exe in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" })
        foreach (var root in roots)
        {
            var path = Path.Combine(root, exe);
            if (!File.Exists(path)) continue;
            try
            {
                Process.Start(new ProcessStartInfo(path, [$"--app={url}", $"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check", "--window-size=1366,820"]) { UseShellExecute = false });
                return;
            }
            catch { }
        }
    Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
}

static void Message(string text)
{
    if (OperatingSystem.IsWindows()) Win.MessageBoxW(0, text, "KeyboardPerfect konnte nicht starten", 0x10);
    else Console.Error.WriteLine(text);
}

static partial class Win
{
    internal static string Data => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "KeyboardPerfect");

    [LibraryImport("user32.dll", StringMarshalling = StringMarshalling.Utf16)]
    internal static partial int MessageBoxW(nint owner, string text, string caption, uint type);
}
