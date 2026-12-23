# KeyboardPerfect

Begleitkeyboard für USB-MIDI-Keyboards wie das M-Audio Axiom 61. Zwei Fassungen mit derselben Oberfläche:

- **Windows-Programm** (`native/`, .NET 10): liest MIDI direkt und gibt den Ton über WASAPI exklusiv oder ASIO aus. Für niedrige Verzögerung gedacht, das ist die Hauptfassung.
- **Browser-Fassung** (`KeyboardPerfect.html`): läuft ohne Installation in Chrome und Edge, verzögert aber deutlich mehr.

## Entwickeln

    npm install
    npm run native   # Oberfläche bauen und native/publish/KeyboardPerfect.exe erzeugen (.NET SDK 10)
    npm start        # Browser-Fassung auf http://localhost:5173
    npm run build    # dist/KeyboardPerfect.html
    npm test         # Akkorderkennung, Styles, Ablauf
    npm run check    # Typprüfung

`KeyboardPerfect --ohne-fenster` startet nur den Dienst und liest MIDI-Meldungen als Hex-Zeilen von der Standardeingabe; so läuft das Programm für Tests auch unter Linux (ohne Ton, mit `KP_AUFNAHME=datei.f32` als Mitschnitt).

`KeyboardPerfect --pruefe-ton | more` öffnet alle Ausgabearten still und nennt Puffer, Verzögerung und Aussetzer.
`KeyboardPerfect --miss-verzoegerung | more` spielt Klicks und misst über das Mikrofon, wann sie wirklich zu hören sind.

## Aufbau

- `native/Engine/` Spielmodi, Akkorderkennung, Begleitautomatik in C#, Klang über MeltySynth. Muss dieselben Noten liefern wie `src/engine/`: `tools/native/reference.ts` und `native/Check` schreiben beide Protokolle zum Vergleichen.
- `native/App/` Tonausgabe, MIDI-Eingang und der lokale Dienst, mit dem die Oberfläche spricht. Noten gehen vom Treiber direkt in den Audio-Thread, nicht über die Oberfläche.
- `src/engine/` dieselbe Logik in TypeScript für den Browser, dazu der Import von Yamaha-Styles.
- `src/worklet.ts`, `src/engine/fluid.ts` Audio-Thread und Synthesizer der Browser-Fassung.
- `src/ui/` Oberfläche beider Fassungen, Zuordnung von Zusatztasten und Fußschaltern, MIDI-Monitor.
- `tools/mma/` wandelt Styles aus MMA nach `public/styles.json`.

## Lizenzen

Software: GPL-2.0-or-later (`LICENSE`). Styles: eigene und aus der MMA-Bibliothek (GPL-2.0-or-later).
MeltySynth und NAudio: MIT. FluidSynth: LGPL-2.1. js-synthesizer: BSD-3-Clause.
Klänge: GeneralUser GS 2.0.3 von S. Christian Collins. Texte in `vendor/`.
