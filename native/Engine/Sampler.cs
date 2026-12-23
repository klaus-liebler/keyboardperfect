using MeltySynth;

namespace KeyboardPerfect.Engine;

/// <summary>Klangerzeugung mit MeltySynth. Ein zweiter Synthesizer spielt den eigenen Klangsatz des Nutzers.</summary>
public sealed class Sampler(int sampleRate) : ISynth
{
    // 32 Samples = 0,7 ms: so grob rastern Tonanfänge innerhalb eines Audiopuffers höchstens
    const int Block = 32;
    readonly Synthesizer?[] synths = new Synthesizer?[2];
    readonly int[] fontOf = new int[16];
    float[] l2 = [], r2 = [];

    public static SoundFont ReadFont(Stream s) => new(s);

    public Synthesizer Create(SoundFont font)
    {
        var s = new Synthesizer(font, new SynthesizerSettings(sampleRate) { BlockSize = Block, MaximumPolyphony = 160 }) { MasterVolume = 1.0f };
        return s;
    }

    public void Use(int slot, Synthesizer s) => synths[slot] = s;
    Synthesizer? For(int ch) => synths[fontOf[ch]] ?? synths[0];

    public void NoteOn(int ch, int key, int vel) => For(ch)?.NoteOn(ch, key, vel);
    public void NoteOff(int ch, int key) { foreach (var s in synths) s?.NoteOff(ch, key); }
    public void Control(int ch, int cc, int value) { foreach (var s in synths) s?.ProcessMidiMessage(ch, 0xB0, cc, value); }
    public void PitchBend(int ch, int value) { foreach (var s in synths) s?.ProcessMidiMessage(ch, 0xE0, value & 127, value >> 7); }
    public void SoundsOff(int ch) { foreach (var s in synths) s?.NoteOffAll(ch, true); }

    public void Program(int ch, int font, int bank, int program)
    {
        fontOf[ch] = synths[font] != null ? font : 0;
        var s = For(ch);
        // Kanal 10 (Index 9) ist in MeltySynth fest das Schlagzeug und zählt die Bank selbst um 128 hoch
        s?.ProcessMidiMessage(ch, 0xB0, 0, ch == 9 ? bank - 128 : bank);
        s?.ProcessMidiMessage(ch, 0xC0, program, 0);
    }

    public void Render(Span<float> left, Span<float> right)
    {
        if (synths[0] is not { } main) { left.Clear(); right.Clear(); return; }
        main.Render(left, right);
        if (synths[1] is not { } own) return;
        if (l2.Length < left.Length) { l2 = new float[left.Length]; r2 = new float[left.Length]; }
        var a = l2.AsSpan(0, left.Length);
        var b = r2.AsSpan(0, left.Length);
        own.Render(a, b);
        for (var i = 0; i < a.Length; i++) { left[i] += a[i]; right[i] += b[i]; }
    }

    /// <summary>Weiche Begrenzung oberhalb von 0,7.</summary>
    public static float Limit(Span<float> buf, float gain)
    {
        var peak = 0f;
        for (var i = 0; i < buf.Length; i++)
        {
            var x = buf[i] * gain;
            var a = Math.Abs(x);
            if (a > peak) peak = a;
            buf[i] = a <= 0.7f ? x : Math.Sign(x) * (0.7f + 0.3f * MathF.Tanh((a - 0.7f) / 0.3f));
        }
        return peak;
    }
}
