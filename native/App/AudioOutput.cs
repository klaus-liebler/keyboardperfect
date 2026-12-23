using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace KeyboardPerfect;

/// <param name="Driver">exclusive, shared, asio</param>
/// <param name="Device">Geräte-ID bzw. Name des ASIO-Treibers, leer = Standardgerät</param>
/// <param name="BufferMs">Gewünschter Puffer, 0 = kleinster möglicher</param>
/// <param name="Auto">Puffer bei Aussetzern selbst vergrößern</param>
public sealed record AudioConfig(string Driver = "exclusive", string Device = "", double BufferMs = 0, bool Auto = true);

public sealed record AudioDevice(string Id, string Name, bool Bluetooth);

/// <param name="LatencyMs">Zeit vom Berechnen eines Tons bis zur Übergabe an den Wandler, geschätzt aus den Puffern</param>
public sealed record AudioInfo(string Driver, string DeviceName, bool Bluetooth, int SampleRate, int BufferFrames, double LatencyMs, string Note);

public delegate void RenderCallback(Span<float> left, Span<float> right);

public abstract class AudioOutput : IDisposable
{
    public AudioInfo Info { get; protected set; } = null!;
    /// <summary>Zu spät gelieferte Puffer, hörbar als Knacken</summary>
    public int Dropouts;
    /// <summary>Gerät abgezogen, von Windows entzogen oder Treiber neu gestartet</summary>
    public Action<string>? Failed;

    public abstract void Start(RenderCallback render);
    public abstract void Dispose();

    public static List<AudioDevice> Devices()
    {
        if (!OperatingSystem.IsWindows()) return [];
        using var e = new MMDeviceEnumerator();
        return [.. e.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active).Select(d => new AudioDevice(d.ID, d.FriendlyName, IsBluetooth(d)))];
    }

    public static string[] AsioDrivers()
    {
        if (!OperatingSystem.IsWindows()) return [];
        try { return AsioDevice.GetDriverNames(); } catch { return []; }
    }

    // DEVPKEY_Device_EnumeratorName: BTHENUM, BTHHFENUM oder BTHLEENUM bei Bluetooth
    static readonly PropertyKey Enumerator = new(new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), 24);
    internal static bool IsBluetooth(MMDevice d)
    {
        try { return d.Properties.TryGetValue<string>(Enumerator, out var v) && v?.StartsWith("BTH", StringComparison.OrdinalIgnoreCase) == true; }
        catch { return false; }
    }

    /// <summary>Öffnet die gewünschte Ausgabe; klappt sie nicht, die jeweils nächstbeste.</summary>
    public static AudioOutput Open(AudioConfig c)
    {
        if (!OperatingSystem.IsWindows()) return new SilentOutput();
        var notes = new List<string>();
        if (c.Driver == "asio")
        {
            try { return new AsioOutput(c); }
            catch (Exception e) { notes.Add($"ASIO-Treiber „{c.Device}“ lässt sich nicht öffnen: {e.Message}"); c = new("exclusive", "", c.BufferMs); }
        }
        if (c.Driver == "exclusive")
        {
            try { return new WasapiOutput(c, true, notes); }
            catch (Exception e) { notes.Add($"Exklusiver Zugriff nicht möglich, deshalb gemeinsame Ausgabe: {Explain(e)}"); }
        }
        return new WasapiOutput(c, false, notes);
    }

    static string Explain(Exception e) => (uint)e.HResult switch
    {
        0x8889000A => "Ein anderes Programm benutzt das Gerät gerade exklusiv.",
        0x8889000E => "Windows erlaubt für dieses Gerät keinen exklusiven Zugriff (Soundeinstellungen, Eigenschaften, Erweitert).",
        0x88890008 => "Das Gerät unterstützt kein passendes Tonformat.",
        _ => e.Message,
    };
}

/// <summary>Direkte WASAPI-Ausgabe, ereignisgesteuert, ohne Zwischenpuffer.</summary>
public sealed partial class WasapiOutput : AudioOutput
{
    readonly MMDevice device;
    readonly AudioClient client;
    readonly WaveFormat format;
    readonly AutoResetEvent signal = new(false);
    readonly bool exclusive;
    readonly int bufferFrames, periodFrames;
    Thread? thread;
    volatile bool stop;
    volatile float volume = 1;
    Timer? volumeTimer;

