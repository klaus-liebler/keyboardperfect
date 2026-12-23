# KeyboardPerfekt

Begleitkeyboard im Browser für USB-MIDI-Keyboards wie das M-Audio Axiom 61.

**Sofort spielen:** `KeyboardPerfekt.html` in Chrome oder Edge öffnen (Doppelklick), „Starten“, MIDI-Zugriff erlauben.

## Entwickeln

    npm install
    npm start        # http://localhost:5173
    npm test         # Akkorderkennung, Styles, Ablauf
    npm run check    # Typprüfung
    npm run build    # dist/ und dist/KeyboardPerfekt.html
    npm run render   # alle Styles als WAV

## Aufbau

- `src/engine/` Spielmodi, Akkorderkennung, Begleitautomatik, Styles. Kennt weder Browser noch Oberfläche.
- `src/engine/fluid.ts` einzige Stelle, die den Synthesizer kennt (FluidSynth als WASM).
- `src/worklet.ts` Audio-Thread. Töne beginnen samplegenau, unabhängig von der Oberfläche.
- `src/ui/` Oberfläche, Web MIDI, Zuordnung von Zusatztasten und Fußschaltern.
- `src/engine/styles.ts` die Styles als Textmuster; das Format steht in `style.ts`.

## Lizenzen

Software: GPL-2.0-or-later (`LICENSE`). FluidSynth: LGPL-2.1. js-synthesizer: BSD-3-Clause.
Klänge: GeneralUser GS 2.0.3 von S. Christian Collins. Texte in `vendor/`.
