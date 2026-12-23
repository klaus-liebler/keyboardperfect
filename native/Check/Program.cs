// Spielt dasselbe Drehbuch wie tools/native/reference.ts und schreibt jede Note mit Sampleposition auf.
// "check <styles.json>" gibt das Protokoll aus; "levels <styles.json> <sf2>" misst Lautstärke und Rechenzeit.
using System.Diagnostics;
using System.Text.Json;
using KeyboardPerfekt.Engine;

var styles = JsonSerializer.Deserialize<List<Style>>(File.ReadAllText(args[1]), Style.Json)!;
const int Rate = 48000;

if (args[0] == "check")
{
    using var o = new StreamWriter(Console.OpenStandardOutput());
    foreach (var s in styles)
    {
        var log = new Log(o);
        o.WriteLine($"# {s.Id}");
        var p = new Player(log, Rate, new Settings { Mode = 3, StyleId = s.Id, Tempo = s.Tempo }, styles);
        Script.Play(s, p.Action, p.Midi, sec =>
        {
            for (var n = (int)(sec * Rate / 128); n > 0; n--) { var start = log.At; p.Run(128, f => log.At = start + f); log.At = start + 128; }
        });
        o.WriteLine($"{p.State().Chord} {p.Arranger.Playing}");
    }
    return;
}

double worst = 0;
foreach (var s in styles.Where((_, i) => i < 8 || i % 12 == 0))
{
    var smp = new Sampler(Rate);
    using (var f = File.OpenRead(args[2])) smp.Use(0, smp.Create(Sampler.ReadFont(f)));
    var p = new Player(smp, Rate, new Settings { Mode = 3, StyleId = s.Id, Tempo = s.Tempo }, styles);
    double sum = 0, cpu = 0, max = 0, peak = 0; long cnt = 0;
    var l = new float[128]; var r = new float[128];
    Script.Play(s, p.Action, p.Midi, sec =>
    {
        for (var n = (int)(sec * Rate / 128); n > 0; n--)
        {
            var done = 0;
            void To(int f) { if (f > done) { smp.Render(l.AsSpan(done, f - done), r.AsSpan(done, f - done)); done = f; } }
            var t0 = Stopwatch.GetTimestamp();
            p.Run(128, To); To(128);
            var ms = Stopwatch.GetElapsedTime(t0).TotalMilliseconds;
            cpu += ms; if (cnt > Rate) max = Math.Max(max, ms);
            for (var i = 0; i < 128; i++) { sum += l[i] * l[i]; peak = Math.Max(peak, Math.Abs(l[i])); }
            cnt += 128;
        }
    });
    worst = Math.Max(worst, max);
    Console.WriteLine($"{s.Id,-20} {10 * Math.Log10(sum / cnt):F1} dB  Spitze {peak:F2}  Last {cpu / (cnt * 1000.0 / Rate) * 100:F1} %  längster Block {max:F2} ms von 2,67");
}

sealed class Log(TextWriter o) : ISynth
{
    public long At;
    public void NoteOn(int ch, int key, int vel) => o.WriteLine($"{At} + {ch} {key} {vel}");
    public void NoteOff(int ch, int key) => o.WriteLine($"{At} - {ch} {key}");
    public void Control(int ch, int cc, int v) => o.WriteLine($"{At} c {ch} {cc} {v}");
    public void Program(int ch, int f, int b, int p) => o.WriteLine($"{At} p {ch} {f} {b} {p}");
    public void PitchBend(int ch, int v) { }
    public void SoundsOff(int ch) { }
}

static class Script
{
    public static void Play(Style s, Action<string> action, Action<int, int, int> midi, Action<double> run)
    {
        var bar = 60.0 / s.Tempo * s.Beats;
        void Down(params int[] k) { foreach (var x in k) midi(0x90, x, 90); }
        void Up(params int[] k) { foreach (var x in k) midi(0x80, x, 0); }
        action("intro"); Down(48, 52, 55); run(bar * s.Sections["intro"].Bars + 0.1);
        Up(48, 52, 55); run(bar * 0.6); Down(45, 48, 52); Down(76); run(bar);
        action("varB"); Up(45, 48, 52); Down(43, 47, 50, 53); run(bar * 2.3);
        action("fill2"); run(bar * 1.4); Up(43, 47, 50, 53); Down(52, 55, 60); run(bar * 1.1);
        action("varC"); run(bar * 2.7); action("break"); run(bar * 1.5); Up(52, 55, 60); Down(47, 50, 53, 57); run(bar);
        Up(76); action("outro"); run(bar * (s.Sections["outro"].Bars + 1.2)); Up(47, 50, 53, 57);
        action("tempoUp"); Down(46, 48); run(0.2); Up(46, 48);
    }
}