    /// <summary>
    /// Ohne Lautstärkesteller in der Hardware übergeht der exklusive Zugriff den Windows-Lautstärkeregler.
    /// Dann den Reglerstand selbst anwenden, damit es nicht unerwartet laut wird.
    /// </summary>
    void FollowVolume()
    {
        try
        {
            var v = device.AudioEndpointVolume;
            if (v.HardwareSupport.HasFlag(EEndpointHardwareSupport.Volume)) return;
            void Read() { try { volume = v.Mute ? 0 : MathF.Pow(10, v.MasterVolumeLevel / 20); } catch { } }
            Read();
            volumeTimer = new(_ => Read(), null, 150, 150);
        }
        catch { }
    }

    public WasapiOutput(AudioConfig c, bool exclusive, List<string> notes)
    {
        this.exclusive = exclusive;
        using var e = new MMDeviceEnumerator();
        MMDevice? d = null;
        if (c.Device != "") try { d = e.GetDevice(c.Device); if (d.State != DeviceState.Active) d = null; } catch { d = null; }
        if (c.Device != "" && d == null) notes.Add("Das gewählte Ausgabegerät ist nicht da, deshalb Standardgerät.");
        device = d ?? e.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
        double latency;
        if (exclusive)
        {
            (client, format, bufferFrames) = OpenExclusive(c.BufferMs);
            periodFrames = bufferFrames;
            // Ein Puffer klingt, der nächste wird gefüllt
            latency = 2.0 * bufferFrames / format.SampleRate * 1000;
        }
        else
        {
            (client, format, periodFrames) = OpenShared(c.BufferMs, notes);
            bufferFrames = client.BufferSize;
            latency = (2.0 * periodFrames / format.SampleRate + client.StreamLatency / 1e7) * 1000;
        }
        if (exclusive) FollowVolume();
        client.SetEventHandle(signal.SafeWaitHandle.DangerousGetHandle());
        Info = new(exclusive ? "exclusive" : "shared", device.FriendlyName, IsBluetooth(device), format.SampleRate, periodFrames, Math.Round(latency, 1), string.Join(" ", notes));
    }

    static readonly Guid Pcm = new("00000001-0000-0010-8000-00aa00389b71");
    const int NotAligned = unchecked((int)0x88890019);

    (AudioClient, WaveFormat, int) OpenExclusive(double ms)
    {
        var probe = device.CreateAudioClient();
        var mix = probe.MixFormat;
        Exception? last = null;
        try
        {
            foreach (var rate in new[] { mix.SampleRate, 48000, 44100 }.Distinct())
                foreach (var channels in new[] { 2, mix.Channels }.Distinct())
                    foreach (var f in Formats(rate, channels))
                    {
                        if (!probe.IsFormatSupported(AudioClientShareMode.Exclusive, f)) continue;
                        try { return InitExclusive(f, Math.Max(probe.MinimumDevicePeriod, (long)(ms * 10000))); }
                        catch (Exception e) { last = e; }
                    }
        }
        finally { probe.Dispose(); }
        throw last ?? new COMException("Kein passendes Tonformat", unchecked((int)0x88890008));
    }

    static IEnumerable<WaveFormat> Formats(int rate, int channels)
    {
        var mask = channels == 2 ? 3 : (1 << channels) - 1;
        yield return new WaveFormatExtensible(rate, 32, channels, Pcm, 32, mask);
        yield return new WaveFormatExtensible(rate, 32, channels, Pcm, 24, mask);
        yield return new WaveFormatExtensible(rate, 24, channels, Pcm, 24, mask);
        yield return new WaveFormatExtensible(rate, 16, channels, Pcm, 16, mask);
        if (channels == 2) yield return new WaveFormat(rate, 16, 2);
    }

    (AudioClient, WaveFormat, int) InitExclusive(WaveFormat f, long period)
    {
        for (var attempt = 0; ; attempt++)
        {
            var c = device.CreateAudioClient();
            try
            {
                c.Initialize(AudioClientShareMode.Exclusive, AudioClientStreamFlags.EventCallback, period, period, f, Guid.Empty);
                return (c, f, c.BufferSize);
            }
            catch (Exception e) when (e.HResult == NotAligned && attempt == 0)
            {
                // Der Treiber nennt jetzt die passende Puffergröße; damit neu versuchen
                period = (long)(10000000.0 * c.BufferSize / f.SampleRate + 0.5);
                c.Dispose();
            }
            catch { c.Dispose(); throw; }
        }
    }

