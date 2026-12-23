using System.Text.Json;
using System.Text.Json.Nodes;

namespace KeyboardPerfect.Engine;

public interface ISynth
{
    void NoteOn(int ch, int key, int vel);
    void NoteOff(int ch, int key);
    void Control(int ch, int cc, int value);
    void Program(int ch, int font, int bank, int program);
    void PitchBend(int ch, int value);
    void SoundsOff(int ch);
}

public sealed record Voice(int Font, int Bank, int Program);

/// <summary>Gleiche Felder wie `Settings` in src/engine/engine.ts, damit die Oberfläche beide Fassungen bedienen kann.</summary>
public sealed record Settings
{
    public int Mode { get; init; } = 1;
    public int Split { get; init; } = 60;
    public Voice Right { get; init; } = new(0, 0, 0);
    public Voice Left { get; init; } = new(0, 0, 49);
    public int OctaveRight { get; init; }
    public int OctaveLeft { get; init; }
    public int Transpose { get; init; }
    public int Harmony { get; init; } = 1;
    public string ChordMode { get; init; } = "multi";
    public bool SlashBass { get; init; } = true;
    public bool AutoFill { get; init; } = true;
    public bool LeftAudible { get; init; }
    public string StyleId { get; init; } = "pop";
    public double Tempo { get; init; } = 104;
    public Dictionary<string, double> Mix { get; init; } = new()
        { ["right"] = 100, ["left"] = 80, ["drums"] = 100, ["perc"] = 100, ["bass"] = 100, ["ch1"] = 100, ["ch2"] = 100, ["pad"] = 100, ["phr"] = 100 };

    /// <summary>
    /// Teiländerung aus der Oberfläche. Das JSON wird hier gelesen, die zurückgegebene Funktion ist so billig,
    /// dass sie im Audio-Thread laufen darf.
    /// </summary>
    public static Func<Settings, Settings> Patch(JsonObject patch)
    {
        var steps = new List<Func<Settings, Settings>>();
        foreach (var (k, v) in patch)
        {
            if (v == null) continue;
            int Int() => (int)Math.Round(v.GetValue<double>());
            switch (k)
            {
                case "mode": { var x = Math.Clamp(Int(), 1, 3); steps.Add(s => s with { Mode = x }); break; }
                case "split": { var x = Int(); steps.Add(s => s with { Split = x }); break; }
                case "octaveRight": { var x = Int(); steps.Add(s => s with { OctaveRight = x }); break; }
                case "octaveLeft": { var x = Int(); steps.Add(s => s with { OctaveLeft = x }); break; }
                case "transpose": { var x = Int(); steps.Add(s => s with { Transpose = x }); break; }
                case "harmony": { var x = Int(); steps.Add(s => s with { Harmony = x }); break; }
                case "tempo": { var x = v.GetValue<double>(); steps.Add(s => s with { Tempo = x }); break; }
                case "chordMode": { var x = v.GetValue<string>(); steps.Add(s => s with { ChordMode = x }); break; }
                case "styleId": { var x = v.GetValue<string>(); steps.Add(s => s with { StyleId = x }); break; }
                case "slashBass": { var x = v.GetValue<bool>(); steps.Add(s => s with { SlashBass = x }); break; }
                case "autoFill": { var x = v.GetValue<bool>(); steps.Add(s => s with { AutoFill = x }); break; }
                case "leftAudible": { var x = v.GetValue<bool>(); steps.Add(s => s with { LeftAudible = x }); break; }
                case "right": { var x = v.Deserialize<Voice>(Style.Json)!; steps.Add(s => s with { Right = x }); break; }
                case "left": { var x = v.Deserialize<Voice>(Style.Json)!; steps.Add(s => s with { Left = x }); break; }
                case "mix":
                    var m = v.Deserialize<Dictionary<string, double>>(Style.Json)!;
                    steps.Add(s =>
                    {
                        var mix = new Dictionary<string, double>(s.Mix);
                        foreach (var (id, x) in m) if (mix.ContainsKey(id)) mix[id] = x;
                        return s with { Mix = mix };
                    });
                    break;
            }
        }
        return s => { foreach (var f in steps) s = f(s); return s; };
    }
}

