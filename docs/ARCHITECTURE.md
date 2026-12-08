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
      HandMotionStage → HandMotionSnapshot (image-free)
          → VMC output, when enabled: retarget → bridge message → VmcBridgeClient
  → retained PipelineSnapshot (image-free): InspectorPanel, StatusLine (sampled)

VmcBridgeClient ─WebSocket (loopback)→ bridge/ (Node) ─UDP, OSC bundles→ Warudo
```

## Hand motion (fingers)

Each representation is owned by one module and knows nothing about the ones after it:

| Stage | Module | Output | Knows about |
|---|---|---|---|
| Observe | `perception/` | `HandLandmarkObservation` | the model |
| Reconstruct | `motion/hand/anatomy/` | `HandAnatomy`: palm frame, finger segment directions | the 21-point hand schema |
| Solve | `motion/hand/solvers/` | `SolvedHandPose`: parent-relative joint rotations and angles | anatomy only |
| Hold | `motion/hand/tracking/` | `HandOutput`: solved, held or released | time |
| Retarget | `motion/retargeting/unityHumanoid/` | `RetargetedPose`: Unity bone names and rotations | Unity's normalized humanoid |
| Transmit | `integrations/vmc/`, `bridge/` | OSC bundles | VMC |

`HandAnatomy` and `SolvedHandPose` are avatar-free and output-free, so gesture recognition can read them later without knowing about Unity or VMC.

**Coordinate spaces.**
- *Observation world space:* MediaPipe hand world landmarks, metres, x right, y down, z away from the camera (right-handed). Only world landmarks are used; image landmarks' z is on a different scale.
- *Hand anatomical space:* x distal (wrist to middle-finger base), y radial (toward the thumb), z palmar (out of the palm). The components mean the same for both hands, so mirrored poses solve identically. Palmar is distal × radial for a left hand and its negative for a right hand.
- *Unity space:* left-handed, x right, y up, z forward. In the normalized T-pose, distal maps to −x (left hand) or +x (right hand), radial to +z, palmar to −y. A solved rotation R becomes M·R·Mᵀ.

**Joint models and assumptions** (`SOLVER_ASSUMPTIONS`):
- Finger MCP: swing (flexion and abduction), the shortest arc from the distal axis.
- Finger PIP and DIP: hinges about the parent's radial axis. Sideways bend is discarded and reported as `hingeResidual`.
- Thumb CMC, MCP, IP: shortest-arc swings from a fixed rest direction, normalize(1, 1, 0.3) in anatomical space (a diagonal T-pose thumb).
- Twist about a bone's own axis can't be observed from joint positions; every joint takes the zero-twist solution.
- Rest pose: straight fingers along the palm's distal axis. The avatar's T-pose is assumed to match until avatar calibration exists.

**Degeneracy** is explicit (`HandDegeneracy`): no world landmarks, unexpected schema, non-finite values, collapsed palm, palm with no width, collapsed finger segment. Thresholds are relative to palm length, so reconstruction is scale-invariant.

**Tracking states:** observed, missing, degenerate, solved (per frame), then held and released (hold policy, 400 ms by default). The solver never holds; the policy never solves.

Three separate concerns, three owners:
- *Observation-relative holding* (`HandHoldPolicy`): timestamp-driven and evaluated per frame, so replay makes the same decisions. It cannot notice frames that never arrive.
- *Source freshness and output lifecycle* (`PerceptionApp`): when the source ends, hand state is cleared and the status line says nothing is being sent. A stall while the source still runs (inference hung, camera delivering nothing) is not detected yet.
- *Tracking authority on the receiver* (Warudo): "released" means only that MotionLab stops transmitting the hand. Stopping the camera, disabling VMC output or losing the bridge does the same. Whether the receiver keeps the last pose, falls back to another source or resets is its own behavior, unverified for Warudo. MotionLab deliberately does not send a neutral pose on release: that would still assert authority over the hand.

**Output status claims only what is known.** "Bridge connected" means the browser reaches the bridge; the counts are poses the browser submitted or dropped under backpressure. The bridge's own relay counts and UDP send errors stay in its console for now. Whether Warudo received or applied a pose is unknowable over UDP.

**VMC conventions** (checked against the VMC protocol specification and Warudo's handbook):
- `/VMC/Ext/Bone/Pos (s name)(f px py pz)(f qx qy qz qw)`: a local transform, named by Unity `HumanBodyBones`, in Unity coordinates. Packets may be bundled. Default receiver port 39539.
- Warudo requires normalized bones (zero rotation in T-pose), and can restrict a tracking system to selected body parts (fingers).
- MotionLab sends rotations only; position fields are zero. Also sent: `/VMC/Ext/OK 1` and `/VMC/Ext/T`.

**Bridge:** loopback-only WebSocket (Origin allowlist, 16 KB message limit, one client at a time), validated JSON protocol (`integrations/vmc/bridgeProtocol.ts`) that accepts the 30 finger bones and nothing else, explicitly configured UDP destination, bounded in-flight datagrams (a pose is dropped whole, never queued). Only the current connection may relay: a replaced connection's late messages are ignored.

*Trust model:* the Origin allowlist stops other websites open in the browser from driving the avatar. It is not authentication against other local programs, which can send any Origin header. Anything already running on the machine is trusted, as with any local VMC receiver. The browser client drops a pose instead of queueing when the socket is backed up.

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
| `HandAnatomy` | Palm frame and finger chains reconstructed from one hand observation | Implemented |
| `SolvedHandPose` | Parent-relative finger joint rotations this app solved | Implemented |
| `RetargetedPose` | A solved pose in a target skeleton's convention (Unity normalized humanoid) | Implemented (fingers); avatar calibration later |

## Future modules (documented, not created)

| Module | Owns | First slice that creates it |
|---|---|---|
| `tracking/slimevr/` | SlimeVR input: VMC skeleton first, SolarXR later if needed | SlimeVR integration |
| `interpretation/` | Gestures, contact, relationships | Semantic gestures |
| `integrations/mcp/` | MCP tools over `PerceptionApp` operations | MCP diagnostics |
| `compositing/` | Segmentation masks, visibility policies, pet overlays | Pet segmentation |
| More `perception/providers/` | Independent Pose/Hand/Face landmarkers, object detection, segmentation | Provider benchmarking |

## Roadmap

1. ✅ Camera + Holistic provider
2. ✅ Landmark viewer
3. ✅ Recording (frames, timestamps, raw observations) and frame replay
4. ✅ Finger solver + VMC output to Warudo (Warudo takes SlimeVR body separately)
5. **Next:** contract revision pass (and again at every new consumer)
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

- Generalized skeletal reconstruction, smoothing, avatar calibration and fusion: each with its first concrete consumer. Shared math lives in `motion/math/` only where it already has a consumer.
- Web Worker inference: after measuring responsiveness on real hardware.
- Provider registry and multi-provider scheduling: with the second provider.
- Reliability scoring beyond raw measurements: once there is tracking evidence to base it on.

## Known technical debt (non-blocking)

- **Timeline bunching:** when camera capture time returns after a gap, timestamps can bunch together (`capture/cameraFrameSource.ts`).
- **Stale error after cancelling a recording:** a cancelled recording start can leave an earlier error message showing.
- **Replay cancellation settle:** the `replayClip` failure path calls `settleCancelledStart` even when cancellation happened while selecting, so in a narrow race it can settle a newer source that is stopping. The fix is to settle only if this operation reached "starting".
- **No live stall detection:** if inference or the camera stalls while the source still counts as running, no hold expires (the policy is evaluated per frame) and the receiver keeps the last pose.
- **No anatomical plausibility check:** valid geometry can still be an implausible hand (extreme hyperextension or sideways bend). `hingeResidual` measures fit; joint limits and reliability scoring wait for real recordings.
- **Hand chirality** is derived from MediaPipe's documented axes and checked only on synthetic hands. Verify on a real recording: with the palm to the camera, a fist must show positive flexion. If it shows negative (hyperextension), the palmar sign is inverted.

## Open questions (don't block anything)

- Electron versus the Node bridge for further desktop integration (the bridge covers UDP for now).
- What Warudo does with a hand MotionLab stops sending: keep the last pose, fall back to another tracking source, or reset.
- Whether Warudo ignores VMC bone positions for fingers, as normalized-humanoid receivers usually do (MotionLab sends zero).
- How well the fixed thumb rest direction matches common VRM avatars before calibration exists.
- Which MediaPipe providers perform best on the target hardware.
- How repeatable replay is across GPU environments (CPU delegate is the baseline).
- Whether SlimeVR's solved skeleton is enough for fusion or per-tracker data is needed.
- Whether modifying MediaPipe graphs ever pays for its maintenance.
- Redistribution licensing of each model asset (check each `.task` file's model card).
