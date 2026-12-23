namespace KeyboardPerfekt.Engine;

public sealed record ArrangerState(bool Playing, bool SyncStart, string? Section, string? Queued, string Variation, int Bar, int Bars, int Beat);

/// <summary>Begleitautomatik. Entspricht src/engine/arranger.ts; Native/Check vergleicht beide Ton für Ton.</summary>
public sealed class Arranger(Action<int, int, int> noteOn, Action<int, int> noteOff, int sampleRate)
{
    sealed record Sounding(int Ch, int Key, long On, double Off, NoteEvent Ev);

    const double ChordSettle = 0.028;
    const double Eps = 1e-6;
    public static readonly Dictionary<string, int> PartChannel = new() { ["drums"] = 9, ["perc"] = 10, ["bass"] = 11, ["ch1"] = 12, ["ch2"] = 13, ["pad"] = 14, ["phr"] = 15 };

    public Style Style { get; private set; } = null!;
    public double Tempo = 100;
    public bool SlashBass = true, AutoFill = true;
    public Action Changed = () => { };
    public Action<Style> StyleActive = _ => { };
    public Action<Track[]> TracksActive = _ => { };

    public bool Playing { get; private set; }
    public bool SyncStart { get; private set; }
    public string Variation { get; set; } = "A";
    public string? CurrentSection { get; private set; }
    public Chord? Chord { get; private set; }

    string? queued, fillAtBeat;
    Chord? pending, keyChord;
    double settle, toNext;
    readonly List<NoteEvent> deferred = [];
    Style? nextStyle;
    Section? data;
    Dictionary<int, List<NoteEvent>> current = [];
    List<Sounding> sounding = [];
    int bar, tick, seed = 1;
    long absTick;

    int BarTicks => Style.Beats * Style.Ppq;

    public ArrangerState State() => new(Playing, SyncStart, CurrentSection, fillAtBeat ?? queued, Variation, bar, data?.Bars ?? 0, Playing ? tick / Style.Ppq : 0);

    public void SetStyle(Style style)
    {
        // Im Lauf wechselt der Style am nächsten Taktanfang, das Tempo bleibt
        if (Playing) nextStyle = style;
        else { Style = style; Tempo = style.Tempo; StyleActive(style); }
        Changed();
    }

    public void SetChord(Chord c)
    {
        pending = c;
        settle = ChordSettle * sampleRate;
        if (SyncStart && !Playing) Start();
    }

    void CommitChord()
    {
        var c = pending!;
        pending = null;
        var changed = Chord != c;
        Chord = c;
        if (CurrentSection != null) keyChord ??= c;
        if (Playing && changed && data!.Prog == null && !data.Hold) Reharmonize();
        foreach (var ev in deferred) Play(ev);
        deferred.Clear();
        Changed();
    }

    Chord? ActiveChord()
    {
        if (data?.Hold == true) return keyChord ?? Chord;
        if (data?.Prog is not { } prog) return Chord;
        if ((keyChord ?? Chord) is not { } key) return null;
        var minor = key.Quality.StartsWith('m') && !key.Quality.StartsWith("maj");
        var steps = (minor ? prog.Minor : prog.Major)[bar % prog.Major.Length].Split('/');
        var part = steps[Math.Min(steps.Length - 1, tick * steps.Length / BarTicks)].Split(':');
        var root = (key.Root + int.Parse(part[0])) % 12;
        return new(root, part[1], root);
    }

    void Reharmonize()
    {
        var held = sounding.Where(s => !s.Ev.IsDrums).ToList();
        sounding.RemoveAll(s => !s.Ev.IsDrums);
        foreach (var s in held) noteOff(s.Ch, s.Key);
        var seen = new HashSet<NoteEvent>(ReferenceEqualityComparer.Instance);
        foreach (var s in held)
        {
            if (!seen.Add(s.Ev)) continue;
            var left = s.Off - absTick;
            if (left > Style.Ppq / 8 && s.Ev.Track?.Rule?.Rtr != 0) Play(s.Ev with { Len = left });
        }
    }