public sealed record PlayerState(Settings Settings, ArrangerState Arranger, string? Chord);

/// <summary>Spielmodi und Verteilung der MIDI-Eingaben. Entspricht src/engine/engine.ts. Läuft vollständig im Audio-Thread.</summary>
public sealed class Player
{
    const int Right = 0, Left = 1, Drums = 9;
    static readonly int[] Kits = [0, 1, 2, 8, 16, 24, 25, 26, 32, 40, 48];

    public Settings Settings { get; private set; }
    public Arranger Arranger { get; }
    public bool Dirty = true;

    readonly ISynth synth;
    readonly int rate;
    readonly List<Style> styles;
    readonly Dictionary<int, List<(int Ch, int Key)>> held = [];
    readonly int[] count = new int[16 * 128];
    readonly SortedSet<int> leftKeys = [];
    readonly List<double> taps = [];
    readonly Dictionary<int, (string Sound, string Group, int Base)> channels = [];
    double sinceLeftOn = double.PositiveInfinity;
    long frames;

    public Player(ISynth synth, int sampleRate, Settings settings, IEnumerable<Style> styles)
    {
        this.synth = synth;
        rate = sampleRate;
        this.styles = [.. styles];
        Settings = settings;
        Arranger = new(synth.NoteOn, synth.NoteOff, sampleRate) { Changed = () => Dirty = true, StyleActive = StyleSounds, TracksActive = TrackSounds };
        Arranger.SetStyle(Find(settings.StyleId));
        Arranger.Tempo = settings.Tempo;
        ApplyFlags();
        ApplyVoices();
    }

    public PlayerState State() => new(Settings with { Tempo = Arranger.Tempo }, Arranger.State(), Arranger.Chord is { } c ? Chords.Name(c) : null);

    Style Find(string id) => styles.Find(s => s.Id == id) ?? styles[0];
    static int Vol(double baseVol, double mix) => (int)Math.Clamp(Math.Floor(baseVol * mix / 100 + 0.5), 0, 127);

    public void AddStyle(Style s) { styles.RemoveAll(x => x.Id == s.Id); styles.Add(s); }

    public void ApplyVoices()
    {
        SetVoice(Right, Settings.Right);
        synth.Control(Right, 91, 50);
        SetVoice(Left, Settings.Left);
        synth.Control(Left, 91, 50);
        StyleSounds(Arranger.Style);
    }

    void SetVoice(int ch, Voice v) => synth.Program(ch, v.Font, v.Bank, v.Program);

    void StyleSounds(Style s)
    {
        channels.Clear();
        if (s.Sections["A"].Rec is { } rec) { TrackSounds(rec.Tracks); return; }
        foreach (var ch in new[] { 9, 10 }) { synth.Program(ch, 0, 128, s.Kit); synth.Control(ch, 91, 25); }
        foreach (var (part, snd) in s.Sounds)
        {
            var ch = Arranger.PartChannel[part];
            synth.Program(ch, 0, snd.Bank, snd.Program);
            synth.Control(ch, 10, snd.Pan);
            synth.Control(ch, 91, snd.Reverb);
            synth.Control(ch, 93, snd.Chorus);
        }
        ApplyMix();
    }

