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
public static class LatencyProbe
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
    /// Misst vom hörbaren Aufschlag der Taste bis zum Ton. Aufschlag und Ton kommen beide über das Mikrofon,
    /// dessen eigene Verzögerung fällt deshalb heraus.
    /// </summary>
    public sealed class KeyTest(AudioConfig config, Action<int> progress)
    {
        public const int Strikes = 8;
        readonly List<double> midi = [];
        int pending;
        readonly ManualResetEventSlim done = new();
        volatile bool aborted;

        /// <summary>Aus dem MIDI-Rückruf: Taste angeschlagen</summary>
        public void Hit()
        {
            var t = Stopwatch.GetTimestamp() / (double)Stopwatch.Frequency;
            lock (midi)
            {
                if (midi.Count >= Strikes || midi.Count > 0 && t - midi[^1] < 0.6) return;
                midi.Add(t);
                Volatile.Write(ref pending, 1);
                progress(midi.Count);
                if (midi.Count == Strikes) done.Set();
            }
        }

        public void Abort() { aborted = true; done.Set(); }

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
            if (!done.Wait(60_000)) return null;
            Thread.Sleep(500);
            var (samples, stamps, rate) = mic.Stop();
            return aborted ? null : Evaluate(o.Info, mic.Name, samples, stamps, rate);
        }

        KeyResult Evaluate(AudioInfo info, string micName, float[] s, double[] stamps, int rate)
        {
            var template = Click(rate);
            List<double> total = [], toMidi = [], toTone = [];
            var ms = rate / 1000;
            foreach (var t in midi)
            {
                var from = Array.FindIndex(stamps, x => x >= t);
                if (from < 0 || Find(s, from, template, (int)(0.4 * rate)) is not { } tone) continue;
                // Aufschlag: lautestes Geräusch vor dem Ton, davon der Beginn
                var lo = Math.Max(0, Math.Max(from - 100 * ms, tone - 400 * ms));
                var n = (tone - ms - lo) / ms;
                if (n < 10) continue;
                var e = new double[n];
                for (var i = 0; i < n; i++)
                {
                    // Differenz statt Rohsignal: unterdrückt Brummen und Trittschall
                    double sum = 0;
                    for (var j = Math.Max(1, lo + i * ms); j < lo + (i + 1) * ms; j++) { var d = s[j] - s[j - 1]; sum += d * d; }
                    e[i] = sum;
                }
                var noise = e.Order().ElementAt(n / 4);
                var peak = e.Max();
                if (peak < 20 * noise) continue;
                var hit = lo + Array.FindIndex(e, x => x > Math.Max(peak * 0.1, 6 * noise)) * ms;
                total.Add((stamps[tone] - stamps[hit]) * 1000);
                toMidi.Add((t - stamps[hit]) * 1000);
                toTone.Add((stamps[tone] - t) * 1000);
            }
            static double Mid(List<double> v) => v.Count == 0 ? 0 : Math.Round(v.Order().ElementAt(v.Count / 2), 1);
            return new(info.Driver, info.DeviceName, info.LatencyMs, total.Count, Strikes, Mid(total),
                total.Count == 0 ? 0 : Math.Round(total.Min(), 1), total.Count == 0 ? 0 : Math.Round(total.Max(), 1), Mid(toMidi), Mid(toTone), micName);
        }
    }

    /// <param name="TotalMs">Vom Aufschlag der Taste bis zum Ton, beides am Mikrofon</param>
    /// <param name="HitToMidiMs">Vom Aufschlag am Mikrofon bis zum MIDI-Eingang; um die Mikrofonverzögerung zu klein</param>
    /// <param name="MidiToToneMs">Vom MIDI-Eingang bis zum Ton am Mikrofon; um die Mikrofonverzögerung zu groß</param>
    public sealed record KeyResult(string Driver, string DeviceName, double ShownMs, int Used, int Of, double TotalMs, double MinMs, double MaxMs, double HitToMidiMs, double MidiToToneMs, string Microphone);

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
