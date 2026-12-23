using System.Text.Json;

namespace KeyboardPerfect.Engine;

/// <summary>Regel, nach der eine aufgezeichnete Spur dem Akkord folgt. Siehe src/engine/transpose.ts.</summary>
public sealed class Rule
{
    public int Root { get; set; }
    public string Quality { get; set; } = "maj7";
    public string Move { get; set; } = "near";
    public string Table { get; set; } = "chord";
    public int High { get; set; } = 6;
    public int Lo { get; set; }
    public int Hi { get; set; } = 127;
    public int? Rtr { get; set; }

    static int? Pick(int[] iv, params int[] c) { foreach (var x in c) if (iv.Contains(x)) return x; return null; }

    int Map(int rel, string target)
    {
        if (Table == "bypass") return rel;
        int[] s = Chords.Qualities[Quality], t = Chords.Qualities[target];
        var minor = t.Contains(3);
        if (Table is "melodicMinor" or "harmonicMinor")
        {
            if (!minor) return rel;
            if (rel == 4) return 3;
            return rel == 9 && Table == "harmonicMinor" ? 8 : rel;
        }
        int? sThird = Pick(s, 4, 3, 5, 2), sFifth = Pick(s, 7, 6, 8), sSeventh = Pick(s, 10, 11, 9);
        int? tThird = Pick(t, 4, 3, 5, 2), tFifth = Pick(t, 7, 6, 8), tSeventh = Pick(t, 10, 11, 9);
        if (rel == 0) return 0;
        if (rel == sThird) return tThird ?? 7;
        if (rel == sFifth) return tFifth ?? 7;
        if (rel == sSeventh && rel >= 10) return tSeventh ?? (Table == "chord" ? 12 : minor ? 10 : 11);
        if (rel == 2) return t.Contains(1) ? 1 : 2;
        if (rel == 4 && minor) return 3;
        if (rel == 9) return tFifth is 6 or 8 ? 8 : 9;
        return rel;
    }

    public int Play(int key, Chord chord, bool slashBass)
    {
        var rel = Chords.Mod(key - Root);
        var iv = Map(rel, chord.Quality);
        var root = Table == "bass" && rel == 0 && slashBass ? chord.Bass : chord.Root;
        int res;
        if (Move == "near") res = key + Chords.Mod(root + iv - key + 6) - 6;
        else
        {
            var shift = Chords.Mod(root - Root);
            if (root > High) shift -= 12;
            res = key + shift + iv - rel;
        }
        while (res < Lo) res += 12;
        while (res > Hi) res -= 12;
        return res;
    }
}

public sealed class Track
{
    public string Group { get; set; } = "";
    public int Channel { get; set; }
    public int Bank { get; set; }
    public int Program { get; set; }
    public int Pan { get; set; } = 64;
    public int? Vol { get; set; }
    public int? Reverb { get; set; }
    public int? Chorus { get; set; }
    public Rule? Rule { get; set; }
    public HashSet<string>? Chords { get; set; }
    public HashSet<int>? Roots { get; set; }
    public bool IsDrums => Group is "drums" or "perc";
}

/// <summary>Je Takt flache Fünfergruppen: Tick, Spur, Taste, Anschlag, Länge</summary>
public sealed class Recording
{
    public Track[] Tracks { get; set; } = [];
    public int[][] Bars { get; set; } = [];
}

public sealed class Progression
{
    public string[] Major { get; set; } = [];
    public string[] Minor { get; set; } = [];
}

public sealed class Section
{
    public int Bars { get; set; } = 1;
    public Dictionary<string, string>? Drums { get; set; }
    public Dictionary<string, string>? Perc { get; set; }
    public string? Bass { get; set; }
    public string? Ch1 { get; set; }
    public string? Ch2 { get; set; }
    public string? Pad { get; set; }
    public string? Phr { get; set; }
    public Recording? Rec { get; set; }
    public bool Hold { get; set; }
    public Progression? Prog { get; set; }

    public string? Pattern(string part) => part switch { "bass" => Bass, "ch1" => Ch1, "ch2" => Ch2, "pad" => Pad, "phr" => Phr, _ => null };
}

public sealed class PartSound
{
    public int Program { get; set; }
    public int Bank { get; set; }
    public int Vol { get; set; }
    public int Pan { get; set; } = 64;
    public int Reverb { get; set; } = 15;
    public int Chorus { get; set; }
    public int Low { get; set; }
    public double Gate { get; set; } = 0.92;
}

public sealed record NoteEvent(string Part, char Step, int Vel, double Len, int Drum = 0, Track? Track = null, int Key = 0)
{
    public bool IsDrums => Part is "drums" or "perc";
}

