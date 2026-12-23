namespace KeyboardPerfect.Engine;

/// <summary>Grundton und Basston als Tonklasse 0..11 (C = 0), Akkordtyp als Kürzel.</summary>
public sealed record Chord(int Root, string Quality, int Bass);

/// <summary>Akkorderkennung und Akkordlagen. Entspricht src/engine/chords.ts.</summary>
public static class Chords
{
    // Reihenfolge = Priorität, wenn der Basston nicht der Grundton ist
    static readonly (string Q, int[] Iv)[] Types =
    [
        ("", [0, 4, 7]), ("m", [0, 3, 7]), ("7", [0, 4, 7, 10]), ("m7", [0, 3, 7, 10]), ("maj7", [0, 4, 7, 11]),
        ("m7b5", [0, 3, 6, 10]), ("9", [0, 4, 7, 10, 2]), ("m9", [0, 3, 7, 10, 2]), ("maj9", [0, 4, 7, 11, 2]),
        ("7b9", [0, 4, 7, 10, 1]), ("6", [0, 4, 7, 9]), ("m6", [0, 3, 7, 9]), ("mMaj7", [0, 3, 7, 11]),
        ("7sus4", [0, 5, 7, 10]), ("7#5", [0, 4, 8, 10]), ("7b5", [0, 4, 6, 10]), ("add9", [0, 4, 7, 2]),
        ("madd9", [0, 3, 7, 2]), ("dim", [0, 3, 6]), ("dim7", [0, 3, 6, 9]), ("aug", [0, 4, 8]),
        ("sus4", [0, 5, 7]), ("sus2", [0, 2, 7]), ("5", [0, 7, 12]),
    ];
    // Griffe ohne Quinte
    static readonly (string Q, int[] Iv)[] Shorthand =
        [("7", [0, 4, 10]), ("m7", [0, 3, 10]), ("maj7", [0, 4, 11]), ("9", [0, 4, 10, 2]), ("m9", [0, 3, 10, 2])];

    public static readonly Dictionary<string, int[]> Qualities = Types.ToDictionary(t => t.Q, t => t.Iv);
    static readonly (string Q, int Mask)[] Table = [.. Types.Concat(Shorthand).Select(t => (t.Q, Mask(t.Iv)))];
    static readonly string[] Names = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "H"];

    static int Mask(IEnumerable<int> iv) => iv.Aggregate(0, (m, i) => m | 1 << i % 12);
    public static int Mod(int n) => (n % 12 + 12) % 12;
    static bool Black(int n) => Mod(n) is 1 or 3 or 6 or 8 or 10;

    public static string Name(Chord c)
    {
        var q = c.Quality.Replace("b5", "♭5").Replace("b9", "♭9").Replace('#', '♯');
        return Names[c.Root] + q + (c.Bass != c.Root ? "/" + Names[c.Bass] : "");
    }

    /// <param name="oneFinger">Auch Ein-Finger-Griffe erkennen</param>
    public static Chord? Detect(IEnumerable<int> keys, bool oneFinger)
    {
        int[] s = [.. keys.Distinct().Order()];
        if (s.Length == 0) return null;
        var low = s[0];
        if (oneFinger && Easy(s) is { } easy) return easy;
        int[] pcs = [.. s.Select(Mod).Distinct()];
        if (pcs.Length < (oneFinger ? 2 : 3)) return null;

        int Rel(int root) => pcs.Aggregate(0, (m, p) => m | 1 << Mod(p - root));
        var inBass = Rel(low);
        foreach (var (q, m) in Table) if (m == inBass) return Make(low, q, low);
        // add9 nur in Grundstellung, sonst würde F über G als Fadd9 gelesen
        foreach (var (q, m) in Table)
            if (!q.EndsWith("add9"))
                foreach (var p in pcs) if (Rel(p) == m) return Make(p, q, low);
        // Fremder Basston unter einem vollständigen Akkord
        var upper = s[1..];
        if (upper.Select(Mod).Distinct().Count() >= 3 && Detect(upper, false) is { } c) return c with { Bass = Mod(low) };
        return null;
    }

    static Chord Make(int note, string quality, int bass) => new(Mod(note), quality, Mod(bass));

    // Höchster Ton = Grundton; schwarze Taste links = Moll, weiße links = 7, beide = m7
    static Chord? Easy(int[] k)
    {
        var top = k[^1];
        if (k.Select(Mod).Distinct().Count() == 1) return Make(top, "", top);
        if (k.Length == 2)
        {
            var d = top - k[0];
            if (d <= 2) return Make(top, Black(k[0]) ? "m" : "7", top);
            (int, string)? r = d switch
            {
                3 => (k[0], "m"), 4 or 7 => (k[0], ""), 5 or 8 => (top, ""), 9 => (top, "m"),
                10 => (k[0], "7"), 11 => (k[0], "maj7"), _ => null,
            };
            return r is var (n, q) ? Make(n, q, n) : null;
        }
        return k.Length == 3 && top - k[0] <= 3 ? Make(top, "m7", top) : null;
    }

    static int[] Pcs(Chord c) => [.. Qualities[c.Quality].Select(i => Mod(c.Root + i)).Distinct()];

    /// <summary>Akkordlage im Fenster [low, low+11], dadurch bleiben Wechsel eng geführt.</summary>
    public static int[] Voicing(Chord c, int low) => [.. Pcs(c).Select(p => low + Mod(p - low)).Order()];

    public static int BassNote(Chord c, char step, int low, bool slash)
    {
        var iv = Qualities[c.Quality];
        int Has(int fallback, params int[] o) { foreach (var x in o) if (iv.Contains(x)) return x; return fallback; }
        var bass = low + Mod((slash ? c.Bass : c.Root) - low);
        var root = low + Mod(c.Root - low);
        var fifth = Has(7, 7, 6, 8);
        return step switch
        {
            '1' => bass, '8' => bass + 12, 'a' => bass - 1, 'b' => bass - 2,
            '3' => root + Has(7, 4, 3, 5, 2), '5' => root + fifth,
            'l' => root + fifth - 12 >= low - 5 ? root + fifth - 12 : root + fifth,
            '6' => root + Has(iv.Contains(3) ? 10 : 9, 9), '7' => root + Has(10, 10, 11, 9),
            _ => throw new ArgumentException($"Unbekannte Bassstufe \"{step}\""),
        };
    }

    public static List<int> HarmonyBelow(int note, Chord c, int count)
    {
        var pcs = Pcs(c);
        var res = new List<int>();
        var last = note;
        for (var n = note - 3; n > note - 24 && res.Count < count; n--)
            if (pcs.Contains(Mod(n)) && last - n >= 3) { res.Add(n); last = n; }
        return res;
    }
}