    void TrackSounds(Track[] tracks)
    {
        foreach (var t in tracks)
        {
            var baseVol = t.Vol ?? Arranger.Style.Vol?.GetValueOrDefault(t.Group, 90) ?? 90;
            var sound = $"{t.Bank},{t.Program},{t.Pan},{baseVol},{t.Reverb},{t.Chorus}";
            if (channels.TryGetValue(t.Channel, out var old) && old.Sound == sound) continue;
            channels[t.Channel] = (sound, t.Group, baseVol);
            if (t.IsDrums) synth.Program(t.Channel, 0, 128, Kits.Contains(t.Program) ? t.Program : 0);
            else synth.Program(t.Channel, 0, t.Bank, t.Program);
            synth.Control(t.Channel, 10, t.Pan);
            synth.Control(t.Channel, 91, t.Reverb ?? (t.Group == "bass" ? 12 : t.IsDrums ? 25 : 45));
            synth.Control(t.Channel, 93, t.Chorus ?? 0);
        }
        ApplyMix();
    }

    void ApplyMix()
    {
        var s = Arranger.Style;
        var mix = Settings.Mix;
        synth.Control(Right, 7, Vol(127, mix["right"]));
        synth.Control(Left, 7, Vol(116, mix["left"]));
        if (s.Sections["A"].Rec != null) foreach (var (ch, c) in channels) synth.Control(ch, 7, Vol(c.Base, mix[c.Group]));
        else foreach (var p in Style.Parts)
            synth.Control(Arranger.PartChannel[p], 7, Vol(p switch { "drums" => s.DrumVol, "perc" => s.PercVol, _ => s.Sounds.GetValueOrDefault(p)?.Vol ?? 0 }, mix[p]));
    }

    void ApplyFlags() { Arranger.SlashBass = Settings.SlashBass; Arranger.AutoFill = Settings.AutoFill; }

    public void Configure(Settings s)
    {
        var old = Settings;
        s = s with { Split = Math.Clamp(s.Split, 1, 127), Tempo = Math.Clamp(Math.Floor(s.Tempo + 0.5), 40, 260) };
        Settings = s;
        if (s.Mode != old.Mode) { Arranger.Stop(); ReleaseAll(); }
        if (s.Right != old.Right) SetVoice(Right, s.Right);
        if (s.Left != old.Left) SetVoice(Left, s.Left);
        if (!s.Mix.All(m => old.Mix.TryGetValue(m.Key, out var v) && v == m.Value)) ApplyMix();
        if (s.StyleId != old.StyleId)
        {
            Arranger.SetStyle(Find(s.StyleId));
            Settings = s with { Tempo = Arranger.Tempo };
        }
        else if (s.Tempo != Arranger.Tempo) Arranger.Tempo = s.Tempo;
        ApplyFlags();
        Dirty = true;
    }

    void SetTempo(double t) => Configure(Settings with { Tempo = t });

    public void Action(string a)
    {
        switch (a)
        {
            case "mode1" or "mode2" or "mode3": Configure(Settings with { Mode = a[4] - '0', Tempo = Arranger.Tempo }); return;
            case "panic":
                Arranger.Stop();
                ReleaseAll();
                for (var c = 0; c < 16; c++) synth.SoundsOff(c);
                return;
            case "tap": Tap(); return;
            case "tempoUp": SetTempo(Arranger.Tempo + 2); return;
            case "tempoDown": SetTempo(Arranger.Tempo - 2); return;
            case "styleNext" or "stylePrev":
                var i = styles.FindIndex(x => x.Id == Settings.StyleId) + (a == "styleNext" ? 1 : styles.Count - 1);
                Configure(Settings with { StyleId = styles[(i + styles.Count) % styles.Count].Id, Tempo = Arranger.Tempo });
                return;
        }
        if (Settings.Mode != 3) return;
        switch (a)
        {
            case "startstop": if (Arranger.Playing) Arranger.Stop(); else Arranger.Start(); break;
            case "sync": Arranger.ToggleSync(); break;
            case "intro": Arranger.Intro(); break;
            case "outro": Arranger.Outro(); break;
            case "fill1" or "fill2" or "break": Arranger.Fill(a); break;
            case "varA" or "varB" or "varC": Arranger.SelectVariation(a[3..]); break;
            case "varNext": Arranger.SelectVariation(Arranger.Variation switch { "A" => "B", "B" => "C", _ => "A" }); break;
        }
    }