    (AudioClient, WaveFormat, int) OpenShared(double ms, List<string> notes)
    {
        // Zuerst am Klangverbesserer des Notebooks vorbei (Raw), der oft selbst verzögert
        foreach (var raw in new[] { true, false })
        {
            var a = device.CreateAudioClient();
            try
            {
                if (!a.SupportsAudioClient3) { a.Dispose(); break; }
                a.SetClientProperties(AudioStreamCategory.Media, raw ? AudioClientStreamOptions.Raw : AudioClientStreamOptions.None);
                var mix = a.MixFormat;
                var p = a.GetSharedModeEnginePeriod(mix);
                var want = Math.Max(p.ChooseLowestLatencyPeriod(), (uint)(ms / 1000 * mix.SampleRate) / p.FundamentalPeriodInFrames * p.FundamentalPeriodInFrames);
                want = Math.Min(want, p.MaxPeriodInFrames);
                a.InitializeSharedAudioStream(AudioClientStreamFlags.EventCallback, want, mix, Guid.Empty);
                if (!raw) notes.Add("Das Gerät lässt sich nur mit Klangeffekten ansprechen.");
                return (a, mix, (int)want);
            }
            catch { a.Dispose(); }
        }
        var c = device.CreateAudioClient();
        var f = c.MixFormat;
        c.Initialize(AudioClientShareMode.Shared, AudioClientStreamFlags.EventCallback, 200000, 0, f, Guid.Empty);
        return (c, f, (int)(c.DefaultDevicePeriod * f.SampleRate / 10000000));
    }

    public override void Start(RenderCallback render)
    {
        thread = new Thread(() => Loop(render)) { IsBackground = true, Priority = ThreadPriority.Highest, Name = "Audio" };
        thread.Start();
    }

    [LibraryImport("avrt.dll", StringMarshalling = StringMarshalling.Utf16)]
    private static partial nint AvSetMmThreadCharacteristicsW(string task, ref uint index);

    void Loop(RenderCallback render)
    {
        uint task = 0;
        AvSetMmThreadCharacteristicsW("Pro Audio", ref task);
        var left = new float[bufferFrames];
        var right = new float[bufferFrames];
        var write = Writer(format);
        try
        {
            var rc = client.AudioRenderClient;
            void Fill(int n)
            {
                render(left.AsSpan(0, n), right.AsSpan(0, n));
                if (volume is var g && g != 1) for (var i = 0; i < n; i++) { left[i] *= g; right[i] *= g; }
                write(rc.GetBuffer(n), left, right, n);
                rc.ReleaseBuffer(n, AudioClientBufferFlags.None);
            }
            Fill(exclusive ? bufferFrames : Math.Min(periodFrames, bufferFrames));
            client.Start();
            var last = Stopwatch.GetTimestamp();
            var limit = 1.9 * periodFrames / format.SampleRate;
            var warm = 0;
            while (!stop)
            {
                if (!signal.WaitOne(2000)) throw new TimeoutException("Das Ausgabegerät antwortet nicht mehr.");
                var now = Stopwatch.GetTimestamp();
                if (++warm > 50 && Stopwatch.GetElapsedTime(last, now).TotalSeconds > limit) Interlocked.Increment(ref Dropouts);
                last = now;
                // Im gemeinsamen Betrieb nur bis zwei Perioden vorausfüllen, mehr wäre unnötige Verzögerung
                var n = exclusive ? bufferFrames : Math.Min(bufferFrames, 2 * periodFrames) - client.CurrentPadding;
                if (n > 0) Fill(n);
            }
            client.Stop();
        }
        catch (Exception e) { if (!stop) Task.Run(() => Failed?.Invoke(e.Message)); }
    }

    delegate void WriteSamples(nint dest, float[] l, float[] r, int frames);

    static unsafe WriteSamples Writer(WaveFormat f)
    {
        var ch = f.Channels;
        var isFloat = f.Encoding == WaveFormatEncoding.IeeeFloat || f is WaveFormatExtensible x && x.SubFormat != Pcm;
        void Each(int n, float[] l, float[] r, Action<int, float> put)
        {
            for (int i = 0, o = 0; i < n; i++)
                for (var c = 0; c < ch; c++, o++) put(o, c == 0 ? l[i] : c == 1 ? r[i] : 0);
        }
        return (isFloat, f.BitsPerSample) switch
        {
            (true, 32) => (d, l, r, n) => { var p = (float*)d; Each(n, l, r, (o, v) => p[o] = v); },
            (false, 32) => (d, l, r, n) => { var p = (int*)d; Each(n, l, r, (o, v) => p[o] = (int)(v * 2147483000.0)); },
            (false, 24) => (d, l, r, n) =>
            {
                var p = (byte*)d;
                Each(n, l, r, (o, v) => { var s = (int)(v * 8388607); p[3 * o] = (byte)s; p[3 * o + 1] = (byte)(s >> 8); p[3 * o + 2] = (byte)(s >> 16); });
            },
            (false, 16) => (d, l, r, n) => { var p = (short*)d; Each(n, l, r, (o, v) => p[o] = (short)(v * 32767)); },
            _ => throw new NotSupportedException($"Tonformat {f} wird nicht unterstützt."),
        };
    }

