using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using KeyboardPerfect.Engine;
using MeltySynth;

namespace KeyboardPerfect;

/// <summary>Verbindet MIDI, Spiel-Engine, Tonausgabe und Oberfläche.</summary>
public sealed class Host : IDisposable
{
    readonly SoundFont font;
    readonly List<Style> styles;
    readonly ConcurrentQueue<Action<Player>> commands = new();
    readonly ConcurrentQueue<int> midi = new();
    readonly BlockingCollection<Action> audioWork = [];
    readonly Action<string> send;
    readonly Timer watch;
    public MidiInput Input { get; }

    SoundFont? ownFont;
    AudioOutput? output;
    AudioConfig config = new();
    Player? player;
    Sampler? sampler;
    Settings settings = new();
    volatile float master = 1;
    int lastDropouts, badSeconds;
    volatile HashSet<string> claimed = [];
    volatile bool capture;
    volatile bool started;
    volatile LatencyProbe.KeyTest? keyTest;
    volatile bool measuring;

    public Host(SoundFont font, List<Style> styles, Action<string> send)
    {
        this.font = font;
        this.styles = styles;
        this.send = send;
        var t = new Thread(() => { foreach (var a in audioWork.GetConsumingEnumerable()) try { a(); } catch (Exception e) { Error(e.Message); } }) { IsBackground = true, Name = "Tonsteuerung" };
        // ASIO-Treiber sind COM-Objekte und erwarten einen STA-Thread
        if (OperatingSystem.IsWindows()) t.SetApartmentState(ApartmentState.STA);
        t.Start();
        Input = new(OnMidi, d => Send(new { t = "midi", data = d.Select(b => (int)b) })) { Changed = (_, _, _) => SendMidiState() };
        watch = new(_ => CheckDropouts(), null, 1000, 1000);
    }

    void Send(object o) => send(JsonSerializer.Serialize(o, Style.Json));
    void Error(string m) => Send(new { t = "error", message = m });

    /* ---------- MIDI ---------- */

    // Kennungen wie in src/ui/controls.ts
    static string? SourceId(int status, int a) => (status & 0xf0) switch
    {
        0x90 or 0x80 => $"note:{status & 15}:{a}", 0xb0 => $"cc:{status & 15}:{a}", 0xc0 => $"pc:{status & 15}:{a}", _ => null,
    };

    public void OnMidi(int status, int a, int b)
    {
        if (measuring)
        {
            if ((status & 0xf0) == 0x90 && b > 0) keyTest?.Hit();
            return;
        }
        // Noten und Regler sofort spielen; zugeordnete Tasten und alles beim Anlernen wertet die Oberfläche aus
        var release = (status & 0xf0) == 0x80 || (status & 0xf0) == 0x90 && b == 0;
        var own = capture && !release || claimed.Count > 0 && SourceId(status, a) is { } id && claimed.Contains(id);
        if (!own) midi.Enqueue(status | a << 8 | b << 16);
        Send(new { t = "midi", data = new[] { status, a, b } });
    }

    void SendMidiState() => Send(new { t = "inputs", all = Input.Current.All, used = Input.Current.Used, error = Input.Current.Error });

    /* ---------- Ton ---------- */

    void Render(Span<float> l, Span<float> r)
    {
        var p = player!;
        var s = sampler!;
        while (commands.TryDequeue(out var c)) c(p);
        while (midi.TryDequeue(out var m)) p.Midi(m & 0xff, m >> 8 & 0xff, m >> 16 & 0xff);
        RenderTo(p, s, l, r);
        var g = master;
        Sampler.Limit(l, g);
        Sampler.Limit(r, g);
        if (p.Dirty)
        {
            p.Dirty = false;
            var state = p.State();
            settings = state.Settings;
            ThreadPool.UnsafeQueueUserWorkItem(_ => Send(new { t = "state", state }), null);
        }
    }