    public void Start()
    {
        if (Playing) return;
        var first = queued ?? Variation;
        queued = null;
        Playing = true;
        SyncStart = false;
        absTick = 0;
        toNext = 0;
        keyChord = null;
        Enter(first);
        Changed();
    }

    public void Stop()
    {
        foreach (var s in sounding) noteOff(s.Ch, s.Key);
        sounding.Clear();
        Playing = SyncStart = false;
        CurrentSection = queued = fillAtBeat = null;
        deferred.Clear();
        bar = tick = 0;
        if (nextStyle is { } s2) { nextStyle = null; SetStyle(s2); }
        Changed();
    }

    public void ToggleSync()
    {
        if (Playing) Stop();
        else { SyncStart = !SyncStart; if (!SyncStart) queued = null; }
        Changed();
    }

    public void Intro()
    {
        if (Playing) queued = queued == "intro" ? null : "intro";
        else if (queued == "intro") { queued = null; SyncStart = false; }
        else { queued = "intro"; SyncStart = true; }
        Changed();
    }

    public void Outro()
    {
        if (!Playing) return;
        fillAtBeat = null;
        queued = "outro";
        Changed();
    }

    public void SelectVariation(string v)
    {
        var changed = v != Variation;
        Variation = v;
        if (Playing && CurrentSection is not ("intro" or "outro"))
        {
            if (queued == "outro") queued = null;
            if (AutoFill && !Style.IsFill(CurrentSection!)) RequestFill(changed && v == "C" ? "fill2" : "fill1");
            else if (!Style.IsFill(CurrentSection!)) queued = v;
        }
        else if (CurrentSection == "outro") queued = v;
        Changed();
    }

    public void Fill(string id)
    {
        if (!Playing || CurrentSection is "intro" or "outro") return;
        RequestFill(id);
        Changed();
    }

    // Einsatz auf dem nächsten Schlag, auf dem letzten Schlag eines Takts erst im nächsten Takt
    void RequestFill(string id)
    {
        queued = null;
        if (tick < BarTicks - Style.Ppq) fillAtBeat = id; else queued = id;
    }

    void Enter(string id)
    {
        var was = CurrentSection;
        CurrentSection = id;
        data = Style.Sections[id];
        bar = tick = 0;
        if (id is "intro" or "outro") keyChord = pending != null ? null : Chord;
        if (was == "intro" || data.Prog != null || data.Rec != null) ReleasePitched();
        if (data.Rec != null) TracksActive(data.Rec.Tracks);
        current = Style.Compile(id, Variation, 0);
    }

    void NextBar()
    {
        tick = 0;
        bar++;
        if (nextStyle is { } s)
        {
            foreach (var n in sounding) noteOff(n.Ch, n.Key);
            sounding.Clear();
            Style = s;
            nextStyle = null;
            StyleActive(s);
            Enter(queued ?? Variation);
            queued = null;
        }
        else if (queued is { } q && (CurrentSection != "outro" || q != "outro")) { queued = null; Enter(q); }
        else if (bar >= data!.Bars)
        {
            if (CurrentSection == "outro") { Stop(); return; }
            Enter(Variation);
        }
        else
        {
            current = Style.Compile(CurrentSection!, Variation, bar);
            if (data.Prog != null) ReleasePitched();
        }
        Changed();
    }

