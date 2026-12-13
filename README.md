# Calculogic MotionLab

A real-time perception and motion capture app for VTubing. It is meant to replace Webcam Motion Capture on its own, and to work alongside SlimeVR, iFacialMocap, Warudo, OBS and MCP.

Slices so far:

1. **webcam → MediaPipe Holistic → draft observation contracts → landmark viewer**, with local recording and replay.
2. **hand observations → hand anatomy → solved finger pose → Unity humanoid retargeting → VMC to Warudo**, through a small local bridge. Fingers only: no wrist, arm or body.

## Explore online

**HCAToolkit · Calculogic MotionLab · Created by Yuri Bara**

The interactive artist laboratories and the research gallery are published at **[hcatoolkit.github.io/calculogic-motionlab](https://hcatoolkit.github.io/calculogic-motionlab/)**. They run in the browser with nothing to install and need no camera.

| Resource | What it is | Source |
| --- | --- | --- |
| [Landing page](https://hcatoolkit.github.io/calculogic-motionlab/) | Directory of everything below, with status | [`docs/diagrams/anatomical-construction-research/`](docs/diagrams/anatomical-construction-research/) |
| [Artist Construction Laboratory](https://hcatoolkit.github.io/calculogic-motionlab/artist-tutorial/) | The complete guided course: build and customize a character | [`artist-tutorial/`](docs/diagrams/anatomical-construction-research/artist-tutorial/) |
| [Head & Facial Construction](https://hcatoolkit.github.io/calculogic-motionlab/artist-tutorial/head.html) | Cranial geometry, facial proportions and features | [`artist-tutorial/head/`](docs/diagrams/anatomical-construction-research/artist-tutorial/head/) |
| [Body & Limb Construction](https://hcatoolkit.github.io/calculogic-motionlab/artist-tutorial/body.html) | Whole-body proportions, masses and contours | [`artist-tutorial/body/`](docs/diagrams/anatomical-construction-research/artist-tutorial/body/) |
| [Spatial Construction Research Gallery](https://hcatoolkit.github.io/calculogic-motionlab/gallery.html) | Illustrated studies of local axes, projection and articulation | [`anatomical-construction-research/`](docs/diagrams/anatomical-construction-research/) |
| Motion Perception & Capture | This repository's application, in development; needs local setup (below) | [`src/`](src/) |

The published pages link to each other with relative paths, so they work offline, under the current address, and under a future custom subdomain.

### Licensing

- **Artist construction course** (`docs/diagrams/anatomical-construction-research/artist-tutorial/`): © 2026 Yuri Bara (HCAToolkit). Its implementation is under the MIT license, and drawings and character files you make with it may be used freely, including commercially. See [`LICENSING.md`](docs/diagrams/anatomical-construction-research/artist-tutorial/LICENSING.md) and [`LICENSE`](docs/diagrams/anatomical-construction-research/artist-tutorial/LICENSE).
- **Everything else** in this repository, including the motion capture application, the research gallery and the landing page, has no license yet.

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

To report how files compare with the Calculogic naming and structure conventions (report only: it never fails a build or changes files):

```bash
npm run validate:naming
npm run validate:tree
```

They need Node 22.6 or newer (the validator's declared minimum; checked on 22.6.0, no flags needed). Each prints a JSON report. The checks come from [`@calculogic/validator`](https://github.com/HCAToolkit/calculogic-validator), pinned to one commit as a dev dependency; that repository is the authoritative implementation. See "Conventions and the Calculogic Validator" in `docs/ARCHITECTURE.md`.

## Send fingers to Warudo (VMC)

Browsers can't send UDP, so a small local bridge relays finger rotations from the app to a VMC receiver. Run it next to `npm run dev`:

```bash
npm run bridge
```

It listens on `ws://127.0.0.1:39600` (loopback only, and only for pages served from `http://localhost:5173` or `http://127.0.0.1:5173`) and sends VMC to `127.0.0.1:39539`, Warudo's default VMC receiver port. Options (flag, or environment variable):

| Flag | Environment variable | Default |
|---|---|---|
| `--vmc-host` | `MOTIONLAB_VMC_HOST` | `127.0.0.1` |
| `--vmc-port` | `MOTIONLAB_VMC_PORT` | `39539` |
| `--port` | `MOTIONLAB_BRIDGE_PORT` | `39600` |
| `--allow-origin` (comma-separated) | `MOTIONLAB_BRIDGE_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` |

For example, to send to Warudo on another PC:

```bash
npm run bridge -- --vmc-host 192.168.1.20
```

In the app, tick **VMC fingers**. The status line shows whether the browser reaches the bridge and how many poses it has submitted. It can't show whether Warudo applied them: VMC runs over UDP, which has no acknowledgement. The bridge console prints its own relay counts and UDP send errors every 10 seconds.

In Warudo, add the VMC receiver as a tracking system for fingers only: during onboarding use it as **Secondary Pose Tracking**, or in **Character → Setup Motion Capture** set **Track Full Body** to **No** and select only the fingers in **Tracked Body Parts**. The avatar needs normalized bones (zero rotation in T-pose); VRM models normally have them.

What is sent: `/VMC/Ext/OK`, `/VMC/Ext/T` and `/VMC/Ext/Bone/Pos` for up to 30 finger bones (Unity HumanBodyBones names), local rotations in Unity coordinates, positions zero. A hand that loses tracking keeps its last pose for 400 ms, then stops being sent. Stopping the camera or turning VMC off also just stops sending. What Warudo does with a hand that is no longer sent (keep the last pose, or hand it back to another tracker) is Warudo's behavior, still to be verified.

The bridge accepts connections only from the app's page in your browser. It doesn't authenticate other programs on your PC, so treat it like any local VMC port.

## What you can do

- **Start camera:** runs Holistic on your webcam and draws body, hands and face over the image.
- **Inspector → Landmarks:** every landmark for the body, each hand and the face, with:
  - <kbd>model</kbd> columns: visibility and presence exactly as the model reported them, or "not reported"
  - <kbd>calc</kbd> columns: measurements this app calculated (in frame, movement since the last frame). These are diagnostics, not reliability verdicts: fast intentional movement also shows large movement.
- **Inspector → Hands (solved):** for each hand, this frame's state (missing, degenerate with the reason, or solved), what is being output (solved, held, released), and every finger joint's bend, flexion, abduction and hinge residual in degrees.
- **VMC fingers:** sends finger rotations through the bridge (see above).
- **Motion quality:** start a session, move (or replay a clip), stop it, then copy the report. For each hand it measures joint-angle variation, speed and acceleration, variation in estimated low-motion windows, observation intervals, holds, releases and the jump at reacquisition, next to departure from the solver's hinge model and extension beyond a configured threshold. Diagnostic only: motion output is unchanged, and the report holds derived statistics, no landmarks or images. Its reference path is derived from the same data, not ground truth. A session keeps at most 5,400 frames. Stopping a session doesn't stop the camera; building the report briefly blocks the page, so stop the source first when uninterrupted output matters. See `docs/ARCHITECTURE.md`, "Motion-quality diagnostics".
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
  application/   app lifecycle and operations (UI now, MCP later), state, pipeline, hand motion stage
  capture/       frame source contract and the webcam source
  perception/
    observations/  draft observation contracts and landmark schemas
    providers/mediapipe/holistic/  first perception provider
    perceptionProvider.ts, landmarkMeasurements.ts
  motion/
    math/          vectors, quaternions, rotation matrices
    hand/anatomy/  palm frame and finger chains from hand landmarks (HandAnatomy)
    hand/solvers/  parent-relative joint rotations (SolvedHandPose)
    hand/tracking/ tracking states and the hold/release policy
    retargeting/unityHumanoid/  Unity normalized-humanoid finger bones
  integrations/vmc/  OSC/VMC encoding, bridge protocol, browser bridge client
  recording/     clip format, recorder, replay source
  diagnostics/   inspection rows and overlay drawing (no React)
  ui/            React components
  testSupport/   in-memory fakes and synthetic hand fixtures used by the tests
bridge/          local Node VMC bridge (WebSocket in, UDP out); no camera, MediaPipe or React code
```

`AGENTS.md` holds the shared rules for every AI assistant working in the repo. `docs/ARCHITECTURE.md` explains the boundaries, and where future modules will go once they have a first feature slice.

## Known limits of this slice

- Tracking stops while the browser page is hidden (minimized, covered by a fullscreen app, or in a background tab). Keep MotionLab visible while testing; a desktop runtime is the planned fix.
- Moving inference to a Web Worker comes later, once there's a measured need.
- Recording writes up to 4 image files at once in the background, and commits frames in capture order. At most 20 frames are outstanding (~75 MB at 720p if all held pixel copies). If writing falls behind, extra frames are left out of the clip, and the status line and `manifest.json` show how many.
- If a write fails, recording stops and the frames saved before the failure are kept as a partial clip that still replays; `manifest.json` records which operation failed. Each frame's manifest entry also records how long each recording stage took.
- Inference runs synchronously on the main thread, so each inference briefly blocks the page (React included). React itself never re-renders per frame.
- Holistic's hand and face landmarks have no meaningful visibility or presence values (their raw `visibility` is always 0). They're shown as "not reported". Pose landmarks report both.
- Hand sides are the person's anatomical left and right, as Holistic assigns them. The viewer is not mirrored.
- **Camera image** (under the viewer) controls what the viewer shows of the camera, for streaming. **Hidden (landmarks only)**, the default, never draws camera pixels. **Face covered** draws the image with an opaque cover over the detected face and covers the whole image whenever the face can't be placed reliably in that frame; it is best effort, since a wrong detection can leave the face uncovered. **Shown** draws it uncovered. The viewer discards the camera image when a source stops. Only the viewer changes: recordings and replays keep the full frames, so keep those private as before.
- **Face mesh** (under the viewer) draws the facial landmarks. It is off by default and works the same in every camera-image mode: turning it on never draws camera pixels, and changing the camera-image mode doesn't change it. The mesh outlines facial features, so leave it off while streaming unless you mean to show them. Turning it off doesn't affect where Face covered places its cover.
- Finger rotations assume zero twist (it can't be seen from joint positions), a straight-finger rest pose and a fixed diagonal thumb rest. No smoothing and no avatar calibration yet, so the result is as noisy as the landmarks and the thumb may sit differently on different avatars.
