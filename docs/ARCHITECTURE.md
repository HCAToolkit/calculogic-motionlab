# Architecture

## Principles

- **Design for the platform, implement the narrowest useful slice.** A module gets a folder when it gets its first working feature, not before.
- **Perception is not tracking authority.** A landmark observation is what a model saw. It never decides how the avatar moves. That belongs to motion reconstruction.
- **External observations vs. internal results.** What a provider reports (landmarks now, SlimeVR's solved skeleton later) stays separate from what this app solves.
- **Model-reported vs. calculated.** Model signals are kept exactly as reported, and only where the model reports them. App-calculated measurements (in frame, displacement) are a separate type, labelled `calc` everywhere they're shown. They are diagnostics, not reliability verdicts: a future reliability layer consumes them.
- **Keep the original output.** Every `PerceptionFrame` carries the provider's unmodified output next to the normalized observations.
- **One set of operations.** `PerceptionApp` holds every operation. The UI calls it now, and MCP will call the same methods.
- **Inference never drives rendering.** The pipeline runs outside React. The viewer draws on its own animation loop, and panels sample at a fixed rate.
- **Contracts are refined by their consumers.** Each new consumer (finger solver, second provider, SlimeVR) is a planned point to revise them.

## Current data flow

```
FrameSource (camera | clip replay)
  → PerceptionPipeline
      → PerceptionProvider (Holistic) → PerceptionFrame { observations, source output }
      → LandmarkMeasurer                → FrameMeasurements (calculated)
  → delivery to listeners (frame image valid only during the call):
      ClipRecorder (copies pixels), LandmarkViewer (copies a preview)
  → retained PipelineSnapshot (image-free): InspectorPanel, StatusLine (sampled)
```

## Lifetimes and lifecycles

- **Frame images** live only for the duration of their delivery. The pipeline retains image-free snapshots; consumers that need pixels copy them during delivery. This keeps the viewer's image and its landmarks from the same frame.
- **Frame sources** own their whole lifecycle: startup, consumer errors, stop at any point, and release of the camera. A consumer error rejects the run.
- **Commands** in `PerceptionApp` enforce their own preconditions, use transitional states (`selecting`, `starting`, `stopping`, `preparing`, `finishing`), and re-check after every await using session counters. Stopping a source stops frames before finishing a recording.
- **Time:** frames carry a session timestamp (fed to perception) plus its basis, and keep the original measurements separately: camera capture time, video media time (when reported) and arrival time. The timeline's clock is fixed by the first frame; a frame missing capture time continues the timeline by its arrival interval rather than switching clocks.
- **Recording start** is an explicit pending operation. Only the operation that is still pending may change recording state, and it records why it was cancelled (user, or source stopped).
- **Replay start** owns the source state until the source reaches the pipeline, including settling a stop that arrives while the clip opens.

## Representations

| Representation | Meaning | Status |
|---|---|---|
| `LandmarkObservation` | Anatomical points a model estimated from an image | Draft, implemented (image-normalized and world-metric references) |
| `TrackerObservation` | Measurements from one physical tracker (SolarXR) | Future |
| `SkeletonObservation` | A pose another system already solved (SlimeVR over VMC) | Future |
| `SolvedPose` | A pose this app solved | Future (finger solver) |
| `RetargetedPose` | A solved pose adapted to one avatar | Future |

## Future modules (documented, not created)

| Module | Owns | First slice that creates it |
|---|---|---|
| `motion/` | Solvers, `SolvedPose`, retargeting | Finger reconstruction (next) |
| `integrations/vmc/` | VMC/OSC output to Warudo (needs Electron or a Node bridge for UDP) | Finger reconstruction (next) |
| `tracking/slimevr/` | SlimeVR input: VMC skeleton first, SolarXR later if needed | SlimeVR integration |
| `interpretation/` | Gestures, contact, relationships | Semantic gestures |
| `integrations/mcp/` | MCP tools over `PerceptionApp` operations | MCP diagnostics |
| `compositing/` | Segmentation masks, visibility policies, pet overlays | Pet segmentation |
| More `perception/providers/` | Independent Pose/Hand/Face landmarkers, object detection, segmentation | Provider benchmarking |

## Roadmap

1. ✅ Camera + Holistic provider
2. ✅ Landmark viewer
3. ✅ Recording (frames, timestamps, raw observations) and frame replay
4. **Next:** finger solver + VMC output to Warudo (Warudo takes SlimeVR body separately)
5. Contract revision pass (and again at every new consumer)
6. Independent MediaPipe providers
7. Benchmarking on recorded clips
8. MCP diagnostics and controls
9. SlimeVR into the app (contact detection, fusion)
10. Semantic gestures and contact
11. Optical full-body reconstruction (webcam-only mode, without SlimeVR)
12. Object detection, then segmentation
13. SolarXR per-tracker access, if fusion needs it
14. Custom MediaPipe graphs, only if justified

## Deferred on purpose

- Fuller coordinate semantics (units, axis convention, handedness, transforms): introduced by the finger solver, as it needs them.
- Web Worker inference: after measuring responsiveness on real hardware.
- Provider registry and multi-provider scheduling: with the second provider.
- Reliability scoring beyond raw measurements: once there is tracking evidence to base it on.

## Open questions (don't block anything)

- Electron or a separate Node bridge for desktop integration and UDP.
- Which MediaPipe providers perform best on the target hardware.
- How repeatable replay is across GPU environments (CPU delegate is the baseline).
- Whether SlimeVR's solved skeleton is enough for fusion or per-tracker data is needed.
- Whether modifying MediaPipe graphs ever pays for its maintenance.
- Redistribution licensing of each model asset (check each `.task` file's model card).