    void Tap()
    {
        var now = (double)frames / rate;
        if (taps.Count > 0 && now - taps[^1] > 2) taps.Clear();
        taps.Add(now);
        if (taps.Count > 5) taps.RemoveAt(0);
        if (taps.Count >= 3) SetTempo(60 * (taps.Count - 1) / (now - taps[0]));
    }

    /* ---------- MIDI ---------- */

    public void Midi(int status, int a, int b)
    {
        var ch = status & 15;
        switch (status & 0xf0)
        {
            case 0x90 when b > 0: KeyOn(ch, a, b); break;
            case 0x80 or 0x90: KeyOff(ch, a); break;
            case 0xe0:
                synth.PitchBend(Right, b << 7 | a);
                if (Settings.Mode == 2) synth.PitchBend(Left, b << 7 | a);
                break;
            case 0xb0 when a is 120 or 123: ReleaseAll(); break;
            case 0xb0 when a is 1 or 2 or 11 or 64 or 66 or 67 or 71 or 74:
                synth.Control(Right, a, b);
                if (Settings.Mode == 2 && a != 1) synth.Control(Left, a, b);
                break;
        }
    }

    void Sound(List<(int, int)> res, int ch, int key, int vel)
    {
        if (key is < 0 or > 127) return;
        count[ch * 128 + key]++;
        synth.NoteOn(ch, key, vel);
        res.Add((ch, key));
    }

    void KeyOn(int chan, int key, int vel)
    {
        var s = Settings;
        var id = chan * 128 + key;
        if (held.ContainsKey(id)) KeyOff(chan, key);
        var res = held[id] = [];
        // Schlagflächen senden auf Kanal 10 direkt ans Schlagzeug
        if (chan == 9) { Sound(res, Drums, key, vel); return; }
        var k = key + s.Transpose;
        if (s.Mode == 1 || key >= s.Split)
        {
            var n = k + 12 * s.OctaveRight;
            Sound(res, Right, n, vel);
            if (s.Mode == 3 && s.Harmony > 1 && Arranger.Chord is { } c)
                foreach (var h in Chords.HarmonyBelow(n, c, s.Harmony - 1)) Sound(res, Right, h, (int)Math.Floor(vel * 0.8 + 0.5));
            return;
        }
        if (s.Mode == 2) { Sound(res, Left, k + 12 * s.OctaveLeft, vel); return; }
        if (s.LeftAudible || !Arranger.Playing && !Arranger.SyncStart) Sound(res, Left, k + 12 * s.OctaveLeft, vel);
        leftKeys.Add(key);
        sinceLeftOn = 0;
        ReadChord();
    }

    void ReadChord()
    {
        if (Chords.Detect(leftKeys.Select(k => k + Settings.Transpose), Settings.ChordMode == "multi") is { } c) Arranger.SetChord(c);
    }

    void KeyOff(int chan, int key)
    {
        if (!held.Remove(chan * 128 + key, out var res)) return;
        foreach (var (ch, k) in res) if (--count[ch * 128 + k] <= 0) { count[ch * 128 + k] = 0; synth.NoteOff(ch, k); }
        // Wird direkt nach einem neuen Griff noch eine alte Taste gelöst, zählt der verbleibende Griff
        if (chan != 9 && leftKeys.Remove(key) && leftKeys.Count > 0 && sinceLeftOn < 0.12 * rate) ReadChord();
    }

    void ReleaseAll()
    {
        foreach (var id in held.Keys.ToArray()) KeyOff(id >> 7, id & 127);
        leftKeys.Clear();
        synth.Control(Right, 64, 0);
        synth.Control(Left, 64, 0);
    }

    public void Run(int n, Action<int> renderTo)
    {
        Arranger.Run(n, renderTo);
        frames += n;
        sinceLeftOn += n;
    }
}
