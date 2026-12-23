using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace KeyboardPerfect;

/// <summary>
/// Misst die wirkliche Verzögerung: spielt Klicks und sucht sie in der Mikrofonaufnahme.
/// Der Wert reicht vom Berechnen des Tons bis zum Mikrofon und enthält auch, was Treiber und Lautsprecher-Elektronik
/// verzögern. Eine Eigenverzögerung des Mikrofonwegs steckt mit darin, er ist also eine Obergrenze.
/// Aufnahmen bleiben im Arbeitsspeicher und werden nicht gespeichert.
/// </summary>
public static partial class LatencyProbe
{
    const int Clicks = 12;

    public static string Measure(AudioConfig config)
    {
        using var mic = new Microphone();
        using var o = AudioOutput.Open(config);
        var rate = o.Info.SampleRate;
        var click = Click(rate);
        var times = new List<double>();
        var worst = 0.0;
        long frame = 0, next = rate / 2, current = long.MinValue;
        var random = new Random(1);
        var last = 0L;
        o.Start((l, r) =>
        {
            var now = Stopwatch.GetTimestamp();
            if (last != 0) worst = Math.Max(worst, (now - last) * 1000.0 / Stopwatch.Frequency);
            last = now;
            l.Clear();
            if (frame >= next && times.Count < Clicks)
            {
                // Wie eine Note, die kurz vor diesem Puffer eingetroffen ist
                times.Add(now / (double)Stopwatch.Frequency);
                current = frame;
                next = frame + (long)(rate * (0.3 + 0.05 * random.NextDouble()));
            }
            for (var i = 0; i < l.Length; i++) if (frame + i - current is >= 0 and var k && k < click.Length) l[i] = click[k];
            l.CopyTo(r);
            frame += l.Length;
        });
        Thread.Sleep(500 + Clicks * 360 + 500);
        var (samples, stamps, micRate) = mic.Stop();
        var template = Click(micRate);
        var found = new List<double>();
        foreach (var t in times)
        {
            // Klick in den 280 ms nach dem Schreiben suchen
            var from = Array.FindIndex(stamps, s => s >= t);
            if (from < 0) continue;
            if (Find(samples, from, template, (int)(0.28 * micRate)) is { } at) found.Add((stamps[at] - t) * 1000);
        }
        found.Sort();
        var head = $"{config.Driver} {config.BufferMs} ms: {o.Info.Driver}, {o.Info.DeviceName}, Puffer {1000.0 * o.Info.BufferFrames / rate:F2} ms, gerechnet {o.Info.LatencyMs} ms, längster Abstand {worst:F1} ms, Mikrofon {mic.Name}";
        return found.Count < Clicks / 2
            ? $"{head}: nur {found.Count} von {times.Count} Klicks erkannt, keine Aussage. {o.Info.Note}"
            : $"{head}: GEMESSEN Mitte {found[found.Count / 2]:F1} ms (von {found[0]:F1} bis {found[^1]:F1}, {found.Count} von {times.Count} Klicks). {o.Info.Note}";
    }

    /// <summary>
    /// Zerlegt die Zeit vom Aufschlag der Taste bis zum Ton. Aufschlag und Ton kommen beide über das Mikrofon, für die
    /// Gesamtzeit fällt dessen Verzögerung deshalb heraus. Für die Teilzeiten wird sie vorab mit der Notebook-Tastatur
    /// bestimmt, deren eigene Verzögerung klein und bekannt ist.
    /// </summary>
    public sealed partial class KeyTest(AudioConfig config, Action<int, int> progress)
    {
        public const int Strikes = 8;
        /// <summary>Übliche Zeit vom Aufschlag einer Notebook-Taste bis zur Meldung in Windows, geschätzt</summary>
        const double PcKeyMs = 10;

        readonly Lock gate = new();
        readonly List<double> pc = [], midi = [], lags = [];
        int pending;
        readonly ManualResetEventSlim pcDone = new(), done = new();
        volatile bool aborted;

        static double Now => Stopwatch.GetTimestamp() / (double)Stopwatch.Frequency;

        /// <summary>Taste A am Notebook</summary>
        public void PcHit()
        {
            lock (gate)
            {
                if (pc.Count >= Strikes || pc.Count > 0 && Now - pc[^1] < 0.6) return;
                pc.Add(Now);
                progress(0, pc.Count);
                if (pc.Count == Strikes) pcDone.Set();
            }
        }