    /// <summary>Zeit vorrücken; vor jedem Ereignis wird renderTo(Frame) aufgerufen, damit Töne an der richtigen Stelle beginnen.</summary>
    public void Run(int frames, Action<int> renderTo)
    {
        double pos = 0;
        while (pos < frames)
        {
            double next = frames;
            if (pending != null) next = Math.Min(next, pos + settle);
            if (Playing) next = Math.Min(next, pos + toNext);
            var adv = next - pos;
            if (pending != null) settle -= adv;
            if (Playing) toNext -= adv;
            pos = next;
            if (pos >= frames) break;
            var at = (int)Math.Floor(pos);
            if (pending != null && settle <= Eps) { renderTo(at); CommitChord(); }
            if (Playing && toNext <= Eps)
            {
                OnTick(at, renderTo);
                toNext += sampleRate * 60.0 / (Tempo * Style.Ppq);
            }
        }
    }

    void OnTick(int at, Action<int> renderTo)
    {
        if (tick >= BarTicks) { renderTo(at); NextBar(); if (!Playing) return; }
        if (tick % Style.Ppq == 0)
        {
            renderTo(at);
            if (fillAtBeat is { } id)
            {
                fillAtBeat = null;
                var t = tick;
                Enter(id);
                tick = t;
                // Lange Töne, die im Fill schon klingen würden, mitten im Takt aufnehmen
                if (data!.Rec != null)
                    foreach (var (start, evs) in current)
                        if (start < t)
                            foreach (var ev in evs)
                                if (!ev.IsDrums && start + ev.Len - t > Style.Ppq) Play(ev with { Len = start + ev.Len - t });
            }
            Changed();
        }
        if (data!.Prog is { } prog && tick * 2 == BarTicks && prog.Major[bar % prog.Major.Length].Contains('/')) { renderTo(at); Reharmonize(); }
        var ended = false;
        foreach (var s in sounding) if (s.Off <= absTick) { ended = true; break; }
        if (ended)
        {
            renderTo(at);
            sounding.RemoveAll(s => { if (s.Off > absTick) return false; noteOff(s.Ch, s.Key); return true; });
        }
        if (current.TryGetValue(tick, out var list))
        {
            renderTo(at);
            foreach (var ev in list) if (pending != null && !ev.IsDrums) deferred.Add(ev); else Play(ev);
        }
        tick++;
        absTick++;
    }

    void Play(NoteEvent ev)
    {
        int[] keys;
        var channel = ev.Track?.Channel ?? PartChannel[ev.Part];
        if (ev.Track is { } t)
        {
            if (t.Rule == null) keys = [ev.Key];
            else
            {
                if (ActiveChord() is not { } c || t.Chords?.Contains(c.Quality) == false || t.Roots?.Contains(c.Root) == false) return;
                keys = [t.Rule.Play(ev.Key, c, SlashBass)];
            }
        }
        else if (ev.IsDrums) keys = [ev.Drum];
        else
        {
            if (ActiveChord() is not { } c) return;
            var low = Style.Sounds[ev.Part].Low;
            if (ev.Part == "bass") keys = [Chords.BassNote(c, ev.Step, low, SlashBass)];
            else
            {
                var v = Chords.Voicing(c, low);
                if (ev.Step is 'x' or 'X') keys = v;
                else { var i = ev.Step - '1'; keys = [v[i % v.Length] + 12 * (i / v.Length)]; }
            }
        }
        // Kleine, reproduzierbare Anschlagsschwankung; rechnet wie die Web-Version in Gleitkommazahlen
        seed = (int)((long)(seed * 1103515245.0 + 12345.0) & 0x7fffffff);
        var vel = Math.Clamp(ev.Vel + (seed >> 16) % 9 - 4, 1, 127);
        foreach (var key in keys)
        {
            var dup = sounding.FindIndex(s => s.Ch == channel && s.Key == key);
            if (dup >= 0)
            {
                if (sounding[dup].On == absTick) continue;
                noteOff(channel, key);
                sounding.RemoveAt(dup);
            }
            noteOn(channel, key, vel);
            sounding.Add(new(channel, key, absTick, absTick + ev.Len, ev));
        }
    }

    void ReleasePitched() => sounding.RemoveAll(s => { if (s.Ev.IsDrums) return false; noteOff(s.Ch, s.Key); return true; });
}