/// <summary>Style im selben Format wie src/engine/style.ts; wird als JSON übernommen.</summary>
public sealed class Style
{
    public const int Ppq = 480;
    public static readonly string[] Parts = ["drums", "perc", "bass", "ch1", "ch2", "pad", "phr"];
    static readonly string[] Pitched = ["bass", "ch1", "ch2", "pad", "phr"];
    public static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = false };

    static readonly Dictionary<string, int> DrumKeys = new()
    {
        ["kick"] = 36, ["snare"] = 38, ["rim"] = 37, ["clap"] = 39, ["hat"] = 42, ["pedal"] = 44, ["open"] = 46, ["crash"] = 49, ["ride"] = 51,
        ["bell"] = 53, ["splash"] = 55, ["tomL"] = 45, ["tomM"] = 47, ["tomH"] = 50, ["floor"] = 41, ["brush"] = 38, ["swish"] = 40, ["tamb"] = 54,
        ["cowbell"] = 56, ["congaM"] = 62, ["congaH"] = 63, ["congaL"] = 64, ["shaker"] = 70, ["cabasa"] = 69, ["clave"] = 75, ["guiro"] = 73,
        ["triangle"] = 81, ["triangleM"] = 80, ["bongoH"] = 60, ["bongoL"] = 61, ["timbale"] = 65,
    };

    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public int Tempo { get; set; }
    public int Beats { get; set; }
    public int Grid { get; set; }
    public int Kit { get; set; }
    public int DrumVol { get; set; }
    public int PercVol { get; set; }
    public Dictionary<string, PartSound> Sounds { get; set; } = [];
    public Dictionary<string, Section> Sections { get; set; } = [];
    public Dictionary<string, int>? Vol { get; set; }

    public static bool IsFill(string s) => s is "fill1" or "fill2" or "break";
    static string[] SplitBars(string p) => [.. p.Split('|').Select(b => b.Replace(" ", ""))];
    static int Round(double x) => (int)Math.Floor(x + 0.5);

    /// <summary>Einen Takt in Ereignisse je Tick übersetzen.</summary>
    public Dictionary<int, List<NoteEvent>> Compile(string id, string variation, int bar)
    {
        var sec = Sections[id];
        var res = new Dictionary<int, List<NoteEvent>>();
        var step = (double)Ppq / Grid;
        void Add(int tick, NoteEvent ev) { if (!res.TryGetValue(tick, out var l)) res[tick] = l = []; l.Add(ev); }

        foreach (var (part, pats) in new[] { ("drums", sec.Drums), ("perc", sec.Perc) })
            foreach (var (drum, pat) in pats ?? [])
            {
                var bars = SplitBars(pat);
                var row = bars[bar % bars.Length];
                for (var i = 0; i < row.Length; i++)
                    if (row[i] != '.')
                        Add(Round(i * step), new(part, row[i], row[i] switch { 'X' => 118, 'x' => 98, 'o' => 72, _ => 42 }, step, DrumKeys[drum]));
            }

        // Fill-ins ohne eigene Tonspuren lassen die laufende Variation weiterspielen
        var main = Sections[variation];
        var fill = id is "fill1" or "fill2";
        var rec = sec.Rec ?? (fill ? main.Rec : null);
        if (rec != null)
        {
            var e = rec.Bars[bar % rec.Bars.Length];
            for (var i = 0; i + 4 < e.Length; i += 5)
            {
                var t = rec.Tracks[e[i + 1]];
                if (t.IsDrums && rec != sec.Rec) continue;
                Add(e[i], new(t.Group, ' ', e[i + 3], e[i + 4], 0, t, e[i + 2]));
            }
        }
        foreach (var part in Pitched)
        {
            var pat = sec.Pattern(part) ?? (fill ? main.Pattern(part) : null);
            if (string.IsNullOrEmpty(pat) || !Sounds.TryGetValue(part, out var sound)) continue;
            var bars = SplitBars(pat);
            var all = string.Concat(bars);
            var n = Beats * Grid;
            var from = bar % bars.Length * n;
            for (var i = 0; i < n; i++)
            {
                var ch = all[from + i];
                if (ch is '.' or '-') continue;
                var len = 1;
                while (from + i + len < all.Length && all[from + i + len] == '-') len++;
                var vel = ch == 'X' ? 108 : i == 0 ? 98 : i % Grid == 0 ? 90 : 82;
                Add(Round(i * step), new(part, ch, vel, Math.Max(1, Round(len * step * sound.Gate))));
            }
        }
        return res;
    }
}