        /// <summary>Aus dem MIDI-Rückruf: Taste am Keyboard</summary>
        /// <param name="lagMs">Alter der Meldung laut Windows-Zeitstempel</param>
        public void Hit(double lagMs)
        {
            var t = Now;
            lock (gate)
            {
                if (!pcDone.IsSet || midi.Count >= Strikes || midi.Count > 0 && t - midi[^1] < 0.6) return;
                midi.Add(t);
                lags.Add(lagMs);
                Volatile.Write(ref pending, 1);
                progress(1, midi.Count);
                if (midi.Count == Strikes) done.Set();
            }
        }

        public void Abort() { aborted = true; pcDone.Set(); done.Set(); }

        [LibraryImport("user32.dll")] private static partial short GetAsyncKeyState(int key);
        [LibraryImport("winmm.dll")] private static partial uint timeBeginPeriod(uint ms);
        [LibraryImport("winmm.dll")] private static partial uint timeEndPeriod(uint ms);

        void WatchPcKey()
        {
            timeBeginPeriod(1);
            var down = false;
            while (!pcDone.IsSet)
            {
                var now = GetAsyncKeyState('A') < 0;
                if (now && !down) PcHit();
                down = now;
                Thread.Sleep(1);
            }
            timeEndPeriod(1);
        }

        public KeyResult? Run()
        {
            using var mic = new Microphone();
            using var o = AudioOutput.Open(config);
            var click = Click(o.Info.SampleRate);
            var at = click.Length;
            o.Start((l, r) =>
            {
                l.Clear();
                if (Interlocked.Exchange(ref pending, 0) == 1) at = 0;
                for (var i = 0; i < l.Length && at < click.Length; i++) l[i] = click[at++];
                l.CopyTo(r);
            });
            progress(0, 0);
            new Thread(WatchPcKey) { IsBackground = true, Priority = ThreadPriority.Highest }.Start();
            if (!pcDone.Wait(60_000)) { Abort(); return null; }
            if (aborted) return null;
            Thread.Sleep(600);
            progress(1, 0);
            if (!done.Wait(60_000) || aborted) return null;
            Thread.Sleep(600);
            var (samples, stamps, rate) = mic.Stop();
            return Evaluate(o.Info, mic.Name, samples, stamps, rate);
        }

        KeyResult Evaluate(AudioInfo info, string micName, float[] s, double[] stamps, int rate)
        {
            var template = Click(rate);
            var ms = rate / 1000;
            List<double> micLag = [], total = [], toMidi = [], toTone = [];
            foreach (var t in pc)
            {
                var at = Array.FindIndex(stamps, x => x >= t);
                if (at >= 0 && Thump(s, at - 50 * ms, at + 250 * ms, ms) is { } hit) micLag.Add((stamps[hit] - t) * 1000);
            }
            foreach (var t in midi)
            {
                var at = Array.FindIndex(stamps, x => x >= t);
                if (at < 0 || Find(s, at, template, (int)(0.4 * rate)) is not { } tone) continue;
                toTone.Add((stamps[tone] - t) * 1000);
                if (Thump(s, at - 200 * ms, Math.Min(at + 250 * ms, tone - 2 * ms), ms) is not { } hit) continue;
                total.Add((stamps[tone] - stamps[hit]) * 1000);
                toMidi.Add((t - stamps[hit]) * 1000);
            }
            var known = micLag.Count >= Strikes / 2 && toMidi.Count >= Strikes / 2;
            var delay = Mid(micLag) + PcKeyMs;
            return new(info.Driver, info.DeviceName, info.LatencyMs, total.Count, Strikes, Round(Mid(total)), Round(total.DefaultIfEmpty().Min()), Round(total.DefaultIfEmpty().Max()),
                known, Round(Mid(toMidi) + delay), Round(Mid(toTone) - delay), Round(delay), Round(Mid(lags)), micName,
                $"Mikrofon [{List(micLag)}], Anschlag bis MIDI roh [{List(toMidi)}], MIDI bis Ton roh [{List(toTone)}], Windows [{List(lags)}]");
        }

        static double Mid(List<double> v) => v.Count == 0 ? 0 : v.Order().ElementAt(v.Count / 2);
        static double Round(double v) => Math.Round(v, 1);
        static string List(List<double> v) => string.Join(' ', v.Select(x => x.ToString("F0")));