    static unsafe void RenderTo(Player p, Sampler s, Span<float> l, Span<float> r)
    {
        fixed (float* pl = l) fixed (float* pr = r)
        {
            float* a = pl, b = pr;
            var done = 0;
            void To(int f)
            {
                if (f <= done) return;
                s.Render(new Span<float>(a + done, f - done), new Span<float>(b + done, f - done));
                done = f;
            }
            p.Run(l.Length, To);
            To(l.Length);
        }
    }

    void OpenAudio()
    {
        output?.Dispose();
        output = null;
        var o = AudioOutput.Open(config);
        var smp = new Sampler(o.Info.SampleRate);
        smp.Use(0, smp.Create(font));
        if (ownFont != null) smp.Use(1, smp.Create(ownFont));
        Warm(smp, o.Info.SampleRate);
        sampler = smp;
        player = new Player(smp, o.Info.SampleRate, settings, styles);
        output = o;
        lastDropouts = badSeconds = 0;
        o.Failed = m => audioWork.Add(() =>
        {
            if (output != o) return;
            Error($"Tonausgabe unterbrochen: {m}");
            Thread.Sleep(700);
            OpenAudio();
        });
        o.Start(Render);
        SendAudioState();
    }

    /// <summary>Einmal still durchspielen, damit der erste echte Ton nicht auf die Übersetzung des Codes wartet.</summary>
    void Warm(Sampler smp, int rate)
    {
        var p = new Player(smp, rate, new Settings { Mode = 3 }, styles);
        float[] l = new float[256], r = new float[256];
        p.Action("sync");
        foreach (var k in new[] { 48, 52, 55, 72 }) p.Midi(0x90, k, 90);
        for (var i = 0; i < 300; i++) { RenderTo(p, smp, l, r); Sampler.Limit(l, 1); p.State(); }
        p.Action("panic");
        for (var i = 0; i < 400; i++) smp.Render(l, r);
    }

    void SendAudioState()
    {
        if (output is not { } o) return;
        Send(new { t = "audio", info = o.Info, config, dropouts = o.Dropouts, devices = AudioOutput.Devices(), asio = AudioOutput.AsioDrivers() });
    }

