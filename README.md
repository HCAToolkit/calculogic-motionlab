# Calculogic MotionLab

A real-time perception and motion capture app for VTubing. It is meant to replace Webcam Motion Capture on its own, and to work alongside SlimeVR, iFacialMocap, Warudo, OBS and MCP.

This is the first slice: **webcam → MediaPipe Holistic → draft observation contracts → landmark viewer**, with local recording and replay.

## Run it

Requires Node 20+ and Chrome or Edge. Recording and replay use the File System Access API, which only Chromium browsers have.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173.

`npm run dev` and `npm run build` copy MediaPipe's WebAssembly runtime into `public/mediapipe-wasm`, so it's served locally. The Holistic model (~14 MB) downloads from Google's model storage on first load. It's pinned to model version 1 and checked against a known SHA-256 hash; if the file differs, the model is refused rather than loaded.

To typecheck and run the tests:

```bash
npm run check
```

## What you can do

- **Start camera:** runs Holistic on your webcam and draws body, hands and face over the image.
- **Inspector → Landmarks:** every landmark for the body, each hand and the face, with:
  - <kbd>model</kbd> columns: visibility and presence exactly as the model reported them, or "not reported"
  - <kbd>calc</kbd> columns: measurements this app calculated (in frame, movement since the last frame). These are diagnostics, not reliability verdicts: fast intentional movement also shows large movement.
- **Inspector → Raw model output:** Holistic's original result for the current frame. Use *Copy full frame JSON* for the whole thing.
- **Freeze inspector:** holds the current frame in the panel while the camera keeps running.
- **Record clip…:** pick a folder. The app writes a clip folder of source frames, timestamps and raw observations.
- **Replay clip…:** pick a clip folder. Its frames run through perception again with their original timestamps. No frames are dropped, and tracking state resets first, so every replay sees the same input.
- **Delegate:** GPU is faster. CPU is more repeatable between replays.

## Clip format (v2)

```
clip-YYYY-MM-DD_HH-MM-SS-mmm/
  manifest.json            frames with timestamps, timing and missed-frame counts; source size; encoding; model provenance
  frames/000000.jpg        source frames as perception saw them (JPEG q0.92)
  raw-observations.jsonl   one line per frame: the provider's original output
```

- Each frame records its timestamp basis (camera capture time when the browser reports it, otherwise callback arrival), plus how many camera frames perception missed and how many the recorder skipped before it.
- The manifest records the exact model: runtime version, model URL, SHA-256 hash and settings.
- Replay validates the manifest before using it.
- Replay feeds identical inputs, but outputs can still differ between GPUs. Compare replays with each other on the same machine and delegate; CPU is the most repeatable. The decoded JPEGs also differ slightly from the live run.
- Keep clips outside the repository. `.gitignore` excludes `clip-*/` folders in case one lands inside it.

See `src/recording/clipFormat.ts`.

## Layout

```
src/
  application/   app lifecycle and operations (UI now, MCP later), state, pipeline
  capture/       frame source contract and the webcam source
  perception/
    observations/  draft observation contracts and landmark schemas
    providers/mediapipe/holistic/  first perception provider
    perceptionProvider.ts, landmarkMeasurements.ts
  recording/     clip format, recorder, replay source
  diagnostics/   inspection rows and overlay drawing (no React)
  ui/            React components
  testSupport/   in-memory fakes used by the tests
```

`AGENTS.md` holds the shared rules for every AI assistant working in the repo. `docs/ARCHITECTURE.md` explains the boundaries, and where future modules will go once they have a first feature slice.

## Known limits of this slice

- Moving inference to a Web Worker comes later, once there's a measured need.
- Recording writes go through a background queue capped at 20 frames (~75 MB at 720p). If writing falls behind, extra frames are left out of the clip, and the status line and `manifest.json` show how many.
- Inference runs synchronously on the main thread, so each inference briefly blocks the page (React included). React itself never re-renders per frame.
- Holistic's hand and face landmarks have no meaningful visibility or presence values (their raw `visibility` is always 0). They're shown as "not reported". Pose landmarks report both.
- Hand sides are the person's anatomical left and right, as Holistic assigns them. The viewer is not mirrored.