        /// Beginn des lautesten Geräuschs im Bereich: der Aufschlag, nicht das leisere Aufsetzen des Fingers
        static int? Thump(float[] s, int lo, int hi, int ms)
        {
            lo = Math.Max(1, lo);
            var n = (Math.Min(hi, s.Length) - lo) / ms;
            if (n < 10) return null;
            var e = new double[n];
            for (var i = 0; i < n; i++)
                // Differenz statt Rohsignal: unterdrückt Brummen und Trittschall
                for (var j = lo + i * ms; j < lo + (i + 1) * ms; j++) { double d = s[j] - s[j - 1]; e[i] += d * d; }
            var peak = e.Max();
            return peak < 20 * e.Order().ElementAt(n / 4) ? null : lo + Array.FindIndex(e, x => x > peak * 0.4) * ms;
        }
    }

    /// <param name="TotalMs">Vom Aufschlag der Taste bis zum Ton, beides am Mikrofon</param>
    /// <param name="Split">Ob die Mikrofonverzögerung bestimmt werden konnte und die Teilzeiten gelten</param>
    /// <param name="KeyboardMs">Vom Aufschlag bis zum MIDI-Eingang im Programm</param>
    /// <param name="OutputMs">Vom MIDI-Eingang bis zum hörbaren Ton</param>
    /// <param name="WindowsMs">Alter der MIDI-Meldung bei Ankunft laut Zeitstempel von Windows</param>
    public sealed record KeyResult(string Driver, string DeviceName, double ShownMs, int Used, int Of, double TotalMs, double MinMs, double MaxMs, bool Split, double KeyboardMs, double OutputMs, double MicrophoneMs, double WindowsMs, string Microphone, string Raw);

    /// Stelle, an der der Klick in den nächsten `length` Samples beginnt; null, wenn er sich nicht klar abhebt
    static int? Find(float[] samples, int from, float[] template, int length)
    {
        var n = Math.Min(length, samples.Length - from - template.Length);
        double best = 0, sum = 0;
        var at = 0;
        for (var i = 0; i < n; i++)
        {
            double c = 0;
            for (var j = 0; j < template.Length; j++) c += samples[from + i + j] * template[j];
            sum += c * c;
            if (Math.Abs(c) > best) { best = Math.Abs(c); at = i; }
        }
        return n > 0 && best > 6 * Math.Sqrt(sum / n) ? from + at : null;
    }

    static float[] Click(int rate) => [.. Enumerable.Range(0, rate * 4 / 1000).Select(i =>
    {
        var t = i / (double)rate;
        return (float)(0.6 * Math.Sin(2 * Math.PI * (1500 + 500_000 * t) * t) * Math.Sin(Math.PI * t / 0.004));
    })];

    sealed class Microphone : IDisposable
    {
        readonly MMDevice device;
        readonly AudioClient client;
        readonly WaveFormat format;
        readonly List<float> samples = [];
        readonly List<double> stamps = [];
        readonly Thread thread;
        volatile bool stop;
        public string Name => device.FriendlyName;

        public Microphone()
        {
            using var e = new MMDeviceEnumerator();
            // Beim Einstecken eines Kopfhörers wechselt das Standardmikrofon zur Klinke, das eingebaute hört aber Tasten und Ton
            device = e.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active).FirstOrDefault(d => d.FriendlyName.Contains("Array", StringComparison.OrdinalIgnoreCase))
                ?? e.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Multimedia);
            client = device.CreateAudioClient();
            // Rauschunterdrückung würde Klicks verschlucken
            try { client.SetClientProperties(AudioStreamCategory.Media, AudioClientStreamOptions.Raw); } catch { }
            format = client.MixFormat;
            client.Initialize(AudioClientShareMode.Shared, AudioClientStreamFlags.None, 5_000_000, 0, format, Guid.Empty);
            thread = new(Loop) { IsBackground = true, Priority = ThreadPriority.AboveNormal };
            client.Start();
            thread.Start();
        }

        unsafe void Loop()
        {
            var c = client.AudioCaptureClient;
            while (!stop)
            {
                Thread.Sleep(5);
                while (c.GetNextPacketSize() > 0)
                {
                    var p = (float*)c.GetBuffer(out var n, out var flags, out _, out var qpc);
                    for (var i = 0; i < n; i++)
                    {
                        var v = 0f;
                        if (!flags.HasFlag(AudioClientBufferFlags.Silent)) for (var k = 0; k < format.Channels; k++) v += p[i * format.Channels + k];
                        samples.Add(v);
                        stamps.Add(qpc / 1e7 + (double)i / format.SampleRate);
                    }
                    c.ReleaseBuffer(n);
                }
            }
        }

        public (float[], double[], int) Stop() { stop = true; thread.Join(); return ([.. samples], [.. stamps], format.SampleRate); }
        public void Dispose() { if (!stop) { stop = true; thread.Join(); } client.Dispose(); device.Dispose(); }
    }
}