    static void Note(string line)
    {
        try { File.AppendAllText(Path.Combine(Win.Data, "messungen.txt"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {line}{Environment.NewLine}"); } catch (IOException) { }
    }

    /// <summary>Beide Ausgabearten nacheinander mit Tastenanschlägen durchmessen</summary>
    void MeasureKeys()
    {
        output?.Dispose();
        output = null;
        measuring = true;
        try
        {
            AudioConfig[] tests = config.Driver == "asio" ? [config, new("shared")] : [new("exclusive", config.Device), new("shared", config.Device)];
            for (var i = 0; i < tests.Length && measuring; i++)
            {
                var step = i;
                void Tell(int hits) => Send(new { t = "measure", phase = "hit", step, steps = tests.Length, hits, of = LatencyProbe.KeyTest.Strikes });
                var test = new LatencyProbe.KeyTest(tests[i], Tell);
                Tell(0);
                keyTest = test;
                LatencyProbe.KeyResult? result;
                try { result = test.Run(); }
                catch (Exception e)
                {
                    // Ein gescheiterter Durchgang darf den nächsten nicht verhindern und muss im Messfenster stehen
                    keyTest = null;
                    var text = $"{tests[i].Driver}: {e.GetType().Name} {e.HResult:X8} {e.Message}";
                    Note(text);
                    Send(new { t = "measure", phase = "failed", text });
                    continue;
                }
                keyTest = null;
                if (result == null) break;
                Note(result.ToString());
                Send(new { t = "measure", phase = "result", result });
            }
        }
        catch (Exception e) { Error($"Messung nicht möglich: {e.Message}"); }
        finally
        {
            keyTest = null;
            measuring = false;
            Send(new { t = "measure", phase = "end" });
            OpenAudio();
        }
    }

    // Knackt es dauerhaft, den Puffer selbst eine Stufe vergrößern, statt den Nutzer suchen zu lassen
    void CheckDropouts()
    {
        if (output is not { } o) return;
        var d = Volatile.Read(ref o.Dropouts);
        if (d == lastDropouts) { badSeconds = Math.Max(0, badSeconds - 1); return; }
        badSeconds += d - lastDropouts >= 2 ? 2 : 0;
        lastDropouts = d;
        Send(new { t = "dropouts", count = d });
        var now = 1000.0 * o.Info.BufferFrames / o.Info.SampleRate;
        if (badSeconds < 6 || now >= 10 || !config.Auto) return;
        audioWork.Add(() =>
        {
            if (output != o) return;
            var next = now < 4.5 ? 5 : 10;
            config = config with { BufferMs = next };
            OpenAudio();
            Error($"Die Ausgabe hat mit {now:F1} ms Puffer geknackt, deshalb jetzt {next} ms.");
        });
    }

    /* ---------- Nachrichten der Oberfläche ---------- */

    public void Receive(string json)
    {
        var m = JsonNode.Parse(json)!.AsObject();
        switch (m["t"]!.GetValue<string>())
        {
            case "init":
                var patch = Settings.Patch(m["settings"]!.AsObject());
                foreach (var s in m["styles"]!.Deserialize<List<Style>>(Style.Json)!) { styles.RemoveAll(x => x.Id == s.Id); styles.Add(s); }
                SetMaster(m["master"]!.GetValue<double>());
                SetClaims(m["claims"]!);
                Input.Select(m["input"]!.GetValue<string>());
                if (started) { commands.Enqueue(p => { p.Configure(patch(p.Settings)); p.Dirty = true; }); audioWork.Add(SendAudioState); break; }
                started = true;
                settings = patch(settings);
                if (m["audio"] is JsonObject a) config = a.Deserialize<AudioConfig>(Style.Json)!;
                audioWork.Add(OpenAudio);
                break;
            case "midi":
                var d = m["data"]!.Deserialize<int[]>()!;
                midi.Enqueue(d[0] | d[1] << 8 | (d.Length > 2 ? d[2] << 16 : 0));
                break;
            case "set": var f = Settings.Patch(m["patch"]!.AsObject()); commands.Enqueue(p => p.Configure(f(p.Settings))); break;
            case "action": var id = m["id"]!.GetValue<string>(); commands.Enqueue(p => p.Action(id)); break;
            case "master": SetMaster(m["value"]!.GetValue<double>()); break;
            case "claims": SetClaims(m["ids"]!); break;
            case "capture": capture = m["on"]!.GetValue<bool>(); break;
            case "measure": audioWork.Add(MeasureKeys); break;
            case "measureStop": measuring = false; keyTest?.Abort(); break;
            case "input": Input.Select(m["name"]!.GetValue<string>()); break;
            case "audio":
                var c = m["config"]!.Deserialize<AudioConfig>(Style.Json)!;
                audioWork.Add(() => { config = c; OpenAudio(); });
                break;
            case "style":
                var st = m["style"]!.Deserialize<Style>(Style.Json)!;
                audioWork.Add(() => { styles.RemoveAll(x => x.Id == st.Id); styles.Add(st); });
                commands.Enqueue(p => { p.AddStyle(st); p.Configure(p.Settings with { StyleId = st.Id }); });
                break;
        }
    }

    void SetMaster(double v) => master = (float)v;
    void SetClaims(JsonNode ids) => claimed = [.. ids.Deserialize<string[]>()!];

    public void OwnFont(byte[] data)
    {
        try
        {
            var f = Sampler.ReadFont(new MemoryStream(data));
            ownFont = f;
            var s = sampler!;
            var synth = s.Create(f);
            commands.Enqueue(p => { s.Use(1, synth); p.ApplyVoices(); });
            Send(new { t = "font", ok = true, error = "" });
        }
        catch (Exception e) { Send(new { t = "font", ok = false, error = e.Message }); }
    }

    /// <summary>Alle Tasten loslassen, wenn das Fenster zugeht</summary>
    public void Silence()
    {
        measuring = false;
        keyTest?.Abort();
        commands.Enqueue(p => p.Action("panic"));
    }

    public void Dispose()
    {
        watch.Dispose();
        Input.Dispose();
        output?.Dispose();
    }
}
