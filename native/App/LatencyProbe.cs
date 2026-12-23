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
            var n = Math.Min((int)(0.28 * micRate), samples.Length - from - template.Length);
            double best = 0, sum = 0;
            var at = 0;
            for (var i = 0; i < n; i++)
            {
                double c = 0;
                for (var j = 0; j < template.Length; j++) c += samples[from + i + j] * template[j];
                sum += c * c;
                if (Math.Abs(c) > best) { best = Math.Abs(c); at = i; }
            }
            if (n > 0 && best > 6 * Math.Sqrt(sum / n)) found.Add((stamps[from + at] - t) * 1000);
        }
        found.Sort();
        var head = $"{config.Driver} {config.BufferMs} ms: {o.Info.Driver}, {o.Info.DeviceName}, Puffer {1000.0 * o.Info.BufferFrames / rate:F2} ms, gerechnet {o.Info.LatencyMs} ms, längster Abstand {worst:F1} ms, Mikrofon {mic.Name}";
        return found.Count < Clicks / 2
            ? $"{head}: nur {found.Count} von {times.Count} Klicks erkannt, keine Aussage. {o.Info.Note}"
            : $"{head}: GEMESSEN Mitte {found[found.Count / 2]:F1} ms (von {found[0]:F1} bis {found[^1]:F1}, {found.Count} von {times.Count} Klicks). {o.Info.Note}";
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
            device = e.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Multimedia);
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
