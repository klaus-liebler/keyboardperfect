using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace KeyboardPerfect;

/// <summary>MIDI-Eingänge über WinMM. Kurze Meldungen gehen ohne Umweg aus dem Treiber-Rückruf an den Empfänger.</summary>
public sealed unsafe partial class MidiInput : IDisposable
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Caps { public ushort Mid, Pid; public uint Version; public fixed char Name[32]; public uint Support; }

    [StructLayout(LayoutKind.Sequential)]
    struct Header { public byte* Data; public uint Length, Recorded; public nint User; public uint Flags; public nint Next, Reserved; public uint Offset; public fixed long Reserved2[8]; }

    [LibraryImport("winmm.dll")] private static partial uint midiInGetNumDevs();
    [LibraryImport("winmm.dll")] private static partial uint midiInGetDevCapsW(nuint id, Caps* caps, uint size);
    [LibraryImport("winmm.dll")] private static partial uint midiInOpen(nint* handle, uint id, delegate* unmanaged<nint, uint, nint, nint, nint, void> callback, nint instance, uint flags);
    [LibraryImport("winmm.dll")] private static partial uint midiInPrepareHeader(nint h, Header* hdr, uint size);
    [LibraryImport("winmm.dll")] private static partial uint midiInUnprepareHeader(nint h, Header* hdr, uint size);
    [LibraryImport("winmm.dll")] private static partial uint midiInAddBuffer(nint h, Header* hdr, uint size);
    [LibraryImport("winmm.dll")] private static partial uint midiInStart(nint h);
    [LibraryImport("winmm.dll")] private static partial uint midiInReset(nint h);
    [LibraryImport("winmm.dll")] private static partial uint midiInClose(nint h);

    const uint CallbackFunction = 0x30000, MimData = 0x3C3, MimLongData = 0x3C4;

    sealed class Port(MidiInput owner, string name)
    {
        public readonly MidiInput Owner = owner;
        public readonly string Name = name;
        public nint Handle;
        public GCHandle Self;
        public Header* Hdr;
        public long Started;
        public volatile bool Closing;
    }

    readonly Action<int, int, int> message;
    readonly Action<byte[]> sysex;
    readonly Dictionary<string, Port> open = [];
    // SysEx-Puffer dürfen nicht im Treiber-Rückruf zurückgegeben werden
    readonly BlockingCollection<Port> returned = [];
    readonly Timer? poll;
    readonly Lock gate = new();
    string wanted = "";
    string known = "";

    /// <summary>Namen aller Eingänge, benutzte Eingänge, Fehlertext</summary>
    public Action<string[], string[], string>? Changed;
    /// <summary>Alter der letzten Meldung bei Ankunft, laut Zeitstempel von Windows</summary>
    public double LagMs { get; private set; }
    public (string[] All, string[] Used, string Error) Current { get; private set; } = ([], [], "");

    public MidiInput(Action<int, int, int> message, Action<byte[]> sysex)
    {
        this.message = message;
        this.sysex = sysex;
        if (!OperatingSystem.IsWindows()) return;
        new Thread(ReturnBuffers) { IsBackground = true }.Start();
        // WinMM meldet Ein- und Ausstecken nicht, deshalb regelmäßig nachsehen
        poll = new(_ => Refresh(false), null, 0, 1500);
    }

    /// <summary>Nur diesen Eingang benutzen, leer = alle</summary>
    public void Select(string name) { wanted = name; if (OperatingSystem.IsWindows()) Refresh(true); }

    /// <summary>Meldung so behandeln, als käme sie vom Keyboard (Tests)</summary>
    public void Inject(byte[] d) { if (d[0] >= 0xf0) sysex(d); else message(d[0], d[1], d.Length > 2 ? d[2] : 0); }

    static List<string> Names()
    {
        var res = new List<string>();
        for (uint i = 0, n = midiInGetNumDevs(); i < n; i++)
        {
            Caps c;
            var name = midiInGetDevCapsW(i, &c, (uint)sizeof(Caps)) == 0 ? new string(c.Name) : $"MIDI {i + 1}";
            var unique = name;
            for (var k = 2; res.Contains(unique); k++) unique = $"{name} ({k})";
            res.Add(unique);
        }
        return res;
    }

    void Refresh(bool force)
    {
        lock (gate)
        {
            var names = Names();
            var key = string.Join('\n', names);
            if (!force && key == known && Current.Error == "") return;
            var use = names.Where(n => wanted == "" || !names.Contains(wanted) || n == wanted).ToList();
            foreach (var gone in open.Keys.Except(use).ToList()) Close(open[gone]);
            var error = "";
            foreach (var n in use) if (!open.ContainsKey(n) && !Open(n, (uint)names.IndexOf(n))) error = $"„{n}“ ist von einem anderen Programm belegt. Bitte dort schließen.";
            var state = (names.ToArray(), open.Keys.ToArray(), error);
            var same = key == known && error == Current.Error && !force;
            known = key;
            Current = state;
            if (!same) Changed?.Invoke(state.Item1, state.Item2, error);
        }
    }

    bool Open(string name, uint id)
    {
        var p = new Port(this, name);
        p.Self = GCHandle.Alloc(p);
        nint h;
        if (midiInOpen(&h, id, &Callback, GCHandle.ToIntPtr(p.Self), CallbackFunction) != 0) { p.Self.Free(); return false; }
        p.Handle = h;
        p.Hdr = (Header*)NativeMemory.AllocZeroed((nuint)sizeof(Header));
        p.Hdr->Data = (byte*)NativeMemory.Alloc(1024);
        p.Hdr->Length = 1024;
        midiInPrepareHeader(h, p.Hdr, (uint)sizeof(Header));
        midiInAddBuffer(h, p.Hdr, (uint)sizeof(Header));
        p.Started = Stopwatch.GetTimestamp();
        midiInStart(h);
        open[name] = p;
        return true;
    }

    void Close(Port p)
    {
        p.Closing = true;
        midiInReset(p.Handle);
        midiInUnprepareHeader(p.Handle, p.Hdr, (uint)sizeof(Header));
        midiInClose(p.Handle);
        open.Remove(p.Name);
        // Die Verwaltungsdaten bleiben absichtlich bestehen: Ein verspäteter Rückruf darf nicht ins Leere greifen.
    }

    [UnmanagedCallersOnly]
    static void Callback(nint handle, uint msg, nint instance, nint p1, nint p2)
    {
        try
        {
            if (GCHandle.FromIntPtr(instance).Target is not Port p || p.Closing) return;
            if (msg == MimData)
            {
                // Der Zeitstempel zählt ab midiInStart in ms: Differenz = wie lange Windows die Meldung festhielt
                p.Owner.LagMs = Stopwatch.GetElapsedTime(p.Started).TotalMilliseconds - (uint)p2;
                var m = (int)p1;
                if ((m & 0xff) < 0xf0) p.Owner.message(m & 0xff, m >> 8 & 0x7f, m >> 16 & 0x7f);
                // Start, Weiter, Stopp melden; Taktuhr (F8) und Lebenszeichen (FE) würden nur fluten
                else if ((m & 0xff) is 0xfa or 0xfb or 0xfc) p.Owner.sysex([(byte)m]);
            }
            else if (msg == MimLongData)
            {
                var h = (Header*)p1;
                if (h->Recorded > 0) p.Owner.sysex(new Span<byte>(h->Data, (int)Math.Min(h->Recorded, h->Length)).ToArray());
                p.Owner.returned.Add(p);
            }
        }
        catch { /* Ausnahmen dürfen den Treiber nicht erreichen */ }
    }

    void ReturnBuffers()
    {
        foreach (var p in returned.GetConsumingEnumerable())
            lock (gate) if (!p.Closing) midiInAddBuffer(p.Handle, p.Hdr, (uint)sizeof(Header));
    }

    public void Dispose()
    {
        poll?.Dispose();
        lock (gate) foreach (var p in open.Values.ToList()) Close(p);
        returned.CompleteAdding();
    }
}