    public override void Dispose()
    {
        if (stop) return;
        stop = true;
        signal.Set();
        thread?.Join(1500);
        volumeTimer?.Dispose();
        client.Dispose();
        device.Dispose();
        signal.Dispose();
    }
}

public sealed class AsioOutput : AudioOutput
{
    readonly AsioDevice device;
    readonly Source source;

    public AsioOutput(AudioConfig c)
    {
        var name = c.Device != "" ? c.Device : AsioDevice.GetDriverNames().FirstOrDefault() ?? throw new InvalidOperationException("Es ist kein ASIO-Treiber installiert.");
        device = AsioDevice.Open(name);
        try
        {
            var rate = device.CurrentSampleRate > 0 ? device.CurrentSampleRate : 48000;
            source = new(rate);
            var cap = device.Capabilities;
            int? size = null;
            if (c.BufferMs > 0)
            {
                // Nur Größen anbieten, die der Treiber laut eigener Angabe annimmt
                var want = (int)(c.BufferMs / 1000 * rate);
                var step = cap.BufferGranularity;
                size = step == -1 ? (int)System.Numerics.BitOperations.RoundUpToPowerOf2((uint)want)
                    : step > 0 ? cap.BufferMinSize + (want - cap.BufferMinSize + step - 1) / step * step : cap.BufferPreferredSize;
                size = Math.Clamp(size.Value, cap.BufferMinSize, cap.BufferMaxSize);
            }
            device.InitPlayback(new AsioPlaybackOptions { Source = source, BufferSize = size, AutoStopOnEndOfStream = false });
            device.DriverResetRequest += (_, _) => Failed?.Invoke("Der ASIO-Treiber wurde umgestellt.");
            device.ResyncOccurred += (_, _) => Interlocked.Increment(ref Dropouts);
            device.Stopped += (_, a) => { if (a.Exception != null) Failed?.Invoke(a.Exception.Message); };
            Info = new("asio", name, false, rate, device.FramesPerBuffer, Math.Round(1000.0 * (device.FramesPerBuffer + device.OutputLatencySamples) / rate, 1), "");
        }
        catch { device.Dispose(); throw; }
    }

    public override void Start(RenderCallback render) { source.Render = render; device.Start(); }
    public override void Dispose() { try { device.Stop(); } catch { } device.Dispose(); }

    sealed class Source(int rate) : IWaveProvider
    {
        public RenderCallback? Render;
        float[] l = new float[4096], r = new float[4096];
        public WaveFormat WaveFormat { get; } = WaveFormat.CreateIeeeFloatWaveFormat(rate, 2);
        public int Read(Span<byte> buffer)
        {
            var res = MemoryMarshal.Cast<byte, float>(buffer);
            var n = res.Length / 2;
            if (l.Length < n) { l = new float[n]; r = new float[n]; }
            if (Render == null) res.Clear();
            else
            {
                Render(l.AsSpan(0, n), r.AsSpan(0, n));
                for (var i = 0; i < n; i++) { res[2 * i] = l[i]; res[2 * i + 1] = r[i]; }
            }
            return n * 8;
        }
    }
}

/// <summary>Ersatz ohne Tonausgabe für Tests außerhalb von Windows.</summary>
public sealed class SilentOutput : AudioOutput
{
    volatile bool stop;
    Thread? thread;
    public SilentOutput() => Info = new("silent", "Testausgabe", false, 48000, 144, 6, "");
    public override void Start(RenderCallback render)
    {
        thread = new(() =>
        {
            float[] l = new float[144], r = new float[144];
            var t = Stopwatch.StartNew();
            using var rec = Environment.GetEnvironmentVariable("KP_AUFNAHME") is { } file ? File.Create(file) : null;
            for (long n = 0; !stop; n += 144)
            {
                render(l, r);
                rec?.Write(MemoryMarshal.AsBytes<float>(l));
                var wait = n * 1000.0 / 48000 - t.Elapsed.TotalMilliseconds;
                if (wait > 1) Thread.Sleep((int)wait);
            }
        }) { IsBackground = true };
        thread.Start();
    }
    public override void Dispose() { stop = true; thread?.Join(500); }
}
