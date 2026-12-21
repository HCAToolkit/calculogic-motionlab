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
  → delivery to listeners, each subscribed under a responsibility name (frame image valid only during the call):
      ClipRecorder (copies pixels), LandmarkViewer (copies a preview)
      HandMotionStage → HandMotionSnapshot (image-free): evaluation, hold output, filtered output (null while off)
          → effective output selection per hand (PerceptionApp): unfiltered, filtered, unfiltered fallback or none
          → VMC output, when enabled: retarget the selected poses → bridge message → VmcBridgeClient
  → retained PipelineSnapshot (image-free): InspectorPanel, StatusLine (sampled)
  → FrameHandling (image-free step timings) to handling observers: a benchmark session, when one runs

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
| Filter (optional, off by default) | `motion/hand/filters/` | `FilteredHandOutput`: beside the hold output, never in its place | time, joint models |
| Select | `application/effective-hand-output.logic.ts` | `EffectiveHandOutput`: the pose to send and its kind | the configured mode |
| Retarget | `motion/retargeting/unityHumanoid/` | `RetargetedPose`: Unity bone names and rotations, from hand joint rotations | Unity's normalized humanoid |
| Transmit | `integrations/vmc/`, `bridge/` | OSC bundles | VMC |

`HandAnatomy` and `SolvedHandPose` are avatar-free and output-free, so gesture recognition can read them later without knowing about Unity or VMC.

**Solver family.** `solveHandPose` (zero-twist, joint by joint) is the baseline and stays. Alternatives can consume the same `HandAnatomy` without touching perception or retargeting: a chain-aware solver (later joints constrain the knuckle's twist), a temporal solver, a sensor-assisted solver. Which comes first depends on recordings.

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

## Direction: anatomical spatial reasoning (documented, not built)

The idea comes from how artists build a 3D pose on paper. They don't place each joint on its own. They judge every part against reference lines and its neighbours: the horizon, the shoulder line, the length a limb should have, how short it looks, what overlaps what. MotionLab can make that reasoning explicit: measured relationships between body parts, checked against a body model, instead of trusting every landmark on its own.

Conceptual figures for this section live in [`docs/diagrams/anatomical-spatial-reasoning/`](diagrams/anatomical-spatial-reasoning/README.md). This text stays authoritative; the figures' values are hypothetical. Overview: [enhanced skeleton](diagrams/anatomical-spatial-reasoning/enhanced-skeleton.svg). Interactive research companion (illustrative, open hypotheses): [`docs/diagrams/anatomical-construction-research/`](diagrams/anatomical-construction-research/README.md). It includes a guided artist construction course ([`artist-tutorial/`](diagrams/anatomical-construction-research/artist-tutorial/README.md)).

**Evidence vs. construction.** Reference lines, axes and regions are tools for measuring, not new observations. Every value keeps what kind it is:
- *observed*: landmark positions a model reported;
- *assumed*: artistic proportion defaults, joint models;
- *calibrated*: values the user entered or confirmed (height, a contact pose);
- *derived*: angles, distances and ratios calculated from the above;
- *reconstructed*: the pose a solver settled on.
A relationship computed only from the same landmarks is not independent evidence. Example: shoulder, elbow and wrist positions give the elbow angle directly, and the law of cosines on the same three points gives the same angle again. It becomes a check only when one side comes from elsewhere, such as a calibrated forearm length ([figure](diagrams/anatomical-spatial-reasoning/geometric-relationships.svg)).

**Reference frames, each with an explicit transform to the others:** physical webcam; reconstruction space; gravity (a calibrated camera pitch and roll; an adjustable horizon guide is a visual reference for relative measurements until it is calibrated against the camera's real orientation); body-relative frames (torso, pelvis, head, each limb) with lateral, vertical and front/back axes; external sensors (SlimeVR); avatar. The avatar's virtual camera in Warudo is separate: moving it for framing must never change tracking ([figure](diagrams/anatomical-spatial-reasoning/coordinate-alignment.svg)).

A body-relative frame is an origin plus three directional axes; width, height and depth are separate values attached to it, and no visible box is needed. A front/back marker gives orientation, but an axis alone doesn't establish thickness, depth or an unobserved twist: those need measurement, calibration or a stated assumption ([figure](diagrams/anatomical-spatial-reasoning/reference-frames.svg)).

*Possible integration:* external applications such as Warudo may supply virtual camera position, orientation, field of view and projection type, avatar skeleton dimensions, and their coordinate transforms. MotionLab can use these for projection comparisons, avatar visualization and spatial alignment through explicit transforms. They never gain authority over physical tracking.

**Torso: shoulder, waist and hip references.** The torso is three stacked references, not one shoulder-to-hip rectangle: upper torso (shoulder line), waist, pelvis (hip line). Each has a centre, local axes, width and estimated depth, plus distances and angles to its neighbours. Together they separate leaning, side bending, twisting and perspective.
- Shoulders and hips are observed. MediaPipe has no waist or spine landmarks, so the waist starts as an *inferred* reference, placed by an adjustable proportion between the two lines, and is labelled as inferred everywhere it appears.
- An interpolated waist sits on the straight line between shoulders and hips, so on its own it adds no information about bending or twist. The relative rotation and tilt of the shoulder line against the hip line are evidence of twist and side bend, but two lines don't fully determine how the torso articulates between them (for example, the same lines fit different spine curves).
- The waist gains evidence when something observes it: SlimeVR chest, waist and hip trackers, user skeleton corrections, or silhouettes later. SlimeVR's IMUs measure orientation; waist position, width and depth still come from reconstruction with anatomical dimensions and calibration.
- Drawing stays simple: three lines, their centre points, optional axes.

**Measurement kinds:**

| Kind | Examples |
|---|---|
| Absolute | height, segment lengths, region extents (front, back, sides, top, bottom; not assumed symmetric) |
| Proportional | head lengths per height, forearm ÷ upper arm, avatar ÷ human per segment |
| Relational | two-point distances, three-point joint angles, non-adjacent distances (wrist to cheek) |
| Directional | front/back, local axes, orientation relative to the body and to gravity |
| Projective | apparent length vs. expected length (foreshortening), above or below the horizon |

**Monocular limits.** Apparent shortening of a limb gives how much it points toward or away from the camera, not which of the two. Artists settle that with overlap, context and the previous pose; MotionLab must keep both possibilities open until evidence decides. MediaPipe's world landmarks already estimate depth, and it is their least reliable axis. Absolute scale is a model guess (an average person). The user's height constrains scale; it doesn't by itself give the distance from the camera or resolve every depth ambiguity.

**Calibration domains** (kept separate, because one profile can serve several avatars and gesture recognition):

| Domain | Establishes | Example |
|---|---|---|
| Observation | systematic bias in a provider's landmarks | an offset seen in every open-hand recording |
| Anatomical | the user's own proportions and neutral pose | height, adjusted proportions, open-hand capture, touching a cheek |
| Sensor | sensor mounting and alignment | SlimeVR tracker orientation |
| Avatar | the avatar's rest pose and dimensions | the thumb's T-pose direction, forearm length |

**Anatomical profile.** It starts from editable artistic proportions, and the user can refine it: enter a height, adjust proportions, or perform known contact poses (hand to cheek, hands together) until contact behaves correctly. Each value keeps its source, units, uncertainty and history, and can be inspected, overridden or locked; a lock overrides automatic refinement. Several estimates of a stable dimension can be reconciled with weights and outlier rejection, counting estimates that share underlying evidence only once ([figure](diagrams/anatomical-spatial-reasoning/measurement-reconciliation.svg)). The result is a weighted estimate, not a verified dimension. The human profile and avatar profiles stay separate. A pose-dependent conflict (a forearm that looks 40% longer for one frame) is evidence against the current pose, not a reason to change the profile. Rotations need rotation-aware reconciliation (weighted quaternion averaging, interpolation or constrained optimization), never component-wise arithmetic on quaternions or Euler angles. Distinct front/back pose hypotheses stay separate until evidence selects one.

**Skeleton editing.** The user can freeze a frame (live or from a recording) and drag the skeleton to fit their body. Each kind of edit means something different and is stored as that kind, never as "the skeleton changed" ([figure](diagrams/anatomical-spatial-reasoning/skeleton-calibration.svg)):

| Edit | Meaning | Persists as |
|---|---|---|
| Move a misplaced elbow | observation correction | an annotation on that frame |
| Fix a wrongly reconstructed pose | pose correction | an annotation on that frame |
| Lengthen the forearm, widen the shoulders | anatomical measurement | anatomical profile (source: skeleton edit) |
| Rotate the horizon guide | camera reference | camera calibration |
| Place the hand on the cheek | contact constraint | contact calibration pose |
| Change how the avatar's arm reaches | avatar adjustment | avatar profile |

Limits and safeguards:
- A drag in the 2D camera view doesn't fix a point's depth. A length edited on one frame is one estimate; it should be confirmed across several frames or poses before it outweighs other sources, unless the user locks it.
- Original observations are never overwritten; corrections sit beside them with their provenance.
- Frame corrections on recordings become user-annotated reference data, which lets recorded clips serve as benchmarks for providers and solvers. They are not ground truth: a corrected elbow is an annotated 2D position; a depth adjustment is a user estimate; a tape-measured length is a physical constraint; a confirmed touch is a contact constraint. Only an independently measured 3D position would be 3D ground truth. Each annotation records which of these it is.
- Clips used to calibrate a user's profile are kept apart from clips used to evaluate accuracy, so a method is never scored on the data that tuned it.
- Three skeletons can be shown together to locate errors: observed (the provider's landmarks), reconstructed (MotionLab's solve), retargeted (the avatar). The hand pipeline already keeps these separate.
- First version: a frozen-frame editor that affects nothing live. Edits influence reconstruction only once constraint-based reconstruction exists and its measurement semantics are tested.

**Retargeting.** Per-segment avatar ÷ human ratios matter for positions and contact, never for rotations: a 90° elbow stays 90° ([figure](diagrams/anatomical-spatial-reasoning/proportional-retargeting.svg)). The current rotation-only VMC output needs no ratios. Contact (hand on cheek reaching the avatar's cheek) is a separate, semantic constraint, likely solved with inverse kinematics later.

**Contact** is measured against region surfaces (centre, axes, extents), not centre points ([figure](diagrams/anatomical-spatial-reasoning/contact-boundaries.svg)). Gestures consume contact relationships instead of each detecting distances itself.

**First slice, when it comes (diagnostic only, no effect on output):** adjustable horizon guide (height, tilt) as a visual reference, marked uncalibrated; shoulder and hip frames with their relative rotation (twist) and tilt (side bend), plus an inferred waist line; segment lengths with their stability over a recording; three-point joint angles; a few non-adjacent distances (wrist to cheek). Segment-length stability is a cheap reliability signal that needs no new model. No generalized constraint engine, region catalogue or fusion framework before a feature needs one.

**Likely ownership:** measuring relationships, interpreting them (contact, gestures), using them to constrain reconstruction, and drawing them are four different owners. Folders get created with their first slice.

## Conventions and the Calculogic Validator

MotionLab is a consumer of the standalone [`@calculogic/validator`](https://github.com/HCAToolkit/calculogic-validator), the authoritative implementation of the Calculogic naming and structure conventions. It is a dev dependency pinned to one commit (`git+https`, as Calculogic React App pins it), run through its public commands: `npm run validate:naming` and `npm run validate:tree`, scope `repo`, report mode. MotionLab is the validation target; nothing from the validator is copied here, and nothing at runtime depends on it. The scripts are not part of `npm run check`, so findings never block work. To update, change the pinned commit and reinstall.

**Baseline** (validator `bee8c3a`, before any renames; a working checkout after `npm run dev` and `npm run build`. A fresh clone has no generated files: 63 legacy exceptions and only the `bridge/` Tree finding). Every finding is identical to the earlier pin `65b0394`; the update changed governing documentation, registry definitions and Naming registry validation, none of which affects MotionLab's findings:

| Naming classification | Files | |
|---|---|---|
| canonical | 1 | `docs/conventions/motionlab-files.inventory.md` |
| allowed special case | 29 | 20 tests, `package.json`, `package-lock.json`, `tsconfig*.json`, `vite.config.ts`, the two `README.md` files |
| legacy exception (missing role) | 65 | every other source file, plus `AGENTS.md`, `CLAUDE.md`, `docs/ARCHITECTURE.md` and two generated MediaPipe files |

Tree: two advisory `TREE_UNEXPECTED_TOP_LEVEL_FOLDER` findings, `bridge/` and `dist/`.

**After the `motion/math/` pilot:** canonical 3 (`vector3.logic.ts`, `quaternion.logic.ts` and the inventory), legacy exception 63, allowed special case 29; Tree unchanged. Costs and findings are in the inventory's pilot result.

**After the viewer privacy screen and the perception benchmark diagnostics (issue #15):** canonical 15 (two privacy files and five benchmark files named by the convention), allowed special case 34 (three new tests), legacy exception 63; Tree unchanged.

**After the anatomical construction research figures:** canonical +5 (`geometry.logic.js`, `figures.results.js`, `catalog.knowledge.js`, `gallery.build.js`, `gallery.build-style.css`), allowed special case +2 (`research.test.mjs`, the folder's `README.md`), legacy exception +1 (`generate.mjs`, role unresolved); Tree unchanged.

**After the artist construction course:** canonical +19 (the course's logic, results, build, knowledge and style modules), allowed special case +4 (three tests and the course `README.md`), legacy exception +3 (three `generate.mjs` scripts, role unresolved); HTML entry points and templates are not scanned; Tree unchanged.

**After the head parameter and catalog modules:** canonical +2 (`head/parameters.knowledge.js`, `head/catalog.knowledge.js`); Tree unchanged.

**After the course lesson links and embed mode:** canonical +1 (`artist-tutorial/course-route.logic.js`); Tree unchanged.

**After the artist course licensing notices:** canonical +1 (`artist-tutorial/licensing.build.mjs`, which carries the full terms into the generated pages), legacy exception +1 (`artist-tutorial/LICENSING.md`, no role segment; kept as a conventional licensing filename), `LICENSE` not reported; Tree unchanged.

**After the GitHub Pages publication scripts:** canonical +3 (`scripts/pages/pages-site.knowledge.mjs`, `pages-site.logic.mjs`, `pages-site.build.mjs`), allowed special case +1 (`scripts/pages/pages-site.test.mjs`), `.github/workflows/pages.yml` not reported; Tree unchanged.

**After the landing page:** canonical +2 (`landing.knowledge.mjs`, `landing.build.mjs`), allowed special case +1 (`landing.test.mjs`); the template and generated `index.html` are HTML and not scanned; Tree unchanged.

**After the construction-derived arm study:** canonical +1 (`artist-tutorial/body/arm-construction.logic.js`); Tree unchanged.

**After the offline rotation filtering (issue #49):** canonical +7 (the four `motion/hand/filters/` modules, `diagnostics/filter-comparison.logic.ts` and `.results.ts`, `application/offline-filter-comparison.logic.ts`), allowed special case +6 (their tests and `motion/math/quaternion.logic.test.ts`); legacy exception unchanged. The working checkout now reports canonical 66, allowed special case 58 and legacy exception 68; Tree unchanged (the `bridge/` and `dist/` advisories).

**After the shared limb construction:** canonical +1 (`artist-tutorial/body/limb-construction.logic.js`); Tree unchanged.

**After the construction-derived leg study:** canonical +1 (`artist-tutorial/body/leg-construction.logic.js`); Tree unchanged.

**After live hand filtering, slice 1 (issue #49):** canonical +3 (`application/hand-filter-shortlist.knowledge.ts`, `application/effective-hand-output.logic.ts`, `diagnostics/hand-filter-status.results.ts`), allowed special case +4 (their tests and `application/handMotionStage.test.ts`); legacy exception unchanged (the edited legacy-named modules keep their names in this slice). The working checkout now reports canonical 71, allowed special case 62 and legacy exception 68; Tree unchanged (the `bridge/` and `dist/` advisories).

**After the construction-derived neck-to-shoulder study (#51, slice 2):** canonical +2 (`artist-tutorial/body/shoulder-construction.logic.js`, `artist-tutorial/body/neck-shoulder-construction.logic.js`). The working checkout now reports canonical 73, allowed special case 62 and legacy exception 68; Tree unchanged (the `bridge/` and `dist/` advisories).

**After the construction operations foundation (#51, PR #63):** step 2, canonical +3 (`artist-tutorial/body/planar-vector.logic.js`, `artist-tutorial/body/construction-shape.logic.js`, `artist-tutorial/body/resolution-cache.logic.js`); step 3, canonical +1 (`artist-tutorial/body/construction-path.logic.js`); step 4, canonical +5 (`artist-tutorial/body/study-parameter.contracts.js`, `shoulder-construction.knowledge.js`, `arm-study.knowledge.js`, `leg-study.knowledge.js`, `neck-shoulder-study.knowledge.js`); step 5, canonical +3 (`artist-tutorial/body/transition-operation.contracts.js`, `transition-operation.logic.js`, `transition-operations.knowledge.js`); step 6, canonical +2 (`artist-tutorial/body/construction-candidate.logic.js`, `construction-candidate.results.js`); step 7, canonical +2 (`artist-tutorial/body/limb-study.results.js`, `neck-shoulder-study.results.js`). The working checkout now reports canonical 89, allowed special case 62 and legacy exception 68; Tree unchanged (the `bridge/` and `dist/` advisories).

**After the body folder organization (#51):** renames only. The body lesson's construction modules move into `artist-tutorial/body/construction/`, `artist-tutorial/body/operations/` and `artist-tutorial/body/studies/`; the paths recorded above for #63 and the earlier slices now lie in those folders. Naming unchanged (canonical 89, allowed special case 62, legacy exception 68); Tree unchanged (2 `TREE_UNEXPECTED_TOP_LEVEL_FOLDER`).

**After the pelvis-and-hip study (#51, slice 3):** the shared hip, canonical +2 (`artist-tutorial/body/studies/hip-construction.knowledge.js`, `hip-construction.logic.js`); the study, canonical +3 (`artist-tutorial/body/studies/pelvis-hip-study.knowledge.js`, `pelvis-hip-construction.logic.js`, `pelvis-hip-study.results.js`). The working checkout now reports canonical 94, allowed special case 62 and legacy exception 68; Tree unchanged (2 `TREE_UNEXPECTED_TOP_LEVEL_FOLDER`).

**After the review corrections to the pelvis-and-hip study (#51, PR #67):** the shared rail-based transition, canonical +1 (`artist-tutorial/body/operations/transition-rails.logic.js`). The working checkout now reports canonical 95, allowed special case 62 and legacy exception 68; Tree unchanged (2 `TREE_UNEXPECTED_TOP_LEVEL_FOLDER`).

**After the owner reference drawings:** allowed special case +1 (`artist-tutorial/reference-drawings/README.md`); the drawings themselves (PNG and JPEG files) are not scanned. The working checkout now reports canonical 95, allowed special case 63 and legacy exception 68; Tree unchanged (2 `TREE_UNEXPECTED_TOP_LEVEL_FOLDER`).

**After experiment X2 (worker acquisition):** from canonical 110, allowed special case 71 and legacy exception 68 on `main` at `84fb633` (the X1 and X5 pages' files were not logged here), canonical +10 (`diagnostics/frame-stream-reader.logic.ts`, `arrival-window.results.ts`, `worker-delivery-protocol.contracts.ts`, `worker-frame-session.logic.ts`, `worker-frame-reader.host.ts`, `worker-delivery-run.logic.ts`, `worker-delivery-trial.logic.ts`, `worker-delivery-trial.results.ts`, `ui/worker-delivery-panel.build.tsx`, `worker-delivery.host.tsx`) and allowed special case +6 (their tests). The worker entry uses `host` because `worker` is a lane without documented semantics (inventory, V11). The working checkout now reports canonical 120, allowed special case 77 and legacy exception 68, with no invalid or ambiguous name; Tree reports only the `bridge/` advisory (1 `TREE_UNEXPECTED_TOP_LEVEL_FOLDER`, with no build output present).

**Findings for the validator** (MotionLab is its second consumer; these are evidence, raised in the validator repository, not changed here):
- `AGENTS.md` and `CLAUDE.md` are agent-tooling files with required names, like `README.md`, but are not special cases. Whether they should be, and how `docs/` documents are meant to be named, is the validator's convention to decide.
- Generated files are scanned: `public/mediapipe-wasm/` (generated by `npm run dev`/`build`) appears in Naming, so a fresh clone and a working checkout give different reports. Git's ignore list is a tracking policy, not a validation scope, and shouldn't automatically become one; the gap is that reports don't yet distinguish authored, generated, vendored and external files. The run config can't exclude paths; the consumer customization path is a Custom registry set, not used yet.
- Naming skips `dist/` (walk exclusions) but Tree reports it, so the two slices don't share exclusions. Tree likewise reports a local `_site/` (Pages build output, ignored by Git) when one exists.
- Tree's "known project shape" flags `bridge/`, a deliberate separate Node process. This is evidence for the validator's ongoing move from host-specific known roots to structural addressing and semantic homes.
- Not defects, checked against the validator source and contracts: each file gets exactly one naming outcome, so a missing role is reported instead of the camelCase semantic name (case is checked only once a role parses); and `ruleRef` keeps the documented `calculogic-validator/doc/...` prefix, resolved relative to the package root (`node_modules/@calculogic/validator/`) in a consumer.

**Adoption plan** (each step its own PR, separate from recording and benchmarking work):
1. Report-only integration (this baseline).
2. A read-only semantic inventory ([`docs/conventions/motionlab-files.inventory.md`](conventions/motionlab-files.inventory.md)): each file's primary responsibility, ownership area, candidate role, candidate semantic name, and open classification questions. Grammar compliance and role correctness are judged separately; non-UI code isn't `logic` by default, and new roles are proposed only after reviewing their semantics and overlap, in the validator repository.
3. A pilot migration of `motion/math/` (done: two rename-only files, imports updated).
4. Feedback to the validator from what the pilot shows.
5. Module-by-module migration while MotionLab is small, never a mechanical bulk rename. Framework- and tool-required filenames keep their names.

Stateful runtime components (`PerceptionApp`, `ClipRecorder`, frame sources, the bridge server) and integrations with other software (VMC/OSC, the bridge client) are the cases most likely to test whether the existing roles describe a real-time application.

## Viewer privacy screen

For streaming or screen sharing while working, the landmark viewer can hide camera pixels. It is a display feature of the viewer only: frames, recordings, replays and observations are unchanged, and nothing about the face leaves the machine because of it.

**Modes** (a "Camera image" selector under the viewer):

| Mode | What the viewer draws | Strength |
|---|---|---|
| Hidden (landmarks only), **the default** | landmarks on an opaque background; never camera pixels | does not depend on detection |
| Face covered | the camera image with an opaque rectangle over the detected face; the whole image covered when the face can't be placed reliably | **best effort**: only as good as the detection in that frame |
| Shown | the uncovered image | none |

**Diagnostic overlays** are a separate choice from the camera image. They decide which observations are drawn, never which camera pixels are. Each overlay is shown or hidden on its own, in any camera-image mode, and changing the mode leaves them as they are. One overlay is controlled today:

| Overlay | Control | Default |
|---|---|---|
| Face mesh (the facial landmarks) | "Face mesh" checkbox under the viewer | off |

So the default is the camera image hidden and the face mesh off. The mesh outlines facial features. Turning it on in a covering mode draws those outlines over the screen colour or the cover, but never camera pixels.

Hiding an overlay hides only its drawing. The face cover is still placed from every observation of the displayed frame, the face mesh included, whatever overlays are shown.

**Ownership:** camera-image privacy, overlay visibility and the observations themselves are owned apart.
- `diagnostics/viewer-overlays.logic.ts` owns overlay visibility: the closed set of overlays the viewer can show or hide independently (one record, `OverlayVisibility`, with one entry per overlay), its default and which overlay an observation belongs to. Observations that belong to no overlay are always drawn. A new overlay is a new entry in that record. It needs no settings framework, and none is added.
- `diagnostics/privacy-screen.logic.ts` decides the cover for one displayed frame. It is stateless: a cover is placed only from that frame's own observations. There is no hold of a last-known position, since the face can move outside it while detection is lost.
- `ui/viewer-display.logic.ts` owns what the viewer retains (the copied pixels and the snapshot they belong to) and when it is discarded, and `paintViewer`, which replaces the whole visible canvas on every paint: with the current snapshot, or, when there is none to draw, with a blank (`drawBlank`: the screen colour in the covering modes, cleared when the image is shown). Old camera pixels therefore never stay on the visible canvas because nothing new arrived. `LandmarkViewer.tsx` wires it to the pipeline and the canvas.
- The selected mode and overlay visibility are viewer options in the application state (`ViewerOptions`), so a benchmark records them. A benchmark report still records the face mesh as `faceMesh`.
- `drawObservations.ts` paints the cover in the same call as the image: the image is not drawn at all for a full cover, and a region is filled immediately after it. A frame is therefore never painted before its cover is decided. Whether a region actually hides the face depends on detection.

**Face-cover geometry** (conservative; anything else covers the whole image):
- frame dimensions finite and positive;
- the face mesh: complete (every point of its schema), every coordinate finite, a span of at least 3% of the image height in both axes, a width-to-height ratio within 1:4 to 4:1, and a centre inside the image. Padded to a square 1.5 × the larger span, shifted up for hair and forehead;
- otherwise the body model's head points: the nose, at least one point on each side (eye or ear) and a mouth point, each with a model-reported visibility of at least 0.5 (unreported visibility does not count), passing the same span, ratio and centre checks. Padded 2.4 ×.

**Source boundaries.** The pipeline tells run observers when a run starts and ends (`PerceptionPipeline.observeRuns`), rather than the viewer inferring a new source from timestamps. At either boundary the viewer discards its copied pixels, so a stopped or previous source's image is never drawn again in any mode. After a source stops, its last landmarks stay on screen without the image. At a run's start the previous snapshot is dropped too. The viewer repaints immediately at each boundary, without waiting for an animation frame or the new source's first frame, which may be late or never arrive.

**Mode changes** repaint immediately, before the browser shows its next frame, including for a frame already on screen and when no snapshot exists: the cover is computed at draw time for the selected mode.

**Limits:**
- Face cover can expose the face when the model places it wrongly in a frame: a confident but wrong detection passes the checks. Landmarks only is the mode to rely on when camera pixels aren't needed.
- The status line, inspector and benchmark reports show numbers, not images. Anything else on the captured screen (another window, the camera's own preview) is outside the app.
- Verified by unit and rendering-level tests with synthetic landmarks. On a real face it needs the owner's check with a private local recording (README), not a live stream.

## Lifetimes and lifecycles

- **Frame images** live only for the duration of their delivery. The pipeline retains image-free snapshots; consumers that need pixels copy them during delivery. This keeps the viewer's image and its landmarks from the same frame.
- **Frame sources** own their whole lifecycle: startup, consumer errors, stop at any point, and release of the camera. A consumer error rejects the run.
- **Commands** in `PerceptionApp` enforce their own preconditions, use transitional states (`selecting`, `starting`, `stopping`, `preparing`, `finishing`), and re-check after every await using session counters. Stopping a source stops frames before finishing a recording.
- **Time:** frames carry a session timestamp (fed to perception) plus its basis, and keep the original measurements separately: camera capture time, video media time (when reported) and arrival time. The timeline's clock is fixed by the first frame; a frame missing capture time continues the timeline by its arrival interval rather than switching clocks.
- **Recording frames** are accepted in capture order, persist concurrently and commit in capture order; finishing or aborting settles every outstanding write first (see *Recorder: ownership of a recording*).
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
| `FilteredHandPose` | Filtered finger joint rotations, beside the solved pose (see "Live hand filtering, off by default") | Implemented: offline comparison, and live output while the owner turns it on |
| `RetargetedPose` | A selected hand pose in a target skeleton's convention (Unity normalized humanoid) | Implemented (fingers); avatar calibration later |

## Future modules (documented, not created)

| Module | Owns | First slice that creates it |
|---|---|---|
| `tracking/slimevr/` | SlimeVR input: VMC skeleton first, SolarXR later if needed | SlimeVR integration |
| `interpretation/` | Gestures, contact, relationships | Semantic gestures |
| `integrations/mcp/` | MCP tools over `PerceptionApp` operations | MCP diagnostics |
| `compositing/` | Segmentation masks, visibility policies, pet overlays | Pet segmentation |
| More `perception/providers/` | Independent Pose/Hand/Face landmarkers, object detection, segmentation | Provider benchmarking |

## Roadmap

Revised after the first hardware test (Holistic GPU about 125 ms per frame, about 6.6 processed FPS):

1. ✅ Camera + Holistic provider
2. ✅ Landmark viewer
3. ✅ Recording (frames, timestamps, raw observations) and frame replay
4. ✅ Finger solver + VMC output to Warudo (Warudo takes SlimeVR body separately)
5. ✅ Recording reliability and per-stage timing (partial clips, failure diagnostics, concurrent image persistence), validated on the owner's hardware: no recorder skips at about 15 delivered frames per second (see "Recorder: ownership of a recording"). Done before: Warudo integration testing (see field observations) and a first set of representative recordings (open hands, fists, spread, thumb opposition, hand to cheek, and the problem cases: pinky, thumb at difficult angles, curled fingers with the palm turned)
6. **Now:** perception and frame delivery, the current limit on recording rate. Benchmarking on those recordings: Holistic GPU and CPU, with and without face blendshapes, Hand Landmarker alone, Pose Landmarker Lite alone, Hand + Pose
7. Small read-only MCP diagnostics: configuration, timing, frame counts, hand states and joint diagnostics, recording metadata, VMC status. No camera frames
8. Selectable perception configurations (Holistic stays a first-class option)
9. Spatial diagnostics: the first, diagnostic-only slice of anatomical spatial reasoning
10. Data-driven: alternative hand solvers, observation and anatomical calibration, smoothing. Measurement comes first: see "Motion-quality diagnostics"
11. Semantic gestures and contact
12. SlimeVR into the app (comparison against the anatomical model, then fusion)
13. Optical full-body reconstruction (webcam-only mode, without SlimeVR)
14. Object detection, then segmentation
15. SolarXR per-tracker access, if fusion needs it
16. Custom MediaPipe graphs, only if justified

Contracts get a revision pass at every new consumer.

## Field observations: first Warudo test

Recorded as observed on the owner's hardware. Causes are not assumed; each is to be settled with recordings and comparative tests before code changes.

**Setup:** a dedicated Warudo test scene (character, camera, one VMC receiver mapped to left and right fingers only), kept separate from the streaming scene. Reusing the streaming scene's receiver bent the whole body. That is consistent with the receiver still being mapped to body parts MotionLab doesn't send, but the cause wasn't isolated. In the test scene the body stays in T-pose, as expected for finger-only output.

**Worked:** browser → bridge → Warudo end to end; finger rotations animate the avatar; 1,095 messages relayed with no drops, rejections or send errors; MotionLab affected no bones besides the fingers; release appeared to work (preliminary: what the receiver did after release, and how long it took, weren't measured); fists showed positive flexion on both hands (preliminary).

**Observed limitations:**

| Observation | Candidate factors (unverified) |
|---|---|
| Pinky sometimes bends unnaturally | landmark error, solver geometry (zero-twist knuckle), no plausibility limits |
| Thumb accuracy depends heavily on viewing angle (also seen in other tracking apps) | depth uncertainty, fixed thumb rest direction, occlusion |
| Fingers vibrate while moving | landmark jitter, no smoothing, solver sensitivity; at about 6.6 processed updates per second motion is also stepped, which can look similar |
| Finger curl gets less reliable at some palm orientations and viewing angles | foreshortening, occlusion, depth uncertainty |
| Palm and wrist don't rotate on the avatar | by design: only finger bones are sent. The solver computes a palm frame internally, but sending wrist rotation is more than exposing it: parent-relative rotation, avatar wrist rest calibration, coordinate transforms, loss and fallback, and an authority rule when another source (SlimeVR) drives the arms. Palm reconstruction and wrist tracking authority stay separate |
| Tracking stops while the page is hidden | see known technical debt |

Perceived motion quality is several distinct problems with different remedies: stepped motion (inference rate, interpolation), vibrating joints (temporal filtering, better reconstruction), sudden wrong rotations (reliability evaluation, anatomical constraints), freezing then jumping (runtime scheduling, freshness handling). A faster provider may look much smoother without removing landmark jitter.

**Investigation candidates** (ordered later by ROI, after recordings): anatomical plausibility limits; chain-aware finger reconstruction; thumb-specific modelling and calibration; motion-adaptive smoothing; optional palm and wrist output; anatomical spatial reasoning as an extra constraint source; a desktop runtime independent of UI visibility.

## Field observations: first recording session

Derived statistics only; the clips stay on the owner's machine. Eight clips at 640×360, Holistic GPU with face blendshapes, verified model hash.

**Recording throughput and failure.** In the slow clips the first ~20 frames saved every 32–96 ms, then saved frames were about 1.7 s apart: the write backlog filled and later frames were skipped. 1,551 of 2,393 recorder candidates (65%) were skipped across the seven complete clips; two clips kept up at about 10 saved frames per second, so throughput varied between runs. One clip has no manifest: frame 23's image file was left empty by a write that failed with `InvalidStateError` just as writes slowed, the recorder kept writing 19 more frames, then finishing failed, so 42 good frames could not be replayed. Where the 1.7 s goes (encoding, opening, writing or closing the image file, the observation line) wasn't measured; the recorder now times each stage per frame. Those timings are elapsed wall-clock durations: they include browser scheduling and contention with inference, so they show where recording time goes, not isolated CPU or disk cost. Per-file writes through the File System Access API on Windows (for example antivirus scanning or a synced folder) are a hypothesis, not a finding. The single format-changing fix (one frames file instead of a file per frame) waits for those timings.

**Perception.** Recorded inference time: median 52–57 ms, p90 about 60 ms per clip, less than half the 125 ms seen in the first hardware test. The cause of the difference is not known; benchmarking should measure it before comparing providers. Hands occupy a small part of the 640×360 frame in this camera position; input resolution and effective hand size in pixels are benchmark variables (640×360, 1280×720, 1920×1080 if supported, a cropped hand region). A larger input doesn't guarantee better landmarks, since models resize internally.

**Hand reconstruction baseline** (current zero-twist solver, kept as the baseline): hands were solved in 97–100% of frames while in view; the right hand had more degenerate frames (35 versus 1). Hinge residual rises from index to pinky on both hands:

| Finger | Hinge residual p50 / p90 | Frames with a joint hyperextended past 10° |
|---|---|---|
| Index | 0–0.4° / 10–15° | 4–7% |
| Pinky | 8.5–10.7° / 29–35° | 7% left, 17% right |

The gradient is consistent across hands, which suggests something systematic (palm frame and finger reference directions, the zero-twist knuckle affecting outer fingers more, landmark accuracy for outer fingers, their size in the image), but it doesn't identify the cause. An open hand still reads 30–60° of summed curl per finger.

Jitter as measured here (median second difference about 3° per joint per frame, p90 13–21°) is only indicative: skipped frames make observation intervals irregular, and it isn't normalized by time. Motion-quality diagnostics should report degrees per observation, degrees per second, the residual from an estimated smooth path, variation during stationary poses, and the observation intervals. Stationary open-hand segments and the clips that kept up are the ones suited to stability measurements; heavily skipped clips still serve for anatomical fit and difficult viewing angles.

## Field observations: instrumented recording (Windows)

**Historical baseline: the serial recorder, before concurrent persistence.** The current recorder and its measured result follow in "Recorder: ownership of a recording".

Derived statistics only; the clip stays on the owner's machine. One 34.5 s clip, manifest v2, status `complete`, 640×360, Holistic GPU, JPEG quality 0.92, verified model hash.

**Where recording time goes.** 414 frames saved, 103 skipped by the recorder (102 counted per frame plus 1 trailing), 2 missed by the source, none abandoned; the totals reconcile. The source delivered about 15 frames per second; about 12 per second were saved.

| Stage (ms per frame) | Mean | Median | p95 | Max |
|---|---|---|---|---|
| Copy pixels | 0.1 | 0.1 | 0.2 | 0.2 |
| Encode JPEG | 19.4 | 10.7 | 54.4 | 98.2 |
| Open image file | 4.0 | 2.9 | 8.0 | 63.3 |
| Write image data | 0.7 | 0.5 | 0.7 | 35.3 |
| **Close image file** | **61.7** | **59.1** | **77.7** | **112.5** |
| Write observation line | 1.7 | 0.9 | 5.5 | 41.5 |

- The recorder's write queue is one serialized worker: 87.5 ms of work per frame gives a capacity of 11.4 frames per second. The measured throughput agrees: 414 frames over the 34.5 s span plus the 1.7 s spent draining the queue after stopping is 11.4 per second. The queue filled at frame 83 (5.6 s), then each frame waited about 1.6 s (median). A deeper queue would delay skipping, not prevent it.
- Closing an image file takes about 60 ms from the first frame, with an empty queue, and stays flat over the clip (third-by-third medians 59, 61 and 58 ms). It doesn't correlate with queue backlog (r = 0.04). Under the conditions measured it is an approximately constant cost per file; that doesn't rule out other forms of contention.
- Writing the bytes takes under a millisecond; the time goes into committing each file. Whether the close cost depends on file size wasn't measured: these frames were all JPEGs of similar size.

**Cause: not yet isolated.** The File System Access API writes to a temporary file and commits it on `close()`. Whatever runs at that point (the browser's checks on the committed file, antivirus scanning, a synced folder) is the leading hypothesis. In a smoke test against the browser's private file system on Linux, the same close took about 0.5 ms. That changes both the operating system and the storage backend, so it doesn't isolate the folder, Windows or the browser as the cause.

**Next: a storage benchmark before any format change.** `npm run dev`, then open `/storage-benchmark.html`. It writes synthetic random bytes, never camera frames, into a new run folder, `motionlab-storage-benchmark/run-<id>/`, inside a folder the user picks; it deletes only that run folder, and only when asked. It compares one file per frame (`.jpg` and `.bin`, to test extension-dependent handling), four files in flight (to test whether the close cost is latency that overlaps), and chunk files of 30 and 150 frames with an index of offsets and lengths. Run it in the recording folder and in an ordinary local folder with the same frame count and payload size; "Copy report" gives derived timings only.

Reading the results:
- Random bytes named `.jpg` are not necessarily handled like valid JPEG content by the browser or antivirus. If the extension matters, a follow-up with valid synthetic JPEGs isolates that.
- The strategies run in a fixed order, so caching or background scanning can favor later ones. Repeating a run shows how stable the numbers are.
- The benchmark measures storage alone: encoding, observation writes and live perception are excluded, so its capacity is an optimistic estimate for recording, not a guaranteed bound.

What each outcome points to:
- **The local folder is enough faster:** guidance on where to record, no code change.
- **Concurrency is enough:** clip v2 stays. Image files are persisted concurrently, while frames are still committed in order, so frame order, observation association, bounded memory and failure accounting keep their current guarantees. The recorder's whole write process does not become concurrent.
- **Only chunking is enough:** a new storage representation, designed together with its recovery guarantees. A chunk is not committed until it is closed, as `raw-observations.jsonl` already is today, since it stays open for the whole recording.

**Benchmark results (Windows, Edge).** Four runs, 150 frames of 59 KiB synthetic random bytes each. Every run used that one payload size. Run 3 was in a OneDrive-synced folder. Run 4 is taken to be a local application-data folder outside any synced folder: its report's note is blank, so the folder is assumed. The folders of runs 1 and 2 weren't recorded. Throughput is storage alone, in frames per second:

| Strategy | Run 1 | Run 2 | Run 3 (synced folder) | Run 4 (local folder, assumed) |
|---|---|---|---|---|
| One file per frame, `.jpg` | 16.9 | 14.9 | 16.4 | 17.3 |
| One file per frame, `.bin` | 17.4 | 16.9 | 17.4 | 17.8 |
| Four files in flight | 52.2 | 55.3 | 53.3 | 54.6 |
| Chunks of 30 frames | 340 | 346 | 339 | 349 |
| Chunks of 150 frames | 732 | 690 | 692 | 647 |

Observations under these conditions (one machine, one browser, one payload size); environmental contributions such as antivirus or the browser's own checks are not isolated:
- **The synced folder doesn't appear to explain it.** In run 4, whose folder is assumed to be local, the median close still took 54 ms per file, and throughput barely changed from run 3. Recording somewhere else is not expected to be a fix.
- **The extension made little difference.** `.jpg` and `.bin` files cost about the same.
- **The close cost overlaps.** Four files in flight gave about 3.3x the throughput of one. Each close took longer (about 67–70 ms), but the closes ran at the same time. That is enough headroom for the roughly 15 frames per second the source delivers, so concurrency is the chosen change (see below).
- **Chunking is far faster** (21–44x), and it stays an evidence-supported alternative. It would need a new storage representation and its own recovery guarantees, so it waits until concurrency proves not to be enough.
- These are storage-only, optimistic estimates. Encoding, observation writes and live inference are excluded, so they are not recording throughput and don't guarantee it. The measurement that decides is a real recording with the concurrent recorder, compared with the instrumented clip above. That measurement is recorded under "Recorder: ownership of a recording".

## Recorder: ownership of a recording

`ClipRecorder` (`recording/clipRecorder.ts`) persists up to `PERSISTENCE_SLOTS` (4) image files at once and keeps clip format v2. It has four responsibilities, each owned by one part of the class:

- **Frame acceptance** (`capture`). Copies the pixels during delivery and assigns the capture-order index. When `MAX_PENDING_FRAMES` (20) frames are outstanding, the frame is skipped and counted. A frame stays outstanding from acceptance until it is committed or dropped, so the bound counts queued frames, images being persisted, and images persisted but waiting for an earlier frame to commit. Waiting images hold no pixel copy: the encoder closure is released when persistence starts.
- **Concurrent image persistence** (`pump`, `persist`). Encodes the image and opens, writes and closes its file, in at most four slots. Frames start in capture order and can finish in any order.
- **Ordered frame commitment** (`commitReady`). One serialized chain writes the observation lines in capture order, starting each only once that frame's image file is closed. The observation travels in the frame's own record, so it can only be written beside its own image. A frame is committed when its image is closed and its observation line is written. Committed frames are always a prefix of the accepted frames, as before. A frame whose observation line is being written is `committing`: it belongs to that write, and nothing else can drop it.
- **Lifecycle and failure** (`fail`, `drain`, `finish`, `abort`).
  - The failure at the lowest frame index stops the recording, because that is where the committed prefix ends.
  - New frames are refused after a failure. Frames at or past the failure never start persisting, and frames below it still persist and commit.
  - If a lower-index frame fails after a higher-index one (completion order is not capture order), the lower-index failure replaces it. Clip v2 records one failure, so failures of frames past the stop are not listed; those frames are counted in `framesAbandoned`.
  - Each accepted frame reaches exactly one terminal state, committed or dropped, and leaves the outstanding count once. A frame persisting or committing is settled by its own operation: a stop that arrives meanwhile is checked when that operation finishes, and a commit already under way completes.
  - `finish()` and `abort()` settle every image still being persisted and every commit before closing the observations file, writing the manifest or removing the folder.
  - At finish, image files of uncommitted frames are removed (best effort). Those are partial files from a failed write, or complete files persisted past the failure.

Payload lifetimes are explicit, so memory held by the recorder stays bounded by the outstanding frames rather than growing with the recording:

| Data | Held until |
|---|---|
| Pixel copy (the encoder's closure) | Persistence of the frame's image starts, or the frame is dropped |
| Raw observation (the provider's original output) | The frame is committed or dropped |
| Manifest entry and recording timings | `finish()` writes the manifest |

Manifest entries still grow with the length of the recording, as they did before.

Additive, optional v2 diagnostics: `capture.persistenceSlots`, and per frame `recording.commitWaitMs`, the time from the image file closing to the start of the frame's commit. `queueWaitMs` now means the wait for a persistence slot. Clips recorded before this change have neither field and still validate. Stage timings under concurrency are elapsed times that overlap between frames, so they no longer add up to recording capacity. Throughput comes from frame timestamps against wall time, and the slot wait and commit wait show which side is the limit.

**Measured result (Windows, Edge).** One recording with the concurrent recorder, under the same conditions as the serial baseline above: 640×360, Holistic GPU (`@mediapipe/tasks-vision` 1.3.0, verified model, face blendshapes on, segmentation off), JPEG quality 0.92, clip v2, four slots, 20 outstanding frames. Derived statistics only; the clip stays on the owner's machine.

| | Serial baseline | Concurrent recorder |
|---|---|---|
| Recording span | 34.5 s | 55.4 s |
| Frames saved | 414 | 818 |
| Skipped by the recorder | 103 (19.9%) | 0 |
| Missed by the source | 2 (0.4%) | 17 (2.0%) |
| Abandoned | 0 | 0 |
| Peak outstanding frames | 20 of 20 | 4 of 20 |
| Slot (queue) wait, median / max | 1586 / 1928 ms | 0 / 0.1 ms |
| Source frames accounted for per second (delivered plus missed) | about 15.04 | about 15.08 |
| Frames delivered to the recorder per second | about 14.98 | about 14.77 |
| Frames saved per second | about 12.00 | about 14.77 |
| Recorder retention (saved of delivered) | 80.1% | 100% |

| Stage (ms per frame) | Mean | Median | p95 | Max |
|---|---|---|---|---|
| Copy pixels | 0.1 | 0.1 | 0.2 | 0.2 |
| Wait for a slot | 0.0 | 0 | 0 | 0.1 |
| Encode JPEG | 8.5 | 6.9 | 17.8 | 75.1 |
| Open image file | 7.0 | 3.2 | 41.5 | 62.6 |
| Write image data | 0.7 | 0.5 | 1.4 | 47.6 |
| Close image file | 68.4 | 64.6 | 94.4 | 125.2 |
| Wait for an earlier frame's commit | 0.2 | 0 | 0.8 | 10.9 |
| Write observation line | 3.5 | 1.4 | 8.9 | 54.5 |

Under concurrency these stage times overlap between frames, so they don't add up to a capacity.

- **The recorder is no longer the limit for this workload.** Every frame the source delivered was saved, in order: indices and file names are sequential, timestamps strictly increase, and per-frame missed and skipped counts reconcile with the totals. The saved rate rose because the recorder stopped skipping. Upstream throughput didn't improve: the accounted source rate stayed at about 15 per second, and the rate delivered to the recorder fell slightly (14.98 to 14.77 per second) because more source frames were missed.
- **Both new boundaries had headroom.** Slots were almost never waited for, peak occupancy was 4 of 20, and commits rarely waited behind an earlier frame.
- **Each close took a little longer** (median 64.6 ms, against 59.1 ms serially), as the storage benchmark predicted for files in flight. The closes overlap, so this no longer limits throughput.
- **Source misses rose from 2 to 17.** All are single frames, spread across the clip. This recording doesn't establish the cause: possible contributors are the recorder's own work on the page (encoding, file operations), perception, or the camera. The recorder no longer has a storage backlog, but its work could still contend with perception and frame delivery; that is worth measuring. Source misses are separate from recorder skips. The perception and frame-delivery investigation (roadmap item 6) should look at them.

**Decisions this supports:** keep the concurrent recorder, four slots, 20 outstanding frames and clip format v2. Further recorder tuning, a deeper queue and chunked storage are deferred until a concrete need appears, such as higher resolution or a faster perception provider. Chunking remains the evidence-supported alternative from the benchmark.

**Limitations:** one comparable recording, not a controlled, repeated benchmark or a maximum-capacity test. Only the manifest was inspected: image contents, the integrity of the observations file and replay of this clip were not checked independently. Four slots is the initial configuration and has not been tuned; this workload gives no reason to tune it.

## Field observations: baseline motion recordings (December 2026)

These are the owner's first representative recordings for the motion-quality investigation (see "Motion-quality diagnostics"), made after it merged. Derived statistics only; the clips stay on the owner's machine. All seven clips used the same configuration:
- capture: 640×360 from the live camera, with `source-capture` timestamps;
- perception: Holistic GPU (`@mediapipe/tasks-vision` 1.3.0, verified model hash, face blendshapes on);
- storage: JPEG quality 0.92, clip v2, the concurrent recorder with four slots and 20 outstanding frames.

| Clip | Frames saved | Span | Missed by the source | Skipped by the recorder | Peak outstanding | Abandoned | Status |
|---|---|---|---|---|---|---|---|
| 1 | 253 | 17.1 s | 5 | 0 | 4 | 0 | complete |
| 2 | 276 | 18.9 s | 9 | 0 | 4 | 0 | complete |
| 3 | 650 | 44.3 s | 17 | 0 | 5 | 0 | complete |
| 4 | 358 | 24.7 s | 15 | 0 | 5 | 0 | complete |
| 5 | 718 | 48.6 s | 15 | 0 | 5 | 0 | complete |
| 6 | 626 | 41.9 s | 5 | 0 | 4 | 1 | partial |
| 7 | 337 | 23.1 s | 12 | 0 | 5 | 0 | complete |
| **Total** | **3,218** | **218.6 s** | **78** | **0** | | **1** | |

- **Cadence:**
  - The median interval between saved frames was 64.1 ms in every clip, and saved rates were 14.4–14.9 frames per second. This matches the earlier "about 15 per second" accounted source rate (see "Recorder: ownership of a recording").
  - The longest intervals (129–144 ms) are about two frame intervals, which fits a single missed source frame.
  - That the camera, rather than inference, sets this cadence is an inference these clips don't isolate. The perception and frame-delivery investigation (roadmap item 6) owns that question.
- **Recorder:** it kept up in every clip, with no skips and at most 5 of 20 frames outstanding.
- **Clip 6 failed while closing an image file:**
  - The manifest records operation `close-image`, frame 626, `InvalidStateError` ("An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.").
  - The recording stopped at that frame and was saved as a partial clip: frames 0–625 are committed, with images and observation lines, and one frame is counted as abandoned.
  - The next recording completed normally.
  - **Recovery behaved as designed** (see "Recorder: ownership of a recording", Lifecycle and failure). In the first recording session, a failure left a clip without a manifest, so its 42 good frames could not be replayed. This failure kept every frame committed before it, in a replayable clip.
  - This is the second time `InvalidStateError` has been seen on an image file (the first is under "Field observations: first recording session"). **The cause is not established:** another process touching the destination files, folder synchronization and the browser's file-system access are hypotheses, not findings. One failure in seven recordings is not a rate.
- **What was checked:**
  - Checked:
    - all seven manifests;
    - that every image file the manifests reference is present, with no extra or empty image files;
    - that every observation line parses;
    - that each clip's line count, `frameIndex` and `timestampMs` match its manifest frame for frame.
  - Not checked: image contents were not decoded, and replay of these clips was not tested.

**Decisions this supports:** no recorder change. Keep recording the failure details; if `InvalidStateError` recurs often enough to cost material, revisit it then with the stage timings and the destination folder's conditions.

### Motion-quality baseline measurements from these clips

Reproduced with the offline runner (see "Offline analysis of recorded observations"); derived statistics only. The clips, their observations and the reports stay on the owner's machine.

**Provenance:**
- *Original inference* (each report's `provenance.inference`, read from the clips): provider `mediapipe.holistic`, model `holistic_landmarker float16 v1 (GPU)`, verified model asset, configuration `{ delegate: "GPU", runningMode: "VIDEO", outputFaceBlendshapes: true, outputPoseSegmentationMasks: false }`; capture 640×360.
- *Offline analysis* (`analysis`): mode `offline`, revision `cdb9fd2` (the merge of #39) with `modified: false`, hand hold 400 ms; report version 2 with the default settings (reference half-window 150 ms, low-motion speed 30°/s for at least 500 ms, extension threshold 10°).
- *Command:* `npm run diagnose:motion-quality -- <folder of the seven clips> --out <folder outside it> --created-at 2026-12-13T00:00:00Z`. All seven clips were analysed, each over all its committed frames (clip 6: 626 of 626, with no excluded observation lines), and no report reached the collection limit.
- *Reproducibility:* a second run gave byte-identical reports. The hand, settings and frame values (29,435 compared values) are identical to the reports of the reviewed runner before merge and to the preliminary reports made before the runner existed.
- *Inputs:* the SHA-256 fingerprints below identify the analysed inputs. They let a later experiment show it ran on the same population without sharing the recordings.

| Clip | Manifest SHA-256 | Committed observations SHA-256 |
|---|---|---|
| 1 | `942bf65fb0b9f881687d1ac4bab6be2d8964b465ca3c817bede71b3436b3b192` | `a7d5c5c51aeb54599f0037ceb678c625345c0b973613d083f3ddb23e631a8f05` |
| 2 | `cd7c56074564e68498d0f0743a0fbad274a6e04f1662055a962557ba4160c6de` | `808a632b28f9aaa0535135a3f635f5ef937951060af86dfd35b1f4ae0568993c` |
| 3 | `3bbcfbed16d46ddc934ece5febfcc320f7288597fede03c3039b80402fe51c45` | `45a61c030e6a5950aa5c1d893b086db8d73b0561f2e6028b4a52c59182c17e59` |
| 4 | `7dacc0674cec313ee972bb1c2858238a67bcf60557f8f8b6ac17612d295ba369` | `0cefbc3625ba89d3e9d9c5464f5f9b4c334b137719302ffd07afac58f6953480` |
| 5 | `cac9a12b8ba51f8bd946906ef5b57df4fb821a7c8c4429ea28f85185ee9e7e29` | `2750d12d9b21433db8822b854734a33622241fb82874cc7de40bc97eab896a92` |
| 6 | `7e9133b8dd1e2d1baa97c5a4d105a61aa0676494a51b8d8298dcb6ed0c4552d9` | `1f5b19a94f8a4b2ce59e45eab097b69294d2715d5393db63d17169b90ed0aeba` |
| 7 | `2f8dbac2c23ab4f54d2c3162be86d5e356cf0d84e3598153549521ffef6dbe43` | `a84b724d6cd0b017a0da6ea574c1ca9ac4e14effd5a9046d8cbce8c01d9b4e5a` |

The manifests don't record what movement each clip shows, so the statistics below are not tied to particular movements.

**Tracking continuity** (`hands.<side>.tracking`; counts are frames unless noted). *Evaluations* are what the solver produced for each frame; *outputs* are what was sent after the hold policy (released frames include frames before the hand was first seen); a *release* is a transition into the released output state, from solved or held. A hold running out is one cause; a hand lost more than the hold after its last fresh solution, or at a timestamp earlier than it, is released at once; a *reacquisition jump* is the largest absolute change over the channels between the last solved frame before a gap and the first after it; the table gives the median and maximum of those per-reacquisition values.

| Clip | Left solved / missing | Left held / released | Left reacquisitions (after release) | Left jump p50 / max | Right solved / missing | Right reacquisitions (after release) |
|---|---|---|---|---|---|---|
| 1 | 251 / 2 | 2 / 0 | 2 (0) | 5.8° / 12.9° | 27 / 225 | 12 (5) |
| 2 | 276 / 0 | 0 / 0 | 0 | – | 6 / 270 | 4 (3) |
| 3 | 615 / 35 | 26 / 9 | 8 (4) | 19.5° / 49.7° | 5 / 644 | 1 (1) |
| 4 | 249 / 109 | 85 / 24 | 27 (4) | 55.3° / 95.9° | 3 / 355 | 2 (2) |
| 5 | 596 / 122 | 50 / 72 | 20 (3) | 25.3° / 74.1° | 55 / 662 | 35 (18) |
| 6 | 511 / 105 | 72 / 43 | 32 (2) | 80.1° / 183.5° | 40 / 586 | 29 (10) |
| 7 | 145 / 190 | 54 / 138 | 14 (5) | 35.8° / 149.4° | 12 / 323 | 10 (9) |

A few frames were *degenerate* (a hand detected but not solvable): left 10 in clip 6 and 2 in clip 7; right at most 2 per clip.

- **Measured:** the right hand was solved in 0.8–10.7% of each clip's frames, and the left hand in 43–100%. In clips 1 and 2 the left hand was tracked almost without a break. In clips 3–7 it was lost and found again 8–32 times per clip, and the median of the reacquisition jumps (each the largest channel change) was 19–80°.
- **Not established:** why the right hand was rarely detected (out of view, occluded, or not detected while visible). Whether a reacquisition jump is a tracking error or real movement during the gap: a jump spans a gap of 126 ms to 4.4 s (left), and the hand can move in that time.

**Variation within continuous tracking** (left hand, `hands.left.pooled`, all 19 channels pooled; measured only between fresh samples within a segment, never across a held or absent hand):

| Clip | Fresh samples | Segments | Step p50 / p95 | Reference residual p50 / p95 | Low-motion windows | Low-motion SD p50 / p95 | Low-motion range p50 |
|---|---|---|---|---|---|---|---|
| 1 | 4,769 | 57 | 0.61° / 1.96° | 0.49° / 1.51° | 38 | 0.74° / 1.13° | 2.96° |
| 2 | 5,244 | 19 | 0.96° / 5.01° | 0.77° / 4.61° | 62 | 1.33° / 2.65° | 6.12° |
| 3 | 11,685 | 171 | 1.16° / 7.34° | 0.86° / 5.32° | 220 | 2.79° / 7.05° | 10.75° |
| 4 | 4,731 | 532 | 4.62° / 28.12° | 3.66° / 20.94° | 46 | 1.73° / 3.33° | 5.51° |
| 5 | 11,324 | 399 | 1.77° / 11.36° | 1.41° / 8.21° | 298 | 2.21° / 3.90° | 8.10° |
| 6 | 9,709 | 627 | 3.14° / 29.47° | 2.55° / 23.82° | 160 | 2.52° / 4.13° | 8.84° |
| 7 | 2,755 | 285 | 2.28° / 15.27° | 1.78° / 10.71° | 49 | 2.31° / 4.93° | 9.34° |

*Step* is the change between consecutive fresh samples. *Reference residual* is the departure from a straight-line fit through neighbouring samples within ±150 ms. *Low-motion windows* are stretches where that fit's slope stays under 30°/s for at least 500 ms, and *SD* and *range* are the variation of the channel within each window.

- **Measured:** within estimated low-motion windows, the median per-window standard deviation was 0.74° in clip 1 and 1.3–2.8° in the other clips. The median per-window range was 3.0–10.8°.
- **What it means and doesn't:** low-motion variation is evidence relevant to jitter. It is not an independently established noise floor: the windows are estimated from the same observations, a slow deliberate movement under 30°/s also counts as low motion, and per-channel variation includes the solver's response to landmark changes. The reference residual is derived from the same samples, so it is not ground truth either; fast deliberate movement departs from a straight-line fit too.
- The right hand gives too few continuous samples (at most 1,045 pooled fresh samples per clip, 1.0–2.5 per segment on average, and no low-motion windows) for a variation measurement.

**Solver fit** (`hands.<side>.fit`). It shows how far solutions depart from the solver's representation, not measured solver error:
- Hinge residual is the sideways bend that the PIP and DIP hinges discard. For the left hand its median per finger was −6.2° to 13.6°, and its 95th percentile reached about 35° (little finger in clips 2 and 5).
- Extension beyond 10° is flexion below −10°. In clips 3–6 the left little-finger MCP was beyond it in 21–34% of fresh frames, and in clip 6 every measured left-hand flexion channel was beyond it in 6–33% of frames. The check applies to finger flexion only, not to abduction or thumb bend. The right hand's shares (up to 100%) rest on 3–55 solved frames per clip and don't support a conclusion.
- These are excursions beyond a configured angle, not anatomical impossibilities. Whether they come from the landmarks or from the solver's geometry is not isolated here.

**Measurement limitations:**
- One person, seven recordings made one after another on one day with one capture configuration, GPU inference. Camera position and lighting were not recorded. Replaying the images on another machine or delegate could give different observations; this analysis reuses the recorded ones.
- The capture cadence is about 15 per second, so every temporal statistic is limited to that sampling. Each clip's source misses (5–17) are counted over the analysed frames (`frames.sourceMissed`). Only misses that fall inside a measured interval between fresh samples affect the channel statistics; `intervalsSpanningMissedFrames` counts those affected channel intervals (summed over channels when pooled), not the misses themselves.
- The derived reference and the low-motion windows come from the same observations. None of these statistics is ground truth.
- Measurements are per channel. The pooled values combine 19 channels with different ranges and roles, so they describe the population, not any single joint.
- The hold duration (400 ms) shapes the held, released and reacquisition counts. Another hold duration would split the same gaps differently.

**Decisions this supports:**
- Temporal filtering can be evaluated on the left hand of all seven clips: there is a fixed, fingerprinted population with 38–298 low-motion windows per clip, and a variation baseline to compare against.
- A filter cannot be judged on the right hand. It also cannot address tracking discontinuities: a held or released hand and a reacquisition jump are separate problems from variation within a segment, owned by the hold policy and by reliability work. A filter must restart, not smooth, across them, and its evaluation must report jumps apart from within-segment variation.
- Fit excursions are solver and anatomy questions. A temporal filter can attenuate their visible effects without correcting their underlying cause.

## Field observations: exploratory recordings during the first live-filter test (December 2026)

The owner's first session after live hand filtering merged (#57), with Warudo, OBS, an estimated 16–18 browser tabs (owner's estimate; the exact count is unknown) and the other usual applications running. The computer had been running for about three days (owner's estimate: from Friday 11 December in the afternoon, about 71–72 hours when it was shut down on Monday 14 December; not measured by the system). Seven clips (E1–E7). They are **exploratory performance evidence**: not validation recordings (D6), and not used to choose or adjust filter parameters. Derived statistics only; the clips stay on the owner's machine. All seven used the December configuration (640×360 live camera, `source-capture` timestamps, Holistic GPU with a verified model hash and face blendshapes, JPEG 0.92, clip v2, four persistence slots, 20 outstanding frames).

| Clip | Span | Saved (per s) | Perceived per s, while frames arrived | Camera per s | Recorder skips | Source misses | Inference median | JPEG encode median | Encodes over 600 ms | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| E1 | 18.8 s | 84 (4.4) | 16.4 | 24.1 | 224 | 146 | 52 ms | 1,158 ms | 61 % | complete |
| E2 | 29.5 s | 96 (3.2) | 16.1 | 24.3 | 378 | 242 | 55 ms | 1,208 ms | 83 % | complete |
| E3 | 29.3 s | 194 (6.6) | 16.9 | 26.7 | 300 | 288 | 57 ms | 79 ms | 37 % | partial |
| E4 | 18.4 s | 107 (5.8) | 18.2 | 29.5 | 228 | 208 | 59 ms | 90 ms | 47 % | partial |
| E5 | 20.4 s | 68 (3.3) | 16.9 | 24.8 | 277 | 160 | 54 ms | 1,206 ms | 84 % | complete |
| E6 | 22.1 s | 85 (3.8) | 15.8 | 24.7 | 264 | 196 | 58 ms | 1,184 ms | 66 % | complete |
| E7 | 36.0 s | 96 (2.6) | 16.7 | 24.2 | 97 | 680 | 59 ms | 80 ms | 42 % | complete |

*Perceived* counts saved frames and recorder skips (every perceived frame is offered to the recorder); *camera* adds the source misses. E7's perceived rate excludes its two stalls.

**Observed:**
- **Perception kept its rate while the recorder fell behind.** 16–18 frames per second while frames arrived, with inference at a median of 52–59 ms, which by itself caps processing near 16–19 per second. The camera presented about 24–30 frames per second (about 15 in December; the cause of the difference isn't established), so most source misses are frames presented while inference ran.
- **The recorder's limit was the encoding stage.** `encodeMs` is the asynchronous wall-clock latency of that stage: from the start of the frame's persistence until execution resumes after the encoding promise settles, so it includes waiting for the promise and for the continuation to be scheduled. It is not the isolated CPU or GPU cost of the conversion. It was bimodal: either 5–90 ms or close to 1.2 s, switching within a clip in runs of 4, 8, 12 or 16 frames. December's medians were 7–8 ms. With four slots and an encoding stage of about 1.2 s, the recorder's capacity is roughly 3.3 frames per second, an approximation that matches the saved rates; the queue stayed full (20 of 20) and frames waited up to about 6.5 s for a slot.
- **The four slow encodes of a run did not finish together.** They started about 70 ms apart and each took its own ~1.2 s (median spread of starts 231 ms, of ends 165 ms). That argues against four conversions waiting on one shared event. One run that turned fast did end within 30 ms.
- **E6, with MotionLab visible throughout (owner's account), encoded slowly for most of the clip.** That weakens an explanation by window visibility alone. It doesn't rule out other scheduling or throttling effects.
- **E7 has two complete stops in frame delivery:** 5.2–20.1 s (14.9 s) and 24.1–33.8 s (9.6 s). No frame was delivered to MotionLab's processing callback. When delivery resumed, the presented-frame counter (`presentedFrames`) had advanced by 351 and 220 frames across the gaps (about 23 per second). The interruption is established for MotionLab's callback, not for every camera or browser subsystem. The misses are counted when the next frame arrives, so they don't show what the page did meanwhile. Saving between the stops was mostly fast.
- **E3 and E4 ended partial** with `InvalidStateError` on `close-image`, like clip 6 in December and the first recording session. That makes four occurrences across three sessions: not a rate.

**Owner's account of E7 (not recorded in the clip):** MotionLab visible, then Warudo brought in front without maximizing, then Warudo maximized. Which stop belongs to which condition is not established. The last resumption ends 2.2 s before the recording does, which fits returning to MotionLab to stop it, but that is an inference.

**Inferred, consistent with known limitations:** the stops match the known behavior under "Known technical debt": the browser stops presenting video frames to a hidden or covered page, so `requestVideoFrameCallback` stops firing. With no frames, the hold policy isn't evaluated: what the stops establish is an **absence of pose updates**, not a release. Three levels stay apart: MotionLab submitted no new pose messages (it submits at most one per processed frame, and only while the bridge is connected); the bridge relays only what it is submitted, so it relayed none; what the avatar showed meanwhile is the receiver's behavior.

**Hypotheses for the slow encodes, not established:** contention for the GPU or the browser's GPU process with Warudo, OBS and inference (if the December clips were made without Warudo and OBS running, that would fit); browser task scheduling under load; accumulated state after extended uptime (browser resources, memory pressure, graphics-runtime state), which no evidence here supports or rules out. Visibility-dependent throttling alone is weakened as an explanation by E6. Nothing here isolates any of them.

### E8: reduced-workload recording (15 December 2026)

This is the reduced-workload recording that investigation B asked for, made after the owner restarted the computer. It is a **healthy reduced-workload baseline**, and like E1–E7 it is exploratory evidence, not a D6 validation recording. It is not a single-variable comparison with E1–E7, and it is not an acceptance threshold. Derived statistics only.

**Configuration (recorded in the manifest):** the same as E1–E7. 640×360 live camera, `source-capture` timestamps, Holistic GPU with a verified model hash and face blendshapes, JPEG 0.92, clip v2, four persistence slots, 20 outstanding frames.

**Conditions (owner's account):**
- Warudo and OBS fully closed.
- 13 browser tabs open.
- Recorded after the computer was restarted.

**Requested but not confirmed by the owner:**
- MotionLab visible throughout. This is consistent with the absence of delivery stops, but that doesn't confirm it.
- The VMC bridge not started.
- `main` pulled before starting. The clip doesn't record the MotionLab revision.

**Observed** (from the manifest and `raw-observations.jsonl`):

| Clip | Span | Saved (per s) | Perceived per s | Camera per s | Recorder skips | Source misses | Inference median | Encoding stage median (p95, max) | Encodes over 600 ms | Peak pending | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E8 | 37.3 s | 561 (15.0) | 15.0 | 15.1 | 0 | 1 | 33 ms | 5.9 ms (9.9 ms, 61.6 ms) | 0 % | 3 of 20 | complete |

- The recorder kept up. Queue wait was at most 0.1 ms, and the largest interval between saved frames was 144 ms. The median interval was 64.1 ms, the same as in every December baseline clip.
- The camera delivered about 15 frames per second, as in December, not the 24–30 of E1–E7.
- The inference median was 33 ms, not 52–59 ms. This is a measured result in its own right, separate from the encoding stage's. Nothing here establishes that the two have a common cause, so baseline records keep measurements across the whole pipeline, not the encoder's alone.

**Conditions that changed from E1–E7.** None of these is isolated:
- the computer was restarted, after about three days of uptime (owner's estimate);
- Warudo and OBS were closed;
- 13 browser tabs were open, against an estimated 16–18;
- the camera delivery rate was lower, which lowers the recorder's incoming load but doesn't explain encoding-stage waits of about 1.2 s;
- the inference time was lower.

E8 shows that the current recorder can keep up under these conditions without changes. It doesn't attribute the slow encodes of E1–E7 to GPU contention, extended uptime or any other single cause, and it is no reason to replace the encoder.


### E9–E11: workload comparisons (17 December 2026)

These recordings add Warudo and OBS back one at a time, as investigation B planned. They were recorded in the order E9, E11, E10, without a restart between them. Like E1–E8, they are exploratory evidence, not D6 validation recordings. Derived statistics only.

**Configuration (recorded in each manifest):** the same as E1–E8: 640×360, Holistic GPU with a verified model hash, JPEG 0.92, clip v2.

**Conditions:**
- **Reported:** each test was named by its condition: E9 MotionLab with Warudo (OBS closed), E11 with Warudo and OBS, E10 with OBS (Warudo closed). The owner reported 18 browser tabs at the time of the system snapshot below, taken after the tests. The owner also observed a slight lag in the operating system when opening folders. That is a subjective observation and isn't attributed to anything.
- **Requested, not confirmed:**
  - MotionLab visible throughout;
  - OBS recording, not just open, in E11 and E10;
  - the VMC bridge running with Warudo receiving;
  - `main` pulled before starting. The clips don't record the revision.

**Observed** (from each manifest and `raw-observations.jsonl`; every saved frame has its image and observation line):

| Clip | Workload | Span | Saved (per s) | Camera per s | Recorder skips | Source misses | Inference median | Encoding stage median (p95, max) | Encodes over 600 ms | Peak pending | Largest arrival gap | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E8 | MotionLab alone | 37.3 s | 561 (15.0) | 15.1 | 0 | 1 | 33 ms | 5.9 ms (9.9, 61.6) | 0 % | 3 of 20 | 134 ms | complete |
| E9 | with Warudo | 35.2 s | 507 (14.4) | 14.9 | 0 | 19 | 42 ms | 7.2 ms (55.9, 85.0) | 0 % | 4 of 20 | 217 ms | complete |
| E11 | with Warudo and OBS | 40.0 s | 545 (13.6) | 14.9 | 0 | 52 | 45 ms | 8.0 ms (56.7, 124.0) | 0 % | 4 of 20 | 201 ms | complete |
| E10 | with OBS | 31.7 s | 474 (14.9) | 14.9 | 0 | 0 | 35 ms | 5.1 ms (11.9, 57.4) | 0 % | 3 of 20 | 267 ms | complete |

- **The recorder kept up in all three.** It made no skips, queue wait was at most 0.1 ms, nothing was abandoned, and every clip is complete. The slow mode of E1–E7 (an encoding stage of about 1.2 s) didn't occur.
- **There were no delivery stops.** The longest gap between arrivals was 267 ms (E10).
- **Inference and source misses were higher in the clips with Warudo.** Inference medians were 42–45 ms against 33–35 ms, and source misses 19–52 against 0–1. The encoding stage's p95 was also higher (56–57 ms against 10–12 ms). This is one clip per condition, so it is an association, not an established effect.
- **The camera delivered about 15 frames per second in every clip,** as in E8 and December, not the 24–30 of E1–E7.

**System snapshot (operator-run, read-only system query, taken after the tests, not during them), at about 00:51 UTC on 17 December 2026:**
- uptime 2 h 40 min, so the computer had been restarted again since E8. The manifests were written 6–10 min before the snapshot (`createdAt` 00:40–00:45 UTC), so uptime during the recordings was about 2 h 30 min (derived);
- physical memory 31.1 GiB, of which 10.4 GiB was free;
- the largest working sets were the browser's processes (about 5.9 GiB over the 11 listed) and OBS (0.7 GiB). Summed working sets are not exclusive memory use.

**What E9–E11 change in the hypotheses.** The slowdown did not recur during E9–E11, with Warudo and OBS running together or apart. That weakens workload alone as the explanation for E1–E7. The snapshot after the tests recorded 18 browser tabs, comparable to the estimated 16–18 during E1–E7. That weakens tab count as an explanation, but doesn't isolate it, because the count during the recordings wasn't reported separately.

Two notable differences remain unresolved between the healthy records (E8–E11) and the degraded one (E1–E7), and they are confounded with each other:
- **Uptime.** E8–E11 were recorded after recent restarts. The degraded session preceded a shutdown after an estimated three days of uptime. Exact uptime at recording time is unavailable for E1–E8.
- **Camera rate:** 24–30 against about 15 frames per second.

They are not the only possible differences. Several conditions during the degraded recordings are unknown:
- GPU and video-encoding workload;
- the browser's resource consumption;
- memory and storage activity;
- the other environmental conditions at recording time.

None of these is established as a cause, and neither is accumulated memory or graphics state. A system snapshot exists only for a healthy session.

## Perception benchmark diagnostics

Roadmap item 6. Method and cases: issue #15. This section describes the measurement boundaries and who owns each measurement. Results go under field observations once measured; none exist yet.

**What it separates.** Requested camera constraints, negotiated track settings, intrinsic video dimensions and delivered frame dimensions; source delivery (cadence and misses); synchronous frame handling, step by step; and recorder accounting. The observed cadence of about 15.6 frames per second (recorder field observations) is a source-delivery characteristic under those conditions, not a known maximum, and not attributed to the camera.

**Ownership.** Each measurement stays with its owner; the benchmark session only aggregates.

| Measurement | Owner |
|---|---|
| Requested constraints, negotiated settings (`MediaStreamTrack.getSettings()`, without device identifiers), intrinsic video size | `CameraFrameSource`, through `FrameSource.conditions()` |
| Replay clip, frame count and pacing | `ClipReplaySource`, through `FrameSource.conditions()` |
| Source timestamps, arrival times and missed frames | the frame source (`FrameInfo`): `timestampMs` is the source's timeline (for replay, the recorded one); `timing.arrivalMs` is when the frame reached the app |
| Inference time (`inferenceMs`) and provider options (delegate, face blendshapes) | the provider (`PerceptionFrame`, provenance) |
| Provider processing, measurement, each subscribed responsibility, total synchronous handling | `PerceptionPipeline` (`FrameHandling`) |
| Accepted, skipped and pending frames | `ClipRecorder` (`RecorderProgress`) |
| Committed and abandoned frames, finish status | `ClipRecorder` (`RecorderResult`), recorded by `PerceptionApp` when the clip finishes |
| Viewer display options (privacy mode, face mesh) | `PerceptionApp` state (`viewer`), set through `setViewerOptions` and read by the viewer |
| Measurement window, counters and timing distributions for one session; its deadline (`SessionDeadline`) | benchmark session (`diagnostics/perception-benchmark.logic.ts`) |
| Report | `diagnostics/perception-benchmark.results.ts` |
| Starting, cancelling, ending a session; run configuration and changes to it; associating a clip's finish with the session | `PerceptionApp` |
| Controls and "Copy report" | `ui/perception-benchmark-panel.build.tsx`; the camera-delivery page for case A0 |

**Named responsibilities.** Pipeline listeners subscribe under a name that says what they do (`motion-output`, `preview`, `recorder-submission`, `source-start`), and each is timed around its own call, so the pipeline's bookkeeping is not attributed to a listener. There is no general profiling framework. A name is unique while subscribed.

**Measurement window.**
- A session starts at the first frame after it is started. That frame must come from the plan's kind of source (live: the camera; replay: a replay); otherwise the session ends as a source mismatch and measures nothing.
- Live plan: 60 s from the first frame, the first 5 s excluded as warm-up. A deadline timer (`SessionDeadline`) ends the session at 60 s even if no further frame arrives, and its owner (`PerceptionApp`, or the A0 page) releases it when the session settles. Frames are still classified by their own arrival times. Before its first frame a session only waits, collecting nothing, until it is cancelled; the panels say that the 60 s starts at the first frame, not when the session is armed.
- Replay plan: the first 30 frames excluded, the rest of the clip measured; bounded by the clip. A replay warm-up is a frame count, never a wall-clock interval, so every replay case measures the same frames.
- Counts and timing samples come from the same frames: those whose arrival falls in the window. Rates divide those counts by the window's duration.
- **Two interval distributions:** source intervals (between `timestampMs`: the camera's timeline, or a replay's recorded timeline whatever its pacing) and arrival intervals (between `timing.arrivalMs`: actual camera callbacks or replay deliveries). Cadence uses source intervals with no missed frame between. Perception keeps the recorded timestamps; only the report adds arrival.
- **Outcome**, decided from what the session saw, not from how the source stopped (a stopped replay and an exhausted one both end normally):
  - *completed*: live, the duration elapsed; replay, the session saw every frame of the clip from its first (frames seen, warm-up included, equal the replay's reported frame count, read with the run configuration at the first frame). Either way with at least one frame after warm-up;
  - *ended early*: the source stopped normally before that: the camera before 60 s, or a replay before its last frame. A replay whose length the session doesn't know is never reported as completed;
  - *insufficient measurement*: the session ended by its duration or its source with no frame after warm-up, so nothing was measured;
  - *source failed* (a read or processing error ended the run), *cancelled*, or *source mismatch*.

  The report states frames seen and expected beside the outcome.
- **Run configuration** is read at the first frame: source and its conditions, delegate, face blendshapes, recording, VMC output, viewer privacy mode and face mesh, subscribed responsibilities, provider provenance. A change to any of these settings after the first frame is recorded with the phase it happened in; the report lists them as comparison limitations rather than preventing them. The owner's case label and note are kept apart, as an annotation.
- A live session stops its source when its duration ends, so case B's recording finishes outside the window.

**Recorder accounting, by scope.**

| Measured | Scope | Meaning |
|---|---|---|
| submitted | window | frames offered to the recorder (its `recorder-submission` listener ran) |
| accepted, skipped | window | differences of the recorder's counters between the last warm-up frame and the window's last frame: admission to the persistence queue, not final retention. `reconciled` says whether accepted + skipped equals submitted |
| recorder pending after window | recorder-wide | pending writes after the window's last frame; may include frames accepted before the window |
| committed, skipped, abandoned, status, finish time | whole clip | how each clip recorded during the window was finished; not attributed to the window |

Whole-window coverage requires the same clip before and after the window, every window frame handled with that clip's recorder, and every window frame submitted; anything else is "partial". The recorder decides to accept or skip when a frame is submitted, so a frame accepted in the window and committed later is pending, never skipped.

**Report status.** A report is "preliminary" while the session runs or while a clip recorded during its window is still finishing, and "final" afterwards. The report lists one finish per clip with window frames:
- "finished" (with its status) or "failed": the clip's result, kept whenever it arrives, before the session completes (a recording stopped mid-window, or ended by a write failure) or after it (case B: the live session stops the camera, and the clip then finishes);
- "pending": the clip was still recording or finishing when the session ended; its result follows;
- "unavailable": no result was received and the clip was no longer recording or finishing when the session ended, so none can be attributed. A missing result is never presented as finished.

A result is associated with a session only for a clip that one of its frames was recorded into, so another recording never stands in for it. The panel labels a preliminary copy as such (copy again once final) and says when a result could not be attributed.

**Delivered and processed.** The pipeline handles each delivered frame synchronously, and a provider error ends the run, so in a perception session every delivered frame is processed. The report counts both anyway, because the camera-delivery page (case A0) delivers frames without processing them.

**Execution state.** The report records whether the page was hidden during the window, because hidden pages are throttled.

**Viewer workload.** The viewer's privacy mode changes what it draws each animation frame (no image, image plus cover, or image), so it is part of the run configuration. The preview copy itself runs in the pipeline as the `preview` responsibility in every mode.

**Not in this slice:** optimization, clip format changes, changes to replay pacing, an inference-only replay path, alternative providers, a general benchmark framework and MCP. Sessions are bounded: nothing keeps a performance history across sessions. The session report is the shape a later read-only MCP diagnostic (roadmap item 7) could return.

## Public pages (GitHub Pages)

A landing page, the artist construction course and the spatial research gallery are published as static pages from reviewed `main`. Nothing else in the repository is published, and the runtime app is not part of the site.

- **Allowlist.** `scripts/pages/pages-site.knowledge.mjs` is the only place that decides what is published: the landing page (`index.html` at the site root), the three generated course pages, `gallery.html` and the committed research figures (`figures/*.svg`). Sources, tests, generators, READMEs and app code are not published. Adding a page to the site means adding it there.
- **Layout.** The research folder keeps its own layout on the site (`artist-tutorial/index.html`, `gallery.html`, `figures/`), so the pages' relative links, such as the course's `../gallery.html`, work the same on Pages, under any base path, and offline. Address: `https://hcatoolkit.github.io/calculogic-motionlab/`. The site root is the landing page.
- **Gate.** `scripts/pages/pages-site.build.mjs` copies exactly the allowlist into a site folder, then checks the copied files, not the sources. It fails, leaving no site (see "Failed builds leave no site" below), if any of these are true:
  - a listed file is missing;
  - a published file contains the copyright placeholder or a draft notice, or `LICENSE` has no `Copyright (c) <year> <holder>` line with a non-empty, non-placeholder holder;
  - a course page does not embed the terms generated from the current `LICENSE` and `LICENSING.md` exactly once, as the last content of its body;
  - a relative link does not resolve to a published file;
  - a bounded static check finds a resource loaded from another origin: `src` attributes, `href` on `<link>`, `<use>` and `<image>`, CSS `@import` and `url()`. It does not analyse scripts (`fetch()`, elements created at runtime) or every attribute form (`srcset`); browser verification of the assembled site covers those.

  The checks are pure functions in `pages-site.logic.mjs`, tested with `scripts/pages/pages-site.test.mjs`.
- **Output directory.** File names never establish ownership, so the builder uses only destinations it owns by rule. `<repo>/_site` (ignored by Git) is reserved for publication output: the builder clears and replaces it. Any other destination must be outside the repository and either new or an empty folder, so an earlier external build is refused rather than inferred to be the builder's. The repository, any folder containing it and any other path inside it are refused from their paths alone, before their contents are read. Symlinks are resolved first. A refused destination is never read, written or deleted.
- **Failed builds leave no site.** A missing source or a failed check removes the site: `_site` is removed (including an earlier build there), a folder the builder created is removed, and an empty folder it was given is emptied again.
- **Workflow.** `.github/workflows/pages.yml` has two jobs:
  1. **Verify** (`contents: read`). It runs the course, research and publication tests. It then re-runs the five generators and fails if the committed pages or figures differ from what they produce. Finally it assembles and gates the site.
  2. **Deploy** (`pages: write`, `id-token: write`, `github-pages` environment). It runs only for pushes to `main` and manual runs on `main`.

  Pull requests that touch the research folder, the scripts or the workflow run verify only. The workflow grants no permissions by default, pins its actions to commit SHAs, and needs no `npm install`: these scripts use Node built-ins only.
- **Landing page.** The site root is an exploration directory: each entry says what visitors can play with, what they can learn and its development status, and the motion capture application is marked as a separate application that needs local setup. `docs/diagrams/anatomical-construction-research/landing.knowledge.mjs` owns the identity, entries, about text and rights copy; `landing.build.mjs` renders the static page from `landing.template.html`, reusing course renderers for inline previews (ids scoped per preview) and committed research figures as images; `landing.test.mjs` checks freshness, publication, links, content and that every text color meets WCAG AA contrast against white. The illustration palette is kept; text uses darker teal and gold variants. The page has no scripts and uses relative links only, so it keeps working if the site later moves to a custom subdomain such as `motionlab.hcatoolkit.com` (no CNAME or DNS change has been made).
- **Owner step.** Pages is enabled in Settings → Pages → Source: GitHub Actions. Until then a deploy job fails; verify is unaffected.
- **Licensing scope.** The gate enforces the course's terms only. The landing page's laboratory previews are drawings generated by the course and keep its free-use permissions; the rest of the landing page, the gallery and the figures have no license of their own (see the course's `LICENSING.md` for its scope); publishing them makes them viewable, not reusable.

## Motion-quality diagnostics

Issue #29. These diagnostics measure hand motion quality before any smoothing is built, so that each later stage (a filter, a new solver, a constraint) is judged on measurements, not assumed to help. They read the motion representations and never change them. No filtering is part of production motion output.

**Representations, each kept and inspectable on its own.** A derived representation never overwrites its source:

| Representation | Owner | Status |
|---|---|---|
| Observed landmarks, as the provider reported them | `perception/` | built |
| Anatomical reconstruction (`HandAnatomy`) | `motion/hand/anatomy/` | built |
| Solved pose, unfiltered (`SolvedHandPose`): the baseline for any filter | `motion/hand/solvers/` | built |
| Filtered pose (`FilteredHandPose`): a separate result beside the unfiltered pose, never in its place | `motion/hand/filters/` | offline comparison (#49), and live output while filtering is turned on; viewers and diagnostics stay unfiltered (see "Live hand filtering, off by default") |
| Motion-quality evaluation: derived statistics about the above | `diagnostics/` | this section |
| Retargeted output (`RetargetedPose`) | `motion/retargeting/` | built |

**Problems kept apart.** Perceived motion quality is several problems (see "Field observations: first Warudo test"). The report keeps their evidence separate, so that smoothing is not used to hide a solver or tracking problem. Each row is evidence pointing at a problem, not a verdict:

| Problem it may indicate | Evidence in the report | What the evidence is |
|---|---|---|
| Stationary jitter | variation in estimated low-motion windows | variation while the derived reference barely moves |
| Vibration during movement | residual from the reference path; acceleration | departure from a derived local path, not necessarily noise |
| Stepped motion | observation and frame intervals; intervals spanning skipped source frames | timing, measured directly |
| Solver representation limits | hinge residual per finger | departure from the hinge representation, not verified solver error |
| Anatomical inconsistency | share of frames extended beyond 10°; degenerate reconstructions by reason | excursion beyond a configured threshold, not necessarily impossible anatomy |
| Tracking discontinuity | held runs, releases, reacquisitions with the gap and the joint-angle jump across it | the hold policy's observed decisions |

**Channels.** A channel is one scalar joint angle of one hand over time, in degrees: for each finger, MCP flexion and abduction, PIP flexion and DIP flexion; for the thumb, the CMC, MCP and IP bend. Thumb bend is an unsigned magnitude from the assumed rest direction, because the thumb's swings have no flexion axis: it doesn't show a swing's direction, a change of direction at the same magnitude is invisible, and near zero any noise is folded upward, which biases its variation there. Each sample is one processed frame on the session timeline:
- *fresh:* the solver produced a pose this frame;
- *held:* the hold policy repeated an earlier pose. A held pose is never a fresh observation;
- *absent:* nothing was solved and nothing held (missing, degenerate or released).

**Boundaries.** A *segment* is a run of fresh samples over which temporal measurements are taken:

| Situation | Meaning | Effect |
|---|---|---|
| Held or absent hand | observed tracking discontinuity | ends the segment; a hand-level reacquisition when tracking resumes |
| Invalid channel value (a solved hand whose angle is missing or not finite) | channel-level discontinuity | ends that channel's segment only; counted per channel; not tracking loss |
| Invalid timestamp (not finite, or not after the last valid one) | broken precondition | the sample is left out and ends the segment, so it never enters an interval, a derivative or a fit; counted. The same rule (`validTimestamps`) applies to frame intervals, hold durations and gap durations: a duration without valid timing at both ends is counted as missing, never made up, and counts of tracking states don't depend on timing |
| Missed observation opportunities: source frames reported skipped, and, offline, frames the recorder left out | fewer observations, not a tracking loss | doesn't end the segment; the interval is measured as it is and counted as spanning missed frames |
| Long or irregular interval | reduced temporal evidence | doesn't end the segment; speeds and accelerations use the actual interval |
| Source boundary | a separate measurement | the session ends; it never spans two sources |

**Channel measurements** (`diagnostics/motion-quality.logic.ts`, independent of the hand, the solver and the provider):
- *Observation intervals:* time between consecutive fresh samples in a segment.
- *Per observation:* |Δθ| in degrees, and the second difference |θ₊ − 2θ + θ₋| (the measurement in "first recording session", kept for continuity; it is not normalized by time).
- *Per second:* angular speed |Δθ/Δt| in degrees per second, and acceleration |Δv/Δt| in degrees per second squared, from the actual intervals.
- *Residual from the reference path:* |θ − r|. The reference r at a sample is a straight-line least-squares fit through the *other* fresh samples of its segment within ±150 ms. It needs at least one sample on each side, so it is never extrapolated.
- *Estimated low-motion windows:* where the reference path's slope stays below 30°/s for at least 500 ms, the standard deviation and range of the angle in that window. These are estimated from the derived reference, not verified stationary poses.

**The reference path is derived evidence, not ground truth.** It is computed from the same observations it is compared with, under the assumption that motion is close to linear over ±150 ms. A residual says how far a sample departs from its neighbours, not how far it is from the real joint angle. Fast deliberate movement can leave a residual too. A stronger reference would be recordings with manually corrected angles; there are none yet.

**Aggregation.** Each hand reports every channel, and all its channels pooled. Pooled counts and the pooled low-motion `channelTimeMs` are sums over channels: 19 channels each in low motion for 9 s give 171 s of channel-time, not 171 s of a still hand. Distributions (count, min, median, 95th percentile, max, mean) come from `diagnostics/distribution.logic.ts`, shared with the perception benchmark report; values are rounded for reporting only, and calculations use unrounded values.

**Comparison of two versions of one channel** (same module): a candidate (for example a filtered channel) against its baseline (the unfiltered channel). It reports the mean absolute difference at zero lag and at the estimated lag, each with its paired samples and coverage, and the ratio of their 95th-percentile angular speeds (how much fast movement survives). Guardrails:
- the lag search is trailing only (0 to 300 ms in 5 ms steps): a candidate is assumed to trail its baseline, never to lead it;
- pairing is segment-aware: a candidate sample is compared only within the baseline segment that spans its own time, so a sample just after a reacquisition is never paired with the baseline before the gap; a candidate sample outside every baseline segment stays unpaired;
- each lag pairs whichever candidate samples still fall inside their own baseline segment once shifted, so different lags can compare different sample populations; the selected lag reports its own paired count and coverage, and needs at least half of the candidate's samples;
- a lag is *unidentifiable*, never zero, when the baseline barely moves (95th-percentile speed under 30°/s), when no lag pairs enough samples, or when the best match is at the search limit;
- settings that would never finish or mean nothing are rejected: a step that isn't positive, a coverage outside (0, 1], or more than 1,000 lags (for example a tiny positive step).
The session report doesn't use the comparison; the offline filter comparison does (see "Offline rotation filtering" below).

**Hand report** (`diagnostics/hand-motion-quality.logic.ts`, `.results.ts`). For each hand:
- *tracking:* frames by evaluation (solved, degenerate, missing) and by output (solved, held, released); held runs and their durations; releases; reacquisitions found from the hand's tracking transitions. Each reacquisition runs from the last solved frame before the gap to the first after it, and each channel's jump is taken at exactly those two frames; a channel without a finite value at either frame is left out of that jump. The report gives, for the measured jumps, over how many of the 19 channels each was taken and how many were partial, so a maximum over one channel isn't read as one over all, and counts reacquisitions with no measurable jump;
- *fit and anatomy:* hinge residual per finger, the share of fresh frames with each finger joint extended beyond 10°, degenerate reconstructions by reason;
- *channels:* the measurements above, per channel and pooled.

The session also reports all frame intervals, the analysed frames' source misses (`sourceMissed`) and recorder omissions (`recorderSkipped`, always 0 in the app), and the timestamp basis of the frames (camera capture, callback arrival or recorded). The report carries fixed interpretation notes that say what each measurement establishes and what it doesn't.

**Time and determinism.** Every measurement uses the session timeline (`timestampMs`): camera capture time live, where the camera reports it, and the recorded timestamps on replay. The measurements are a pure function of the collected frames, so the same frames always give the same report. Frame replay feeds identical inputs, but inference can still differ between GPUs; CPU is the repeatable baseline. Analysing recorded raw observations directly, the clip format's second boundary, removes inference from the comparison: see "Offline analysis of recorded observations" below.

**Session** (`PerceptionApp`, the Motion quality panel). The owner starts a session; it collects from the next processed frame until it is stopped, its source ends or fails, or it reaches its collection limit, and the report says which. It never spans two sources. A session started while no frames arrive stays armed, also across a source that ends without delivering a frame, and ends with the first source it measures.
- *Provenance* (the source's kind and conditions; the inference that produced the observations: the provider's identity and model, and its provenance as the provider describes it, with runtime, model asset and inference configuration such as delegate and face blendshapes) is captured at the session's first collected frame and kept with the session, so a later change of delegate or source doesn't change a finished report. Provider options can only change while no source runs, so the captured provenance holds for every collected frame.
- *Ownership of its cost:* collection runs as its own pipeline responsibility, `motion-quality`, subscribed only while the session collects. It reads the hand motion stage's result after `motion-output` ran for the same frame. A perception benchmark therefore times it apart from motion output.
- *Resources:* a session keeps at most 5,400 frames by default (about 6 minutes at 15 processed frames per second, 13.6 at 6.6), then ends with `frame-limit`. The collector, which owns the bound, accepts only a whole number of frames from 1 to 18,000 (the largest scale measured); the start command reports anything else as an error and starts nothing. It keeps derived angles only: no landmarks, per-frame data in the report or images. The frames stay in memory until the next session starts.
- *Report cost:* building the report is synchronous, so the panel offers it only once the session has ended. Ending the session doesn't stop the source: if the camera or a replay is still running, perception and VMC output keep going, and building the report briefly blocks them (about 0.4 s at the default limit, as measured below). When uninterrupted runtime behaviour matters, for example during a stream or a benchmark, stop the source before copying the report.

Measured in a Linux container (Node 22, synthetic hands, both hands solved every frame, the worst case). These figures are not the owner's browser:
- collecting costs a mean of 0.013 ms per frame (99th percentile 0.05 ms), next to about 0.09 ms for the hand stage itself;
- about 9 MB is retained at the limit;
- building the report takes about 0.4 s at the limit and 0.05 s for 900 frames;
- the report is about 40 KB.

Motion output values are tested identical with and without a session. Runtime cost in the browser is measured by a benchmark session (the `motion-quality` responsibility), not assumed.

**Not in the session slice (#29):** the One Euro filter and its parameters, interpolation, landmark filtering, rotation-aware filtering, raw-observation replay (now analysed offline, below), body and face channels, report persistence, clip format changes and a worker for report generation. The settings above (±150 ms, 30°/s, 500 ms, 10°, the comparison's 300 ms, 5 ms and 50%, the 5,400-frame limit) are starting values for the investigation, recorded in every report, not tuned conclusions.

**Report version 2.** Three concerns are kept apart, each meaningful on its own:
- `provenance.source`: where the analysed frames came from: `camera` or `replay` with its conditions (in the app), or `recorded-observations` with the clip's description (offline);
- `provenance.inference`: what produced the observations: `provider` (`id` and `model`) and `provenance`, the provider's own description unchanged (runtime name and version; model asset URL, SHA-256, byte length, verification and expected hash; inference configuration such as delegate, running mode and face blendshapes), recorded once and not copied into other fields. `provenance` is null when the provider described none (unknown, not invalid). Offline, this is the recording's original inference, read from the clip, not the machine the analysis runs on. A recorded clip's capture dimensions are in its source description (`provenance.source.clip.capture`);
- `analysis`: how the observations were analysed: `mode` (`in-app` or `offline`), the code `revision` when it is known (`{ commit, modified }`, where `modified` says the working tree differed from the commit; null when unknown, and never replaced by a package version), and the hand stage's hold duration. The measurement settings stay in `settings`.

In-app reports record no revision yet. Version 1 reports had `provenance.provider`, `delegate` and `faceBlendshapes` at the top of `provenance` and no `analysis`; they are not converted.

### Offline analysis of recorded observations

Issue #33. A local Node runner produces the same report from a clip's recorded provider observations (`raw-observations.jsonl`), without inference, images or the browser. It is the first consumer of the clip format's second replay boundary (raw observations → normalization and solvers). It exists so that later filter and solver experiments run on a fixed input population, and so that one recording can be analysed many times, cheaply and identically.

| Experiment | Fixed input | What varies | Path |
|---|---|---|---|
| Temporal filtering (later) | recorded observations | filter and parameters | offline runner |
| Solver evaluation | recorded observations | reconstruction or solver | offline runner |
| CPU against GPU | recorded images | inference delegate | image replay in the app; independent, not a prerequisite for filtering |
| Capture and processing | live camera | hardware, configuration | live sessions, perception benchmark |
| Interpolation (later) | solved poses | interpolation | later |

The report's `provenance` and `analysis` keep these apart; nothing relies on naming conventions.

**One path, no second interpretation.** Ownership stays where it is:

| Part | Owner | Role |
|---|---|---|
| Reading the observations against the manifest | `recording/recorded-observations.logic.ts` | the clip format's contract: which records are committed and correspond to which frame; envelope and provider compatibility |
| Checking the provider's payload | `perception/providers/mediapipe/holistic/holistic-recorded-output.logic.ts` | Holistic-specific structure, with the Holistic interpretation |
| Turning a payload into a `PerceptionFrame` | `perception/providers/mediapipe/holistic/holistic-perception-frame.logic.ts` | the same function live inference uses; it loads no runtime, touches no browser API and runs no inference |
| Hand stage, collector, report | `application/handMotionStage.ts`, `diagnostics/` | unchanged; the same objects and calls as an in-app session |
| Checking a recorded provider description | `perception/observations/provider-reference.logic.ts` | provider-independent: the `ProviderRef` contract, read from disk |
| Coordinating one clip | `application/offline-motion-quality.logic.ts` | pure, in two steps: preparing the clip from its manifest alone (manifest, provider and size checks), then reader, payload check, frame assembly, a fresh hand stage and collector, report |
| Files, command line, fingerprints, revision | `scripts/offline-motion-quality.host.ts` | the Node boundary; typechecked by `tsconfig.scripts.json` within `npm run typecheck`, with Node types. It also includes the DOM type library, only because shared contracts it imports name browser types (for example `HTMLVideoElement` in `capture/capturedFrame.ts`); nothing it runs uses them |

**Which records are analysed.** The manifest defines the clip's committed frames, as the clip format says. The first line of `raw-observations.jsonl` belongs to the first committed frame, and so on, in capture order:
- every committed frame needs a valid record whose `frameIndex` and `timestampMs` equal its manifest entry's, whose `provider` equals the manifest's provider (identity, runtime, model asset and configuration) and whose `sourceFormat` equals the manifest's. A clip without recorded observations, with fewer lines than committed frames, or with any mismatch is refused, and the refusal names the line and the field, never the recorded values;
- lines after the committed ones (for example from frames abandoned in a partial clip) are not part of the clip. They are not read, and the report counts them (`excludedObservationLines`), so a recoverable partial clip is analysed over its committed frames;
- the Holistic payload is checked before it is interpreted. An empty detection list (no hand, no face) is a valid, structurally missing observation and analysed as one; a payload that is not the recorded structure (a field that isn't a list, a landmark without finite coordinates) is malformed data, and the clip is refused;
- only `mediapipe.holistic-landmarker-result/v1` is understood; another format is refused;
- the provider description is checked before it is trusted, against the `ProviderRef` contract: an `id` and a `model`; when provenance is present, a runtime name and version, a model asset with URL, SHA-256 hash, byte length and a known verification (a `verified` asset's hash equals its expected hash), and a configuration of text, finite numbers and booleans only. Absent provenance stays unknown; malformed provenance is refused. The manifest and the records agreeing is not enough: a description they share is checked the same way;
- Holistic's interpretation applies only when the provider is `mediapipe.holistic` and the format is Holistic's. Observations in Holistic's format that name another provider are refused, not interpreted as Holistic.

**Errors are privacy-safe.** A refusal names files, lines and fields, never a value read from the clip. The manifest validator's format and version messages quote the supplied value for replay in the app; the offline path replaces those two with fixed messages and passes the validator's others, which name fields only.

**Timeline and missed opportunities.** The analysed timeline is the recorded one: each frame's `timestampMs`, with basis `recorded`, as in image replay. The frames' original basis (for example `source-capture`) is kept in the clip's provenance. Two kinds of missing observation are kept separate:
- `sourceMissedBefore`: frames the camera presented that perception never saw;
- `recorderSkippedBefore`: frames perception saw but the recorder left out. Live, the hand stage processed those; offline they don't exist.

The report's `frames.sourceMissed` keeps its meaning (source misses only) and `frames.recorderSkipped` counts recorder omissions in the analysed population. Channel measurements count an interval as spanning missed frames when either kind lies inside it, because offline both are missing observations. Clip-wide accounting, including trailing counts after the last committed frame and abandoned frames, is reported separately under the clip's provenance; it is not the analysed population.

**Equivalence with an in-app session** holds for the same observations *from the same initial hand state*. Offline analysis starts every clip with no hold. A live session, or the recording it is compared with, can start while the hand stage already holds a hand seen just before (the stage runs whenever the source does), and then its first frames are held where offline they are missing. Compare sessions that start without hold state, for example with no hand in view.

**Known divergence from the live run:** when a clip has recorder skips, the hold policy offline sees longer gaps than it did live, so held and released decisions can differ. The skip counts make this visible. Image replay is unchanged: it still reports no missed frames.

**Clip boundaries and resources.** Each clip gets a fresh hand stage and collector: no hold or measurement state carries from one clip to the next. The collector's largest limit (18,000 frames) is the analysis limit; a clip with more committed frames is refused rather than analysed in part. The report gives the committed and analysed frame counts.

**Input-size policy.** Sizes are checked before data is loaded, in order: the manifest file (at most 64 MiB), then the manifest's committed frame count against the analysis limit, then the observation file's size against the clip's own limit, and only then is the observation file read. The clip's limit is 256 KiB per line for the committed frames and the most frames that could have been outstanding (`capture.maxPendingFrames`), about four times a real Holistic line with a face mesh (about 61 KB), capped at 500 MiB because the file is read as one string and JavaScript strings are limited to about 512 MiB. With a face mesh that cap is reached at about 8,600 frames, so the practical limit for such clips is below the frame limit. A larger clip is refused, never truncated. The ceiling bounds the input's size, not the memory the analysis uses: parsing and keeping the observations takes further heap, so a file under the ceiling is not guaranteed to be processed on every machine. The seven baseline clips (at most about 44 MB of observations) are well inside what has been run. Streaming the observation file is not part of this slice.

**Fingerprints.** The report records SHA-256 fingerprints of the manifest's text and of the committed observation lines (the first N lines, each ending in a line feed), both as UTF-8, so two reports can be shown to come from identical inputs without sharing the recording.

**Runner** (`npm run diagnose:motion-quality -- <clip-or-folder-of-clips> --out <folder>`):
- reads clips only; it never writes into a clip folder, and refuses an output folder inside one. Containment compares real paths (symbolic links resolved, the nearest existing ancestor for a folder not yet created) by path segment, so `<clip>/..reports` is inside the clip and `<clip>-reports` is not; on Windows the comparison is case-insensitive and another drive is outside;
- writes one `<clip>.motion-quality.json` per clip into the output folder, and never replaces an existing file: a name collision is reported as that clip's failure;
- reports each clip's failure without stopping the others, and exits non-zero if any failed;
- `--created-at <ISO time>` fixes `createdAt`, so that the same inputs, code and settings give byte-identical reports;
- records the revision from Git when it is available (`git rev-parse HEAD`; `modified` when tracked or new files under `src/`, `scripts/` or the package and TypeScript configuration differ from it).

Recordings, raw observations and reports from real clips are personal data (see section 11 of `AGENTS.md`): the runner runs locally and nothing it reads or writes belongs in the repository. Its tests use synthetic clips only.

**Not in this slice:** filtering, interpolation, observation replay in the app, recorder or clip format changes, other providers' payloads, body and face channels, and any batch framework beyond one folder of clips.

### Offline rotation filtering (One Euro)

Issue #49; the adopted direction is the review recorded on that issue. This slice is **offline only**: it compares a filtered hand pose with the unfiltered one on recorded observations. Nothing live, no VMC output, no production default and no interpolation is part of it. Live use, off by default, came later: see "Live hand filtering, off by default".

**Representations, each kept apart:**

| Representation | Owner | Holds |
|---|---|---|
| Unfiltered solved pose (`SolvedHandPose`) | `motion/hand/solvers/` | rotations, their angles, and the solver's fit evidence (`hingeResidual`) |
| Filtered pose (`FilteredHandPose`) | `motion/hand/filters/` | filtered rotations; bend, flexion, abduction and curl derived from those rotations; the rotation each joint constraint discarded. It has no `hingeResidual`: fit to the observation is evidence about the unfiltered solution, and filtering doesn't measure it again |
| Filter state | `motion/hand/filters/` (`HandPoseFilter`) | per hand and joint: previous raw rotation, previous constrained output, smoothed rotational speed, last timestamp |
| Comparison | `diagnostics/` | measurements of the filtered pose against the unfiltered one; a separate report, not the motion-quality report |

**Algorithm: MotionLab's rotation adaptation of the One Euro filter.** The One Euro filter (Casiez, Roussel and Vogel, "1€ Filter: A Simple Speed-based Low-pass Filter for Noisy Input in Interactive Systems", CHI 2012) is a first-order low-pass filter for scalars whose cutoff rises with the estimated speed. MotionLab applies it to each joint's parent-relative rotation. Per joint, at each fresh solution with elapsed time Δt (seconds):
1. *Speed:* the shortest-arc angle between the previous **raw** rotation and this raw rotation (independent of quaternion sign: 2·acos(|q₁·q₂|)), over Δt, in °/s. The upstream scalar filter differentiates against its previous filtered value; MotionLab uses consecutive raw rotations, as adopted.
2. *Derivative smoothing:* ŝ = ŝ₋ + α_d (s − ŝ₋), with α_d from `derivativeCutoffHz`. It starts at 0 after every reset, as upstream. Speed is a magnitude, so this smooths rotational speed, not a signed derivative.
3. *Cutoff:* f_c = `minCutoffHz` + `beta` · ŝ, with `beta` in Hz per °/s.
4. *Smoothing coefficient:* α = r / (1 + r), r = 2π f_c Δt, as upstream. α is below 1 for every finite cutoff: a cutoff above the 7.5 Hz Nyquist frequency of 15 samples per second smooths less, not "not at all".
5. *Interpolation:* spherical linear interpolation from the previous constrained output toward the new raw rotation by α, along the shorter path (the target's sign is flipped when the quaternions' dot product is negative). Nearly equal rotations use normalized linear interpolation. Every result is normalized. At exactly 180° apart (dot product 0) both paths are equally short: both quaternions are then put in canonical sign (first non-zero of w, x, y, z positive), so the path, and the result, is the same rotation whichever sign either input is written with.
6. *Joint constraint:* the result is projected onto the joint's model (below). The **constrained** rotation is both the output and the state the next step starts from; no unconstrained history is kept. A passthrough (below) keeps the solver's own rotation, which the solver already built by the joint's model.

**Joint models** come from the solver's contract, not from new anatomy:
- *Hinges* (finger PIP and DIP): a rotation about −radial. The projection keeps the angle about that axis, θ = 2·atan2(v·a, w) with w made non-negative, wrapped to (−180°, 180°]. The rotation discarded is the angle between the input and its projection.
- *Swings* (finger MCPs, from the distal axis; the three thumb joints, from `assumptions.thumbRestDirection` in each parent frame): zero twist about the rest direction r. The projection is the shortest arc from r to the rotated r, the solver's own construction, which discards the twist. When the rotated r is opposite r (a 180° swing), the arc's axis is the solver's deterministic choice.
- *Derived angles* use the solver's own formulas on the constrained rotation: for finger MCPs, flexion atan2(d_z, d_x) and abduction asin(d_y) of d, the rotated distal axis; for hinges, flexion θ and bend |θ|; for swings, bend is the rotation angle. Curl is the sum of a finger's flexions. Applied to an unfiltered pose, these formulas reproduce the solver's stored values (tested).

**Lifecycle:**
- State is per hand and per joint, created fresh for each clip.
- A hand's filter state resets whenever the hand isn't freshly solved (missing or degenerate). The first fresh pose after a reset passes through unchanged: the solver's rotations, only normalized, not projected again (a projection next to a 180° swing could choose a different rotation), with nothing discarded.
- Timestamps follow the diagnostics' rule (`validTimestamps`): valid when finite and later than the last valid one. Each hand keeps its last valid timestamp apart from its filter state and its retained output, so the filter must see every frame of each hand, solved or not. A fresh pose at an invalid timestamp passes through, marked `timestampValid: false`, and resets the state; its timestamp never becomes the history later steps measure from. For example 100, 90, 95, 110 ms gives: start, invalid, invalid, start again.
- A joint whose step isn't finite (a speed, cutoff or coefficient that overflows, for example over a subnormal interval) starts over with a passthrough, alone.
- Passthrough is marked where it happens. The pose's `passedThrough` means the whole pose passed through (no state to filter from: a reset or an invalid timestamp). Each joint's `passedThrough` is true for a whole-pose passthrough and for a joint that restarted alone; the other joints of that pose may be filtered.
- Source misses, recorder omissions and long intervals are **not** resets: they lengthen Δt, as they lengthen intervals in the measurements.
- Held output: when the hold policy holds a hand, the filtered output repeats the last filtered pose, without feeding it to the filter. Released output is released, and forgets that pose. Resetting the filter state and retaining the last filtered output for a hold are separate.
- Deterministic: the same poses, timestamps and parameters give the same output.

**Parameters** (`OneEuroRotationParameters`): `minCutoffHz` (0 < x ≤ 100), `beta` (0 ≤ x ≤ 10, Hz per °/s), `derivativeCutoffHz` (0 < x ≤ 100). Each set has a deterministic identity, for example `one-euro-mc1-b0.02-dc1`. The exploratory grid adopted in #49 is `minCutoffHz` ∈ {0.5, 1, 2, 4} × `beta` ∈ {0, 0.005, 0.02, 0.05, 0.1}, `derivativeCutoffHz` 1: twenty sets. These are starting points for comparison, **not defaults and not tuned values**. No acceptance thresholds are adopted; the clips used to explore the grid are not independent validation evidence.

**Comparison** (`diagnostics/filter-comparison.logic.ts`, `.results.ts`), per hand, per channel and pooled:
- *Tracking:* the filtered sequence must make the same tracking decisions as the unfiltered one at every frame (evaluation, degeneracy and output), not just the same counts. The report gives the flag and both versions' counts, the whole-pose passthroughs, the joints that restarted alone (`jointRestarts`), and the largest rotation between a passed-through joint and its unfiltered rotation, over exactly the joints that passed through (both causes); filtered joints of the same pose don't enter it.
- *Variation in fixed windows:* low-motion windows are estimated on the **unfiltered** channel (the same rule as the motion-quality report), and both versions are measured at the same frames. The report gives per-window standard deviation and range for both, the per-window ratio filtered/unfiltered, and paired coverage. The candidate never chooses its own windows.
- *Lag and responsiveness:* `compareChannels` per channel (mean absolute difference at zero and estimated lag, segment-aware pairing, 95th-percentile speed ratio). Pooled values are not averages of lags: the report gives the distribution of measured lags across channels, the count of each unidentifiable reason, and the distribution of speed ratios. `at-search-limit` means the best match lies at the search limit (300 ms by default): the lag is not established beyond it.
- *Discontinuities:* unfiltered and filtered reacquisition jumps (the largest channel change between the gap's boundary frames, flexion by its shortest periodic difference), measured separately at the same frames (the last solved frame before a gap, the first after) and paired by those boundary frames, never by order; a reacquisition without a counterpart is counted as unpaired. The first filtered pose after a reset equals the unfiltered one, but the filtered pose before the gap may differ, so the two jumps can differ.
- *Rotations:* per joint, the shortest-arc angle between the filtered and unfiltered rotation of the same frame; the rotation step between consecutive fresh frames for both versions; and the rotation each constraint discarded. These see changes of swing direction that the thumb's unsigned bend channel cannot.
- *Periodic channels:* flexion is a signed angle in (−180°, 180°], so near ±180° a tiny rotation can change the scalar by almost 360°. Each kind of measurement has its own periodic meaning:
  - *same-frame differences* (the zero-lag and lagged differences): the shortest periodic difference, whatever either value's branch;
  - *speeds, interpolation and window variation:* values continuous within each segment. Each version continues from its own previous value, so its speeds are its own; the filtered version starts each segment on the branch of the same frame's unfiltered value. (Unfiltered values continue across gaps too, which changes nothing: no measurement pairs or differences values across a gap.)
  - *reacquisition jumps:* the shortest periodic difference between the gap's two boundary frames, per version, whatever branch each version is on.

  The report counts the values moved by whole turns. Window membership is still decided on the unfiltered **scalar**, exactly as in the motion-quality report. That report (version 2) keeps measuring the scalar as it is, so near ±180° its values can differ from the comparison's. Abduction (within ±90°) and bends (0° to 180°) aren't periodic. The quaternion measurements below don't depend on any of this.
- *Population:* only fresh frames of the analysed clip are measured; the report repeats the clip's fingerprints and provenance.
- *Retention:* replay hands each frame to its caller. The motion-quality analysis keeps only its collector's derived angles, as before. The comparison keeps the clip's solved sequence (hand stage snapshots, observations and anatomy included) while its sets run, plus one set's comparison frames at a time. Measured on the largest baseline clip (718 frames, a 41.5 MB observation file), with heap measured after garbage collection: about 9.2 MB for the snapshots, 2.8 MB for one set's frames, and 0.9 MB for the collector. Scaled linearly, the 18,000-frame limit would be about 230 MB of snapshots; that has not been measured. No streaming or worker machinery is added.

**Comparison report** (`calculogic-motionlab.filter-comparison`, version 1): its own format, separate from the motion-quality report, which stays at version 2 and keeps describing the unfiltered pose. It carries the recording's original inference, the clip's provenance and fingerprints, the analysis revision and hold, the filter's algorithm, parameters and identity, the measurement and comparison settings, and the evaluated population and coverage.

**Runner option.** `npm run diagnose:motion-quality -- <clips> --out <folder> --one-euro <minCutoffHz>:<beta>:<derivativeCutoffHz>` (repeatable), or `--one-euro-grid` for the twenty exploratory sets, writes one `<clip>.filter-comparison.<parameter set>.json` per clip and set instead of the motion-quality report. At most 50 sets per run. Each clip is read and solved once; every set filters the same solved sequence. Without these options the runner's output is unchanged. Inputs stay read only, outputs are created exclusively, and comparison files are personal data, as the reports are: only derived statistics go into the repository.

**Exploratory grid on the December clips (derived evidence, issue #49).** Measured, not decided: no set is adopted, nothing here is a threshold, and these clips explored the grid, so they are not validation evidence for any set.

*Conditions.* The seven clips of the motion-quality baseline above (same fingerprints), analysed offline at `1eeb857` with a clean tree: `npm run diagnose:motion-quality -- <clips> --out <folder> --created-at 2026-12-13T00:00:00Z --one-euro-grid`. That gave 140 comparisons, about 12 s in a Linux container, byte-identical when run twice. At the same revision, the clips' motion-quality reports are identical to those of `cdb9fd2` apart from the revision, so the unfiltered baseline is unchanged. Hold 400 ms; measurement and comparison settings are the defaults each report records. Left hand only: the right hand is solved in 148 frames across all seven clips, too few to say anything. Left-hand population: 2,643 solved frames (145–615 per clip), 873 unfiltered low-motion windows, and 103 reacquisitions.

*Invariants, every set and clip, both hands:* frame-level tracking correspondence in 140 of 140 comparisons, and no unpaired reacquisition. 4,200 whole-pose passthroughs and no joint restarts; the largest rotation between a passed-through joint and the unfiltered one is 0.00°. The largest rotation discarded by a joint projection is 0.00° (reports round to 0.01°). Paired window coverage is 1 everywhere.

*Periodic channels.* The clips do cross the flexion branch boundary: in the motion-quality reports, five flexion channels of one clip (four left, one right) have a step above 180°. Over the seven clips and both hands, 1,394 unfiltered flexion values per set were moved by whole turns (once a channel crosses, its later values continue on the other branch), and 1,389–1,395 filtered values. Rounded to the table's precision, the table below is the same with these semantics as with the scalar, and as with an earlier revision of this branch that aligned every filtered value to the same frame's unfiltered branch. The difference shows in single channels of the clip that crosses. With `minCutoffHz` 1 and `beta` 0.02, against the scalar: a left middle DIP flexion lag of 10 ms becomes 15 ms, and the largest left unfiltered reacquisition jump of 183.51° becomes 176.49°; a right index PIP flexion peak-speed ratio is 0.82 on the scalar and 0.84 here. The earlier frame-by-frame alignment gave 1.19 for that ratio and a filtered jump of 181.99° in the same comparison: it moved filtered values by a whole turn within a segment, an artefact of that alignment, not of the filter. Across the grid it gave filtered jumps above 180° in 12 comparisons (at most 326.38°); with shortest periodic jumps, the largest is 179.67°.

*Per set,* left hand. Each clip's pooled value is taken first; the table gives the median over the seven clips and, in brackets, their range. "Std ratio" is the p50 of the per-window ratio filtered/unfiltered in the unfiltered low-motion windows. "Lag" is the p50 of the measured channel lags. "Unidentifiable" counts channel lags out of 133 (7 clips × 19 channels) as low motion / best match at the 300 ms search limit (the lag is not established beyond it). "Peak speed" is the p50 over channels of the 95th-percentile speed ratio. "Distance" is the p50 and p95 of the shortest-arc angle between filtered and unfiltered joint rotations. "Step" is the p50 rotation between consecutive fresh frames: the unfiltered value is 2.51° for every set.

| Set | Std ratio | Lag ms | Unidentifiable | Peak speed | Distance p50 / p95 ° | Filtered step ° |
|---|---|---|---|---|---|---|
| mc0.5 b0 | 0.70 (0.41–0.87) | 170 (35–235) | 14 / 11 | 0.21 (0.13–0.29) | 2.90 / 19.17 | 0.72 |
| mc0.5 b0.005 | 0.63 (0.43–0.89) | 45 (30–165) | 14 / 0 | 0.36 (0.15–0.50) | 2.36 / 12.71 | 0.85 |
| mc0.5 b0.02 | 0.65 (0.46–0.89) | 30 (15–40) | 14 / 0 | 0.55 (0.21–0.72) | 1.69 / 7.37 | 1.06 |
| mc0.5 b0.05 | 0.76 (0.51–0.91) | 20 (10–30) | 14 / 0 | 0.71 (0.30–0.86) | 1.20 / 4.17 | 1.34 |
| mc0.5 b0.1 | 0.83 (0.56–0.93) | 15 (5–25) | 14 / 0 | 0.80 (0.41–0.92) | 0.81 / 2.58 | 1.64 |
| mc1 b0 | 0.69 (0.49–0.92) | 100 (30–105) | 14 / 0 | 0.35 (0.23–0.43) | 2.03 / 13.99 | 1.01 |
| mc1 b0.005 | 0.67 (0.50–0.91) | 35 (30–100) | 14 / 0 | 0.44 (0.25–0.57) | 1.86 / 10.56 | 1.06 |
| mc1 b0.02 | 0.69 (0.53–0.91) | 25 (15–30) | 14 / 0 | 0.59 (0.29–0.74) | 1.45 / 6.41 | 1.22 |
| mc1 b0.05 | 0.78 (0.56–0.92) | 20 (10–25) | 14 / 0 | 0.72 (0.36–0.86) | 1.06 / 3.90 | 1.45 |
| mc1 b0.1 | 0.84 (0.61–0.94) | 15 (5–20) | 14 / 0 | 0.80 (0.45–0.92) | 0.75 / 2.47 | 1.71 |
| mc2 b0 | 0.72 (0.58–0.93) | 35 (25–35) | 14 / 0 | 0.49 (0.37–0.55) | 1.42 / 9.15 | 1.33 |
| mc2 b0.005 | 0.72 (0.59–0.93) | 30 (25–30) | 14 / 0 | 0.54 (0.38–0.60) | 1.36 / 7.66 | 1.36 |
| mc2 b0.02 | 0.74 (0.60–0.93) | 25 (15–25) | 14 / 0 | 0.64 (0.41–0.77) | 1.14 / 5.29 | 1.44 |
| mc2 b0.05 | 0.81 (0.63–0.94) | 15 (10–20) | 14 / 0 | 0.75 (0.46–0.87) | 0.88 / 3.42 | 1.61 |
| mc2 b0.1 | 0.86 (0.67–0.95) | 15 (5–20) | 14 / 0 | 0.82 (0.53–0.93) | 0.66 / 2.25 | 1.80 |
| mc4 b0 | 0.80 (0.68–0.95) | 25 (20–25) | 14 / 0 | 0.62 (0.53–0.68) | 0.92 / 5.53 | 1.65 |
| mc4 b0.005 | 0.80 (0.69–0.95) | 20 (20–20) | 14 / 0 | 0.65 (0.54–0.72) | 0.88 / 4.98 | 1.66 |
| mc4 b0.02 | 0.82 (0.70–0.95) | 20 (15–20) | 14 / 0 | 0.72 (0.56–0.83) | 0.79 / 3.90 | 1.71 |
| mc4 b0.05 | 0.85 (0.72–0.96) | 15 (10–20) | 14 / 0 | 0.81 (0.59–0.89) | 0.66 / 2.81 | 1.81 |
| mc4 b0.1 | 0.88 (0.74–0.96) | 10 (5–15) | 14 / 0 | 0.85 (0.63–0.93) | 0.53 / 1.95 | 1.93 |

*What was measured:*
- No set reduced variation in the unfiltered low-motion windows without also adding lag and losing peak speed. Raising `minCutoffHz` or `beta` always gave less (or equal) lag, more peak speed and a smaller distance from the unfiltered pose. The std ratio mostly rose toward 1, with the exceptions below.
- With `beta` 0 the lag grows quickly as `minCutoffHz` falls: a median of 25 ms at 4 Hz, 170 ms at 0.5 Hz. At 0.5 Hz, 11 channel lags have their best match at the 300 ms search limit, so their lag isn't established. A small `beta` removes most of it: at 0.5 Hz, 45 ms with `beta` 0.005 and 30 ms with 0.02.
- At the lowest cutoffs the std ratio isn't monotonic in `beta`. At 0.5 Hz it is 0.70 with `beta` 0, 0.63 with 0.005 and 0.65 with 0.02. At 1 Hz it is 0.69, 0.67 and 0.69. With `beta` 0 it is 0.70 at 0.5 Hz and 0.69 at 1 Hz. The comparison doesn't isolate why. One possible explanation, not tested: a long lag carries movement from before a window into it.
- The spread between clips is wide in every set (for example a std ratio of 0.41–0.87 for one set), so a single median doesn't describe the clips.
- The same 14 channel lags are unidentifiable for low baseline motion in every set: the unfiltered channel barely moves there.
- Reacquisition jumps change little: each clip's median change (filtered minus unfiltered) lies between −1.64° and 2.37° in every set.

*What this doesn't establish:*
- A std ratio below 1 is less variation in windows estimated from the unfiltered channel. It isn't verified noise removal: those windows also contain slow deliberate movement, and nothing here is ground truth.
- Lag is relative to the unfiltered channel, which carries the tracking noise itself.
- The thumb's channels are unsigned bends. The rotation distance and step see thumb swing changes the bends don't.
- These measurements don't show how a filtered pose looks on the avatar, or what the VMC receiver does with it. That needs a live slice, which is not authorized.

**Not in this slice:** live filtering, VMC output, a default parameter set, acceptance thresholds, interpolation, landmark filtering, solver, hold-policy, recorder or clip-format changes, and right-hand conclusions (the baseline clips track it too rarely).

## Live hand filtering, off by default

Classification: Normative for slice 1, as adopted. The project owner adopted decisions D1–D6 and the implementation constraints of this section on #56, after its independent review at `eba8bd1`. The section was written as a proposal, and its "proposed" wording records the decisions as they were adopted. Slice 1 implements it (issue #49): see "Slice 1 implementation" at the end of this section for what is built and where. One expected timing tendency was corrected when it was checked ("Lifecycle", "Time"). It authorizes no production default, no acceptance threshold, no interpolation and no change to the solver, the hold policy, the recorder or the clip format.

**Current reality (slice 1).**
- Filtering is off on every page load, and the live path then sends the hold policy's output unfiltered, as before:
  1. `HandMotionStage` evaluates each hand and applies the hold policy.
  2. `PerceptionApp` selects each hand's pose (unfiltered while off) and, when VMC output is connected, retargets the selected poses to Unity, builds a bridge message and submits it to the bridge client.
- The owner can turn filtering on with one of the three shortlisted sets (**Finger filter** in the control bar). `HandMotionStage` then also runs `HandPoseFilter`, and the selection follows the table in "Configured mode and effective output".
- The filter also runs offline, in the comparison runner, on recorded observations.
- Clip replay runs the same live path, VMC output and filtering included. It decodes the recorded images and runs them through inference again.
- App settings, the filter's included, aren't persisted between page loads.

**Goal.** Let the owner see the filter on the avatar for a few candidate parameter sets, by replaying clips and live, toggled against the unfiltered pose. While filtering is off, the unfiltered pipeline and every report stay exactly as they are.

### Candidate selection (for testing, not adoption)

The grid above is exploration evidence from seven clips. It can rank sets for testing. It can't validate them.

- **Screening (proposed rule).** Compare sets on three left-hand medians, as reported and at their displayed precision: std ratio (lower), lag (lower) and peak-speed ratio (higher). Set one aside when another set is at least as good on all three and better on one.
  - That leaves 11 of the 20 sets: mc0.5 with `beta` 0.005, 0.02, 0.05 and 0.1; mc1 b0.02 and b0.05; mc2 b0.02, b0.05 and b0.1; mc4 b0.05 and b0.1.
  - Every `beta` 0 set is set aside, and so are mc1 b0.005, mc1 b0.1, mc2 b0.005, mc4 b0.005 and mc4 b0.02.
  - The screen narrows what to look at. It is not a threshold, and it doesn't show that a set it puts aside does worse on every recording or under every condition: the medians are of per-clip values whose spread between clips is wide.
- **Shortlist (decision D1, proposed):** three of the remaining sets, from the strong, middle and light parts of their std-ratio range (0.63–0.88), so the differences are large enough to see. The choice within each part is a judgement, with its reasons and alternatives below. The unfiltered pose is the reference in every comparison.

  | Role | Set | Std ratio | Lag ms | Peak speed | Distance p95 ° |
  |---|---|---|---|---|---|
  | Stronger smoothing | `one-euro-mc0.5-b0.02-dc1` | 0.65 (0.46–0.89) | 30 (15–40) | 0.55 | 7.37 |
  | Middle | `one-euro-mc1-b0.05-dc1` | 0.78 (0.56–0.92) | 20 (10–25) | 0.72 | 3.90 |
  | Lighter smoothing | `one-euro-mc2-b0.1-dc1` | 0.86 (0.67–0.95) | 15 (5–20) | 0.82 | 2.25 |

  Why these three:
  - *Stronger:* mc0.5 b0.02 over mc0.5 b0.005. mc0.5 b0.005 has the lowest std ratio (0.63), but in one clip its lag reaches 165 ms, and its peak speed is 0.36.
  - *Middle:* mc1 b0.05 over mc2 b0.02 (0.74; 25 ms, worst 25; peak 0.64) and mc0.5 b0.05 (0.76; 20 ms, worst 30; peak 0.71). Its worst-clip lag is as low as either's, and its peak speed is the highest of the three.
  - *Lighter:* mc2 b0.1 over mc4 b0.05 (0.85; 15 ms, worst 20; peak 0.81), mc0.5 b0.1 (0.83; worst 25) and mc4 b0.1 (0.88; 10 ms, worst 15; peak 0.85). mc4 b0.1 is the most responsive set in the grid, but it changes the window variation least, so the lighter candidate should still smooth visibly.
- **What the shortlist is not:** a choice of default.
  - The lags are measured against the unfiltered channel. They come on top of the pipeline's own latency: a median of 52–57 ms of inference per frame in the first recording session, and the December clips saved about 15 frames per second.
  - A std ratio below 1 is less variation in estimated low-motion windows, not verified noise removal.
- **Parameter contract and shortlist (D2, proposed):**
  - The filter keeps accepting any validated `OneEuroRotationParameters`; the shortlist lives in the application as an experiment configuration.
  - Shortlist membership is not built into the filtering algorithm, and there is no preset registry.
  - The first slice's control offers the shortlist only. Free numeric entry and MCP exposure are deferred.

### Ownership and data flow

- **Filtering is its own stage.** It stays in `motion/hand/filters/` and reads the hold policy's decision, as `HandPoseFilter.update(evaluation, output, timestampMs)` already does. The solver, the hold policy, retargeting, VMC and the bridge don't learn about filtering.
- **Coordination (proposed).** `HandMotionStage` owns an optional filter.
  - Its snapshot keeps `evaluation` and `output` exactly as now.
  - Per hand, it adds `filtered: FilteredHandOutput | null`, which is null while filtering is off.
  - Everything that reads the unfiltered snapshot keeps reading it unchanged: the inspector, `HandMotionView` and the in-app motion-quality collector.
- **Retargeting input (proposed contract change).** `retargetHandToUnity` reads only the side, the timestamp and each joint's rotation, but it is typed to `SolvedHandPose`.
  - Proposed: retargeting declares that narrow input, "hand joint rotations", in its own module. `SolvedHandPose` and `FilteredHandPose` both already satisfy it, so neither needs converting.
  - The filtered pose is the concrete second consumer that justifies the change. No general pose framework is introduced.
- **Effective output selection (proposed).** For each hand and frame, the application decides which pose it selects for output (see "Configured mode and effective output"). That decision is application coordination in `PerceptionApp`. The stage and the bridge client don't make it.
  - `handPoseMessage` takes the selected poses.
  - Retargeting stays the one place that maps onto Unity.
- **One set of operations (proposed):** `setHandFilter(parameters | null)` on `PerceptionApp`, with configuration state `handFilter: { status: "off" } | { status: "on"; parameterSetId; parameters }`. The UI calls it now; MCP can call the same operation later.

### Configured mode and effective output

The configured mode (off, or on with a parameter set) is not the pose output for each hand. The two are kept apart.

| Configured mode | Hand condition | Effective output (proposed) |
|---|---|---|
| Off | solved or held | unfiltered: the hold policy's output |
| On | freshly solved | filtered (the first fresh pose after any reset passes through) |
| On | held, with filtered history | the retained filtered pose |
| On | held, without filtered history | unfiltered fallback: the hold policy's held pose |
| Either | released | no pose |

- **Proposed representation:** a small per-hand value, `unfiltered`, `filtered`, `unfiltered-fallback` or `none`, computed with the selection, retained with the snapshot and tested on its own. It is not a general output-routing framework.
- **The fallback** applies whenever filtering has no history for a held hand: after enabling, after a parameter change, and after a source reset. It ends at that hand's next fresh pose, so a held hand is never released early by a configuration change.

### Output boundaries and status

| Boundary | What MotionLab knows |
|---|---|
| 1. Selected pose | the effective output per hand (table above) |
| 2. Retargeted pose | the selected joint rotations in Unity's convention |
| 3. VMC message | the bridge message built from them |
| 4. Transmission | the bridge client's existing status: connected, poses submitted, dropped under backpressure. Delivery to the receiver is unknowable over UDP. |
| 5. Avatar behavior | not known: what Warudo applies, smooths, keeps or resets is the receiver's behavior |

- **Status (proposed):** the status line reports the configuration and the selected output. Example: "fingers: filter on (`one-euro-mc1-b0.05-dc1`); left filtered, right unfiltered fallback". It never says or implies what the receiver applied, and an unfiltered fallback is never called filtered. The existing bridge-status wording is unchanged.
- **Release:** a released hand selects no pose, so MotionLab stops supplying that hand, as now. This slice doesn't infer or add any receiver reset.

### Representations at the output

| Representation | Meaning | Consumers (proposed) |
|---|---|---|
| Observations | What the model saw | landmark viewer, recorder: unchanged |
| Unfiltered solved pose and hold output | The solver's pose and the hold decision | inspector, `HandMotionView`, in-app motion quality: unchanged |
| Filtered output | `FilteredHandOutput`: solved, held (the last filtered pose, or none yet) or released | effective output selection |
| Effective output | The selected pose per hand and its kind | retargeting and the bridge message; status |

**Viewers (D4, proposed):** `HandMotionView`, the inspector, the landmark viewer and the motion-quality diagnostics stay unfiltered in this slice. Filtered angles and other pose visualization are deferred.

### Lifecycle (D3, proposed)

| Operation | Filter state |
|---|---|
| Page load | filtering off |
| Enable | fresh filter state |
| Select different parameters | fresh filter state (replaces the old) |
| Select identical parameters | no operation: filtering doesn't restart |
| Disable | filter state discarded |
| Source start or stop | temporal state reset; the selected configuration is kept |

- **Enabling:** the first fresh pose of each hand passes through, so enabling adds no filter-induced displacement to it. That is all it guarantees: ordinary movement between frames and existing tracking discontinuities still show. A held hand uses the unfiltered fallback until its next fresh pose.
- **Disabling or switching sets:** on disable, the next frame selects the hold output; on a switch, each hand's next fresh pose passes through, and a held hand uses the unfiltered fallback until then. The avatar can step by the current filtered-to-unfiltered distance: for the shortlist on the December clips, p95 between 2.25° and 7.37°. The step is accepted: blending it away would be interpolation, which isn't authorized.
- **Holds and discontinuities:** unchanged from the offline contract.
  - A held hand with filtered history keeps the last filtered pose without feeding the filter.
  - A released hand selects nothing.
  - A missing or degenerate frame resets the filter, so a reacquisition passes through: the filter restarts across a discontinuity and never smooths it. A reacquisition jump stays visible, as it is today.
- **Time:** the filter uses the session timeline, with its existing timestamp-validity rule and resets: an invalid timestamp passes through. No timestamp repair or new timing policy is proposed. Expected tendencies, to be checked rather than assumed:
  - Very short intervals (the known timestamp bunching after a camera-time gap) raise the speed estimate, and with it the cutoff. *Corrected when checked:* in the one case tested, the step still moved the output less than a regular one, because the smoothing factor shrinks with the interval more than the raised cutoff offsets (α = r/(1 + r), r = 2π·f_c·Δt). The case: one synthetic hinge moving at 60°/s at 30 fps, then one more 2° step, for each of the three shortlisted sets. A step over 2 ms covered 2–9 % of the remaining gap, against 24–60 % over a regular 33 ms interval. That contradicts the expected "smooths less" for this trajectory and these sets. It is a measured example, not a guarantee for every joint, trajectory or state history, and what the following steps do was not measured. The numerical guard restarts any joint whose step isn't finite.
  - A long interval (for example after the page was hidden, a known limitation) tends to make the next step close to a passthrough. *Checked in the same case:* the step covered 81–95 % of the gap after 1 s and 91–98 % after 3 s, never a passthrough.
  - Neither is a guarantee for every joint and state history.

### Reproducibility

| Path | Input | What is reproducible |
|---|---|---|
| Offline comparison | recorded observations | filtered output, exactly: same observations, timestamps, parameters and initial state give the same output (as merged) |
| Clip replay in the app | recorded images, through inference again | the frame sequence and timestamps. Inference can differ between runs and machines (CPU is the repeatable baseline), so the filtered output is only as repeatable as the observations it receives |
| Live camera | new images | nothing beyond the filter's own determinism |

Scheduling, transport delivery and Warudo's rendering aren't claimed to be identical between runs on any path. No application-level replay of recorded observations is proposed in this slice.

### Warudo testing (owner, proposed protocol)

- **Order:** clip replay first, once per candidate and once unfiltered, for a side-by-side that is as repeatable as replay allows; then live, switching between the same sets. Keep the avatar, the receiver's settings and the other motion sources the same throughout a comparison.
- **Look for:**
  - *stability:* finger tremor at rest, resting drift, variation in slow movement;
  - *responsiveness:* fast gestures, deliberate movement, perceived delay;
  - *tracking transitions:* holds, releases, occlusion and reacquisition;
  - *configuration transitions:* enabling, disabling and switching sets during movement and during a hold;
  - *anatomical appearance:* finger curl, thumb opposition, unexpected rotations;
  - *runtime cost:* any extra processing time and any effect on frame cadence, from the existing timing and delivery measurements where practical. No new benchmark infrastructure.
- **Record:** field notes in this document that keep what was seen apart from what is inferred, naming the set and whether it was live or replay. Warudo's own smoothing, if any, is not isolated by this test.

### Independent validation (D6, proposed protocol)

- **Recordings:** seven new recordings, made after the shortlist and this protocol are fixed, never used to choose those parameters. Same configuration as the December clips, fingerprinted the same way. Both hands where practicable.

  | Recording | Movement | About |
  |---|---|---|
  | V01 | both hands still, fingers relaxed, then spread | 30 s |
  | V02 | slow finger curls and extensions | 30 s |
  | V03 | rapid fist opening and closing | 30 s |
  | V04 | finger spreading and closing | 30 s |
  | V05 | thumb opposition and individual finger movements | 30 s |
  | V06 | partial occlusion, disappearance and reacquisition | 45 s |
  | V07 | natural mixed gestures while talking | 60 s |

  That is about 4 min 15 s in total, and 21 comparisons (7 × 3 sets). The durations are planned coverage, not acceptance thresholds.
- **Notes outside the clip (D5):** the movement instructions, capture conditions and clip identifiers go in a local experiment note. No recorder or clip-format change. Parameter sets are identified by the comparison reports' own provenance.
- **Evaluation:** the existing runner with `--one-euro` for the three sets. The measurements reported are fixed now: those of the grid table, per set, plus the comparison report's invariants, kept separately for each hand.
  - Where a hand's tracking coverage is too small to measure, that is reported, not silently left out.
  - No acceptance thresholds: the result is evidence for a later decision, not the decision.
- **Independence safeguard:** if these recordings later influence a parameter adjustment or the shortlist's membership, they become development evidence for that adjustment, and a new independent population is needed to validate it.

### Staged path

1. **Slice 1 (implementation)**, limited to:
   - the retargeting input contract;
   - the optional filter in `HandMotionStage` and the `filtered` snapshot field;
   - `setHandFilter`, its configuration state and its no-op on identical parameters;
   - effective output selection, including its kind per hand;
   - accurate status;
   - a default-off control offering the shortlist only;
   - regression and lifecycle tests: output unchanged while off; every row of the two tables above; holds, releases and the fallback; the timing tendencies above.
2. Owner testing in Warudo, recorded as field observations.
3. The validation recordings and their comparison reports.
4. A separate decision, with its own review, on any default or threshold.

### Decisions (adopted on #56)

| | Decision |
|---|---|
| D1 | The three candidates above, for experimentation only, always against the unfiltered reference |
| D2 | Shortlist-only control; the filter's parameter contract stays independent of the shortlist |
| D3 | The transition steps are accepted, with no blending; identical parameters are a no-op |
| D4 | Viewers and diagnostics stay unfiltered; filtered angles deferred |
| D5 | No recorder or clip-format change; external experiment notes |
| D6 | The seven-recording validation protocol above |

### Slice 1 implementation

Where each adopted piece lives. Written before the code (documentation first), and confirmed against it when the slice was verified.

| Piece | Owner | Module |
|---|---|---|
| Hand joint rotations, the retargeting input that `SolvedHandPose` and `FilteredHandPose` both satisfy | retargeting | `motion/retargeting/unityHumanoid/retargetHand.ts` |
| The optional filter, its configuration identity and the `filtered` snapshot field | `HandMotionStage` | `application/handMotionStage.ts` |
| The experiment shortlist (D1, D2): three named parameter sets, application configuration, not part of the filter | application | `application/hand-filter-shortlist.knowledge.ts` |
| Effective output selection per hand: `unfiltered`, `filtered`, `unfiltered-fallback` or `none`, with the selected pose | application | `application/effective-hand-output.logic.ts` |
| `setHandFilter`, the `handFilter` configuration state, and transmitting the selected poses | `PerceptionApp` | `application/perceptionApp.ts`, `application/appState.ts` |
| The bridge message from the selected poses | VMC integration | `integrations/vmc/handPoseMessage.ts` |
| Status wording for the configuration and each hand's effective output | diagnostics | `diagnostics/hand-filter-status.results.ts` |
| The default-off control, offering the shortlist only | UI | `ui/ControlBar.tsx`, `ui/StatusLine.tsx` |

Details settled during implementation:
- `HandMotionStage.configureFilter` compares parameter-set identities (`oneEuroParameterSetId`), so identical parameters are a no-op, and returns whether anything changed. `PerceptionApp.setHandFilter` refuses invalid parameters with an error message and changes nothing.
- The effective output kind per hand is retained in `PerceptionApp` (`handOutputSelection`) for the status line, stamped with a selection epoch. Every hand-stage reset and configuration change starts a new epoch and clears the retained selection. The status line samples the selection at 4 Hz but reads the current epoch at render, beside the state it shows, and shows a sample only if it was made in the current epoch (`currentSelection`). So a sample taken before a configuration change or source reset is never shown with the new configuration, and no per-frame React update is needed.
- The selection refuses (throws, reported as a frame-listener error) a freshly solved hand without a filtered pose, rather than sending the unfiltered pose labelled as filtered. The filter follows the hold output, so this can't happen unless that invariant breaks.
- The status line shows the filter only while it is on: "Fingers: filter on (`<set>`) · selected pose: left filtered, right unfiltered fallback (no filtered pose yet)", plus "VMC output currently not connected" when no bridge is connected: that describes the connection now, not whether the retained selection was sent. While off, the status line is unchanged.
- The selection is computed on every frame, VMC output connected or not, so the status line describes it either way. Only a connected bridge sends it.

**Not in this section's scope:** a production default, acceptance thresholds, interpolation or blending, landmark filtering, solver, hold-policy, recorder or clip-format changes, a provider registry, a general motion or output-routing framework, an in-app filter comparison report, free numeric parameter entry, MCP exposure, and conclusions about the right hand.

## Proposal: performance investigations before formal filter validation

Classification: Adopted. The owner adopted this proposal on #59 at `6c76e56`, after its independent review. Adoption authorizes the investigation boundaries, the freshness responsibilities and dependency inventory, the baseline records, and validation readiness kept apart from investigation priority. It authorizes no implementation: nothing here is implemented, and implementation work needs its own proposal. It records the owner's priority, proposes how the investigations are scoped, and describes current behavior where the investigations depend on it. It selects no runtime, changes no repository structure and sets no thresholds. Evidence: "Field observations: exploratory recordings during the first live-filter test (December 2026)".

**Owner's priority:** background execution reliability first, then recorder throughput, then storage reliability, all before the formal filter validation (staged path step 3 of "Live hand filtering, off by default").

**Priority is not readiness.** The order above is the order of investigation. Formal filter validation depends on its own precondition, suitable independent recordings (D6), not on finishing the background-execution investigation or on a runtime migration. See D below.

**Separate concerns, separate investigations.** Each has its own owner module and evidence, and none is folded into a broad performance rewrite:

| Investigation | What it affects | Boundary | Builds on |
|---|---|---|---|
| A. Background execution | reliable live operation while other applications are in use; upstream of output and recording | frame delivery: `capture/cameraFrameSource.ts` (`requestVideoFrameCallback` on a page video element), then synchronous inference on the main thread | the known debt "Tracking stops when the browser page is hidden" and "No live stall detection"; the desktop runtime direction under "Deferred on purpose" |
| B. Recorder throughput | temporal coverage of saved recordings, which mathematical analysis needs | the encoding stage: `recording/frameEncoder.ts` (`OffscreenCanvas.convertToBlob` on the main thread), behind the injectable `FrameEncoder` seam | "Recorder: ownership of a recording" |
| C. Storage reliability | partial recordings | `close-image` on the File System Access API | the recorder's failure recording |
| D. Formal filter validation | parameter evidence | the existing runner and the D6 protocol | suitable independent recordings, as the owner judges; see D below |

### Freshness: responsibilities and boundaries

A stall is a loss of freshness. Three separate responsibilities apply to it:
- **Detection:** knowing that fresh data has stopped arriving. Not implemented ("No live stall detection").
- **Prevention:** keeping frames arriving while MotionLab isn't the visible, active page. This is investigation A.
- **Recovery:** what happens when fresh data arrives again. Current behavior is described below. No new recovery policy is proposed.

Freshness is measured at three levels, and a stall at one level doesn't say which level caused it:

| Level | Fresh means | Where it is observed today |
|---|---|---|
| Frame delivery | a frame reached MotionLab's processing callback | `FrameInfo` (`timestampMs`, `timing`, `missedSincePrevious`, the last counted retroactively when the next frame arrives) |
| Perception | the provider produced a result for a delivered frame | `PerceptionFrame`, `inferenceMs` |
| Motion output | a pose message was submitted to the bridge | `PerceptionApp`'s motion-output subscriber; the bridge's relay counts |

The work divides by where it belongs:
- **Portable freshness semantics:** the definitions above, and the rules that decide freshness from timestamps. These can be pure logic, so they can be tested and replayed like the hold policy.
- **Runtime-specific measurement:** how the host notices that time is passing without frames, for example a timer in the page, a worker, or a desktop main process. It depends on the runtime, because each runtime schedules timers differently.
- **Independent monitoring:** observation from outside the measured runtime, such as the bridge process or the receiver.

Two limits follow:
- **A page-local detector can be throttled itself.** A timer in a hidden page may be slowed or suspended by the same browser behavior that stops frame delivery, so it can't be trusted to notice that stall.
- **External monitoring sees effects, not causes.** The bridge can see that submissions stopped. It can't tell whether delivery, inference or the page stopped.

Visibility and window occlusion are contextual evidence for a stall, not freshness guarantees. A visible page is not proof of delivery, and a covered one is not proof of a stall.

### Current recovery behavior (descriptive)

What happens today when frames resume after a delivery gap. Established code behavior is kept apart from predictions that haven't been tested for long gaps.

**Established in code and tests:**
- **Timeline.** A gap is not a reset. The source session continues: frame indices continue, `source-capture` timestamps keep the camera's timeline, and the first frame after the gap reports the missed frames in `missedSincePrevious`. The recorder records them as `sourceMissedBefore`. When camera capture time returns after a gap, timestamps can bunch together (known debt "Timeline bunching"). The very short intervals that follow are the filter case measured once under "Live hand filtering, off by default" ("Time").
- **Hold.** The hold policy runs only when a frame is processed (`HandHoldPolicy.update`). On the first frame after a gap:
  - a freshly solved hand replaces the held pose at once at the hold policy's boundary. The hold policy doesn't smooth. What is sent with filtering on is decided by the filter, as described next;
  - a hand that isn't solved is released at once, because its age then exceeds `holdMs` (400 ms by default).
- **Filter (with filtering on).** The filter reads the hold policy's decision and changes neither the decision nor the solver's pose:
  - Missed frames lengthen the elapsed time Δt and don't reset the filter (`hand-pose-filter.logic.ts`, tested for a few missed frames). So a hand that was freshly solved on the last frame before a gap and again on the first frame after it is filtered from its old state across the whole gap.
  - A hand that wasn't freshly solved resets its filter state, and its first fresh pose passes through unfiltered.
- **Source end.** When the source ends, `PerceptionApp` clears hand state, and the status line says nothing is being sent.

**Predicted from the formula, not tested for long gaps:**
- **The filter effectively passes through after a long gap.** With α = r / (1 + r) and r = 2π·f_c·Δt, a 15 s gap at the lowest shortlisted cutoff (0.5 Hz) gives r ≈ 47 and α ≈ 0.98. The first filtered pose after the gap would land within about 2 % of the raw pose's rotation from the last output: an effective jump.
- **This fits the hardware observation.** The owner saw the fingers jump to a new pose when the page became visible again. That test was made with filtering off.

### Runtime dependency inventory

Derived from the code at `main` `6bb55fb`, per module and responsibility. It lets runtime alternatives be compared against the existing boundaries, without choosing one. Interfaces and extraction seams stay as they are.

**Portable domain capabilities** (no host API beyond plain data and a clock):

| Responsibility | Modules |
|---|---|
| Observation contracts | `perception/observations/` |
| Hand reconstruction, hold and filtering | `motion/hand/` (solvers, `tracking/handHoldPolicy.ts`, `filters/`), `motion/math/`, `motion/retargeting/` |
| Hand output stage and selection | `application/handMotionStage.ts`, `application/effective-hand-output.logic.ts` |
| Recording contracts and validation | `recording/clipFormat.ts`, `recording/validateClipManifest.ts` |
| Offline analysis | `application/offline-*.logic.ts`, the `diagnostics/*.logic.ts` and `*.results.ts` modules |
| VMC message encoding | `integrations/vmc/` (`vmcMessages.ts`, `osc.ts`, `handPoseMessage.ts`, `bridgeProtocol.ts`) |

**Runtime-adaptable responsibilities.** Each is reached through an existing extraction seam: an interface or injection point that separates it from its current implementation. A seam is not necessarily a host-neutral contract. Several name browser types today, as the last column shows: `CapturedFrame.image`, and `FileSystemDirectoryHandle` in `PerceptionApp`'s dependencies and the recorder. No interface change is proposed here:

| Responsibility | Interface or seam | Current dependency |
|---|---|---|
| Camera access | `CameraMedia` | `getUserMedia` |
| Frame delivery | `FrameSource`, `CapturedFrame` | `CapturedFrame.image` is typed `HTMLVideoElement \| ImageBitmap`, so the frame contract itself names browser image types |
| Inference | `PerceptionProvider` | MediaPipe Holistic in the page (WASM, GPU delegate) |
| Coordination | `PerceptionApp` (one set of operations), `PerceptionPipeline` | `performance.now()`; `PerceptionApp`'s dependencies name `FileSystemDirectoryHandle` for picking, replaying and recording clips |
| Frame encoding | `FrameEncoder` (copy during delivery, encode later) | `OffscreenCanvas` |
| Clip storage | `ClipRecorder` over directory handles | File System Access API |
| Replay | `ClipReplaySource` (a `FrameSource`) | File System Access API, `ImageBitmap`, `setTimeout` pacing |
| Bridge connection | `VmcBridgeClient` over a `BridgeSocket` subset | browser `WebSocket` |
| Session deadline | `SessionDeadline` with an injectable timer | `setTimeout` |

**Host-specific implementations** (browser page, unless noted):
- `browserCameraMedia` and `CameraFrameSource`: a page `<video>` element and `requestVideoFrameCallback`. This is the presentation dependency.
- `jpegFrameEncoder`: `OffscreenCanvas.convertToBlob` on the main thread.
- `recording/clipStorage.ts`: `showDirectoryPicker`.
- The Holistic provider's asset loading.
- `ui/`: React, `requestAnimationFrame`, and the polling interval in `ui/appContext.ts`.
- `bridge/`: a separate Node process (UDP), already independent of the page.

### A. Background execution (proposed questions, no direction chosen)

**Already established, not measured again.** An inactive tab, a minimized browser and a fullscreen application covering the page stop tracking. This is confirmed on hardware, and the desktop runtime is the planned remedy. A visibility condition is recorded again only when it serves as a controlled comparison between runtime alternatives.

The investigation is about removing the dependency on page presentation:
1. **Where the presentation dependency sits.** Frames reach the pipeline only as presented video frames. In the inventory, that is `CameraFrameSource`, inference on the main thread, and any page-local timer. The question is which of these must leave the page's presentation path.
2. **Capture paths that don't depend on presentation.** One example is reading frames from the camera track directly. It is to be checked, not assumed, whether such a path keeps running without presentation, in which runtimes, and at what cost. It would sit behind `FrameSource`. Note that `CapturedFrame.image` currently names browser image types.
3. **Runtime alternatives against the inventory.** The deferred note already says Electron alone isn't enough: the tracking loop must not depend on page visibility. Either background throttling is disabled, or tracking moves out of the renderer. The comparison asks which runtime-adaptable responsibilities each alternative would reimplement, and which portable capabilities move unchanged.
4. **Freshness.** Freshness work follows "Freshness: responsibilities and boundaries" above. Whether to report stalls (diagnostics only) is a separate, small decision. Any change to what is submitted to the receiver during a stall is out of scope.

### A. Investigation: an interface-independent tracking runtime

Classification: Draft proposal, pending independent review and the owner's adoption. It answers the questions of A above with documented platform capabilities and the owner's hardware observations, and proposes the smallest experiments that would settle what remains uncertain. It selects no runtime and authorizes no implementation, experiments included: each experiment needs its own authorization.

**Objective.** The long-term goal is a tracking runtime whose operation doesn't depend on the interface being visible or active. Keeping the browser page active is not the goal. The tracking runtime keeps explicit start, stop and shutdown ownership, so independence from the interface never means a camera running without control.

**Four separate properties.** An option can provide one without the others:
- **P1:** independence from the interface's visibility;
- **P2:** independence from the interface's execution thread;
- **P3:** independence from the interface's lifecycle, such as a window closing or a page reloading;
- **P4:** independence from the browser's scheduling policies (throttling, freezing, discarding).

**Evidence classes.** Every statement below is one of these:
- *documented:* stated in a platform source, listed at the end of this section with its retrieval date;
- *observed:* seen on the owner's Windows streaming setup (see "Known technical debt" and E7);
- *unverified:* neither of the above. Each unverified point names the experiment that would settle it.

#### Current chain (established from the code)

Everything runs on one page's main thread:
1. **Acquisition.** `getUserMedia` delivers the camera to a page `<video>` element. `requestVideoFrameCallback` hands each presented frame to the pipeline (`CameraFrameSource`).
2. **Inference.** It runs synchronously inside that callback: `detectForVideo` on the video element, with the GPU delegate on the page's WebGL context (`HolisticProvider`).
3. **Reconstruction.** The pipeline subscribers then run: hand solving, hold, filtering and selection.
4. **Output.** One VMC message per processed frame is submitted over a WebSocket to the Node bridge, which sends UDP.
5. **Recording**, when on, copies the frame with an `OffscreenCanvas` and encodes it later, on the same thread.

**What is documented about presentation.** The callback runs when a new video frame is sent to the compositor [MDN rVFC]. Browsers generally stop `requestAnimationFrame` in background tabs [MDN visibility].

**What is observed.** Frames stopped arriving in a background tab, a minimized window and a window covered by a fullscreen application. E7's two stops, of 14.9 s and 9.6 s, are consistent with that known limitation, but which window condition caused each is not established. That a hidden page composites no video frames, and so gets no callback, is consistent with these observations, but it is not documented in the sources consulted.

#### The six responsibilities

| Responsibility | Today | Dependency on the interface | Question |
|---|---|---|---|
| Camera acquisition | `CameraFrameSource`: a `<video>` element and `requestVideoFrameCallback` | **direct:** frames arrive only as presented frames (observed) | Can frames arrive without presentation? |
| Inference | `HolisticProvider` on the main thread, using the page's WebGL context | **indirect:** it runs only when a frame arrives. Its own dependency on the page is unverified | Can processing continue without the interface? |
| Motion reconstruction | `motion/hand/`, `handMotionStage`, selection: all portable in the inventory | **none of its own:** it runs per frame | Which components move unchanged? All of the portable tier, by the inventory |
| Output transport | `VmcBridgeClient` (browser `WebSocket`) to the Node `bridge/` (UDP) | **indirect:** it sends only what is processed. The bridge is already a separate process | Can VMC output continue while the interface is inactive? |
| Runtime freshness | not implemented | any detector in the page shares the page's throttling | Can a stall be detected independently of the stalled component? |
| Recording | `ClipRecorder` with `FrameEncoder`, subscribed to the pipeline | **indirect:** it records only what is processed | Can recording stay optional without affecting live tracking? Today it already is a subscriber, and E1–E7 showed live tracking keeping its rate while the recorder fell behind |

#### Options compared

The options are not exclusive. Worker execution (O2) could run inside a desktop runtime (O3, O4). O2 has two acquisition paths:
- **O2a, worker-owned processor:** the camera track, or a handle to it, is transferred to the worker, which creates the `MediaStreamTrackProcessor`. The specification exposes the processor on `DedicatedWorker` [W3C transform].
- **O2b, transferred frame stream:** the page creates the processor and transfers its readable stream of frames to the worker. Chrome's developer documentation describes this pattern (cited in review, not retrieved here).

They are separate capabilities: if one is unavailable in the owner's browser, that doesn't rule out the other.

| | O0 Browser page (today) | O1 Camera track read directly, in the page | O2 Tracking in a dedicated worker (O2a or O2b) | O3 Electron, `backgroundThrottling: false` | O4 Desktop runtime with tracking apart from the interface |
|---|---|---|---|---|---|
| What changes | nothing | frame acquisition only: a new `FrameSource` reading `VideoFrame`s through `MediaStreamTrackProcessor`. The frame contract gains a third image type, or is generalized | acquisition (O1, in a worker); inference with an `OffscreenCanvas`; the pipeline and motion stages move into the worker; `PerceptionApp`'s operations talk to it through messages | the host: a window that loads the existing app. The bridge could later move into the main process | the host and process structure. Tracking runs in its own context (a renderer without a visible window, or a separate process); the interface becomes a client of `PerceptionApp`'s operations |
| Properties P1–P4 | none: P1 fails (observed) | aims at P1 for acquisition only. **Unverified:** documented to deliver frames from the track, not through presentation [W3C transform]; whether it keeps delivering in a hidden page isn't documented (X1). P2–P4: no | aims at P2. **Unverified** for P1 and P4: whether a hidden page's worker keeps receiving frames and GPU time isn't documented (X2, X3). P3: no, the worker ends with its page | aims at P1 and P4 within the window. Visibility is **documented**: the page stays `visible` even when minimized, occluded or hidden [Electron visibility, web-preferences]. Whether frames keep reaching the callback is unverified (X4). P2 and P3: no, tracking still shares the window's renderer | can provide P1–P4 if tracking runs where the interface's state doesn't reach. Each implementation still needs verification. Which context can host inference is open: `utilityProcess` is Node-only, without DOM or WebGL [Electron utilityProcess], and a native tracking process could use native acquisition and inference instead of browser APIs |
| Compatibility | Chromium browsers (File System Access) | Chrome and Edge 94+, exposed on `Window` (MDN data marks this partial: the specification exposes it on `DedicatedWorker`); not Firefox [BCD] | depends on O2a or O2b being available in Chromium (X2), and on Holistic in a worker (X3). The tasks-vision 1.3.0 API accepts an `OffscreenCanvas` and any `TexImageSource` [tasks-vision] | Windows first; the packaged Chromium version is pinned by Electron | as O3; more so for a native process |
| Extraction boundaries used | — | `FrameSource`, `CapturedFrame` | `FrameSource`, `PerceptionProvider`, `PerceptionApp`'s one set of operations, which becomes a message boundary | `PerceptionApp`, the UI-free `bridge/` | all of the inventory: the portable tier moves unchanged; the runtime-adaptable tier gets host implementations |
| Implementation cost | none | small | medium: messaging, frame ownership (`VideoFrame.close`), recorder copies in the worker | medium: packaging, updates and the bridge's place; the app is unchanged | high: process structure, state ownership, the interface as a client |
| Long-term maintenance | — | low; follows a standard that is still evolving | medium: two contexts to keep coherent | medium: an Electron dependency and its release cadence | highest, but it is the strongest candidate for long-term isolation |

**Reading of the table.**
- **O4** is the strongest architectural candidate for long-term isolation, because it can address all four properties. A particular O4 implementation still needs verification, and it isn't selected here.
- **O3** is documented to keep the page `visible`, but tracking stays tied to a window's renderer. It keeps a page active more than it separates tracking from the interface.
- **O1 and O2** address narrower properties: O1 removes presentation from acquisition, and O2 moves execution off the interface's thread. They are useful investigative paths and possibly reusable capabilities, not prerequisites for O4: a native tracking process might use native acquisition and inference instead.

Whether O1 and O2 help inside a plain browser depends on X1–X3. No option is chosen here.

The lasting value of the investigation may be the boundaries more than a host choice: the portable tier moving unchanged lets MotionLab change its runtime without rewriting domain logic. That serves the later sources as well: SlimeVR, facial tracking, construction-derived reconstruction, several observation sources, and recording and replay. The interface observes and controls them without being responsible for keeping them running.

#### Detection, prevention and recovery

These stay separate, as in "Freshness: responsibilities and boundaries".
- **Prevention** is what the options differ in.
- **Detection:**
  - In O0 and O1, any detector in the page shares the page's scheduling.
    - MDN's Page Visibility page lists real-time connections, WebSockets among them, as exempt from background throttling [MDN visibility].
    - MDN's description of Chrome's timer regimes names neither WebSockets nor an exemption for them [MDN setTimeout]. It describes throttling to once per second while a page is hidden, and *intensive throttling* to once per minute for chained timers after a page has been hidden for more than 5 minutes and silent for more than 30 seconds, unless WebRTC is active.
    - Pages can also be frozen or discarded, separately from timer throttling (Chrome's Page Lifecycle documentation, cited in review, not retrieved here).

    So an open WebSocket is no guarantee of reliable scheduling. MotionLab has one open while VMC output is on, and what it changes is unverified (X5).
  - In O2 a detector in the worker shares the worker's fate.
  - In O3 and O4 it can live in the main process, outside the tracking context.
  - Independent monitoring stays apart from timers inside the measured page. The bridge can always see that submissions stopped, but not why.
- **Recovery** is unchanged by every option. It stays as described under "Current recovery behavior", with no new policy.

#### Smallest experiments (proposed, not implemented, each needing its own authorization)

Each is a development-only page or shell on the owner's Windows setup. It runs no inference unless stated, and records no images, landmarks or clips. Every result is recorded as derived values.

**Common measurement protocol:**
- frame count and delivery rate;
- the median, p95 and maximum interval between arrivals;
- each delivery gap, and how delivery recovers after it;
- source timestamps (the frame's capture time, where available) kept separate from callback or read arrival times;
- `document.visibilityState`, recorded by the page, kept separate from the operator's account of the window (covered, minimized, background tab);
- the browser and its version, and the negotiated camera settings (`getSettings()`, without device identifiers). Camera rates differed between E1–E7 and E8–E11, so they are recorded for every run.

**Frame handling inside the experiment:** each `VideoFrame` is closed as soon as it is counted, and the processor's `discardedFrames` and `totalFrames` are recorded where available. The specification allows a processor to buffer and discard frames and asks for prompt closing [W3C transform]. Holding frames could otherwise produce a stall that the experiment itself caused.

| | Question | Setup | Settles |
|---|---|---|---|
| X1 | Does `MediaStreamTrackProcessor` keep delivering frames in a background tab, a minimized window and a covered window, where the callback stops? | a page reading the same camera both ways, visible and hidden, 30 s per condition | O1 |
| X5 | How do timers behave in a hidden page, with and without a connected WebSocket? | a 250 ms interval in the page, run with no WebSocket and with a local WebSocket connected, idle and exchanging messages. It records the connection state, the distribution and maximum of timer gaps, and one hidden interval longer than 5 minutes to cross the intensive-throttling boundary. A separate process records timestamps of messages received, as independent monitoring | page-local scheduling in O0 and O1 (diagnostic only, not a detector) |
| X2 | Can a dedicated worker receive camera frames, by path O2a (a transferred track or handle with a worker-owned processor) and by path O2b (a transferred frame stream), and does each keep delivering while the page is hidden? | feature detection for each path, then the common protocol for each path that is available | O2 acquisition |
| X3 | Stage 1, capability: does Holistic with the GPU delegate initialize and process frames in a worker with an `OffscreenCanvas` and `VideoFrame` input, and at what latency compared with the main thread? Stage 2, combined execution: do acquisition (X2) and inference keep running together while the page is hidden? | the pinned model and runtime, live frames, timings and counts only | O2 inference and the combined path |
| X4 | With the same Electron version and the same counting workload, how do default background throttling and `backgroundThrottling: false` compare when the window is minimized or covered? | a minimal shell loading a counting page, without the full app | O3 |

**Order by ROI:**
1. X1, then X5: they are the cheapest, run in the browser alone, and decide whether a browser-only path is worth pursuing.
2. X2, then X3: O2's results stay useful whatever the host.
3. X4 last, only if O3 stays a candidate.

None of them measures the visibility limitation again for its own sake. Each compares acquisition, scheduling or execution paths under the same conditions.

#### X1 experiment page (development-only)

Classification: implemented as a development-only page for experiment X1, which the owner authorized on its own after this investigation was adopted. The owner ran it once on Windows on 18 December 2026 (UTC, from the report's creation time); the measured results are in "X1 results" below. X2–X5, runtime selection and any production integration remain unauthorized.

**Question.** In the same browser page, reading the same camera, does direct track acquisition (O1, `MediaStreamTrackProcessor` on the page) keep delivering frames in conditions where video-presentation callbacks stop?

**Equivalent conditions.** One camera stream per trial. Each path reads its own clone of the stream's video track, so both read the same camera at the same negotiated settings, and stopping one path can't end the other.
- **Presentation path:** the production `CameraFrameSource`, unchanged, given the clone through its injectable media. Frames therefore arrive exactly as they do in the app: through `requestVideoFrameCallback` on a video element that isn't in the page.
- **Track path:** a `MediaStreamTrackProcessor` created on the page with the default buffer size (none is requested), its readable stream read in a loop. Each `VideoFrame` is closed as soon as its timestamp is read, before anything else is done with it. Feature-detected: where the constructor doesn't exist, the path is reported as unavailable and the trial runs the presentation path alone.

No model runs, nothing is drawn, and no frame, image, landmark or clip is kept or saved.

**Trial sequence.** The operator runs one trial per condition: visible and active, background tab, minimized window, and window covered by another application.
1. **Warm-up**, 5 s from the camera starting, excluded from every phase.
2. **Before**, 15 s with the page visible.
3. **Condition.** The page names the action, and the operator takes it (switches tabs, minimizes the window, or covers it) and holds it about 40 s, then returns and presses "I'm back". For the visible condition nothing changes, and the phase ends after 40 s by itself. The phase's boundaries are the operator's: they include the seconds before the action and after the return.
4. **After**, 15 s with the page visible. Then the trial stops both paths and releases the camera.

These durations are protocol settings, not acceptance thresholds. The page never decides whether a path passed.

**Measurements, per path and phase** (the common measurement protocol above):
- frame count and delivery rate;
- arrival intervals and source intervals, each as median, p95 and maximum, using the shared `distribution` statistics. Source times are only the frames' own:
  - presentation path: the callback's `captureTime`;
  - track path: `VideoFrame.timestamp`.

  A source interval is computed only between consecutive frames that both have a source time. The report counts frames with and without one. Each path's source clock is used only within that path;
- **presentation timeline provenance.** The production source's timeline (`timestampMs`) falls back to arrival times when a capture time is missing, and adjusts values to keep them strictly increasing. X1 doesn't measure intervals on that timeline. It records each frame's basis, and the report says whether capture times, arrival fallback or both made up the measured frames (`capture-only`, `arrival-fallback-only`, `mixed` or `no-frames`). A synthesized timeline interval is never reported as a camera capture interval;
- **silences**, the stretches without a frame: the leading silence (from the phase start to its first frame), the trailing silence (from its last frame to the phase end), the longest silence of any kind, and the five longest with their offsets. A phase with no frame at all is reported as an absence, with one silence the length of the phase, so it can't be mistaken for sparse delivery;
- **continuous measured span.** The phases split a gap at their boundaries, so the report also summarizes the whole measured span as one window, from the before phase's start to the trial's end, with warm-up excluded. Its silences name every phase they overlap, so an interruption that crosses from the condition into the after phase is reported once, at its full length;
- **recovery**: the time from the return to each path's first frame after it. The return is the last change of `document.visibilityState` to `visible` during the condition, or "I'm back" when the page saw none (as can happen with a covered window). Its basis is reported.

**Per trial:**
- every `visibilitychange` with its time, plus the frames and longest silence of each path during each hidden span, kept separate from the operator's condition;
- the negotiated settings of the track, without device identifiers (through the shared settings reader of `CameraFrameSource`);
- the track processor's `discardedFrames` and `totalFrames` at each phase end, where the browser has them (Chrome 150 and later [BCD]); otherwise "not available";
- the browser's user agent and the operator's note (the revision and the applications running).

**Lifecycle.** `TrackDeliveryRun` owns the camera for one trial: it acquires the stream, starts both paths, sequences the phases and releases everything.
- **It owns every track.** It keeps the acquired track and each clone it makes, and its release stops all of them itself: the timers, both paths (cancelling the track reader), then every track. Release never waits for a path's own startup. A presentation path still waiting on `video.play()` when the trial ends finds its clone already stopped, and starts no delivery once playback resolves.
- **When it releases:** when the trial completes, when the operator presses Stop (also while the camera prompt is open; a stream granted afterwards is stopped on arrival), when a track or path ends, when a path fails, when the page is hidden for good (`pagehide`), and when the panel unmounts. Starting a trial while one runs is refused.
- **Track termination and a stall are different results.** The run gives each owned track a role (`acquired`, `presentation-clone`, `reader-clone`) and listens for `ended` on all of them. `stop()` doesn't fire that event, so an event means a track ended without the trial stopping it. A path whose run ends by itself is the other kind of termination. Both are classified the same way, by the acquired track's state, which only the run's own release can end:
  - `camera-ended`: the acquired track had ended, whichever event or path end was observed first;
  - `path-ended`: one path's clone or run ended while the acquired track was still live. With the track reader unavailable, this is what keeps the presentation clone's end apart from the camera's, where its callbacks would otherwise just stop.

  The report's `termination` keeps the evidence: what was observed (`ended-event` or `path-end`), which track or path, and the acquired track's state, read before cleanup stops it. The physical cause (unplugging, another application, revoked permission) isn't inferred from the event.
  - A path that stops delivering without ending is a stall. The trial goes on and measures it as silence.

**Ownership.** Everything experiment-specific lives in the files below, apart from the production pipeline. The production code it reuses is unchanged, apart from exporting the negotiated-settings reader.

| Responsibility | Owner |
|---|---|
| Presentation-path acquisition | `capture/cameraFrameSource.ts` (production, reused unchanged) |
| Track-path acquisition: feature detection, read loop, closing frames, processor counters, release | `diagnostics/track-frame-probe.logic.ts` |
| One trial's lifecycle: camera, both paths, phase sequence, cleanup | `diagnostics/track-delivery-run.logic.ts` |
| One trial's record: phases, arrivals, visibility changes, the return | `diagnostics/track-delivery-trial.logic.ts` |
| Summaries (per-phase and continuous silences, timestamp provenance, recovery, hidden spans) and the report | `diagnostics/track-delivery-trial.results.ts`, with `diagnostics/distribution.logic.ts` |
| Controls, condition prompts, copying the report | `ui/track-delivery-panel.build.tsx`, mounted by `track-delivery.host.tsx` from `track-delivery.html` |

**Report.** "Copy report" copies one JSON document with every trial run since the page was opened. It contains derived values only: conditions, counts, timings, visibility changes, negotiated settings, processor counters, the user agent and the operator's free-text note. It has no device identifiers or images. The owner's Windows steps are in `README.md`, "Experiment X1: camera track delivery".

**Simultaneous readers.** Reading the camera both ways at once is what makes the comparison controlled, but the track reader's presence might itself change how the browser schedules the page or delivers media. If both paths keep delivering while hidden, that doesn't by itself show that the presentation limitation is gone under normal MotionLab conditions. The page therefore has a **presentation-only control**: the same trial without a track reader (`paths: "presentation-only"`, track path reported as `excluded`). It is conditional. Run it only if the comparison doesn't reproduce the known stall of the presentation path. A stall that appears in the control but not in the comparison would point to the reader's influence.

**What X1 settles and what it doesn't.** If the track path keeps delivering where the presentation path stops, removing the presentation dependency is a promising smaller path. It doesn't show that inference or output would keep running (X3, X5). If the track path stops too, that is evidence for further runtime separation. Either way, the result covers one browser, one camera and one machine.

#### X1 results (Windows, 18 December 2026, UTC)

Classification: measured field results, derived from the report the owner copied from the page. Only derived statistics are recorded here; the report itself is not committed.

**Conditions.**
- Browser: Microsoft Edge 159 (Chromium 159), user agent reporting Windows NT 10.0. One camera and one machine. The camera model is not recorded.
- Revision: **unknown.** The operator's note was empty, so the report doesn't confirm that the page ran at the reviewed head. The other applications running (bridge, Warudo, OBS) are also **unknown.**
- Camera settings, identical in all five trials: requested 1280×720 at 30 fps; negotiated 640×360 at 30 fps, `resizeMode` `none`.
- Five trials, all `endedBy: completed`, with no error and no track termination. Four compare both paths; the fifth is the presentation-only control for the background tab. The presentation timeline was `capture-only` in every trial: every presentation frame had a `captureTime`, and every track frame had a timestamp.
- The hidden spans lasted longer than the suggested 40 s, and differed between trials. Rates below are computed over each trial's own measured spans, not over the planned durations.

**Delivery while hidden** (from `hiddenSpans`; the visible trial is its 40.0 s condition phase):

| Trial | Paths | Span | Presentation frames | Presentation longest silence | Track frames | Track rate | Track longest silence |
|---|---|---|---|---|---|---|---|
| Visible and active | both | 40.0 s visible | 602 | 96 ms | 602 | 15.0 fps | 81 ms |
| Background tab | both | 60.1 s hidden | 47 | 45.4 s | 897 | 14.9 fps | 209 ms |
| Minimized window | both | 74.8 s hidden | 0 | 74.8 s (whole span) | 1,121 | 15.0 fps | 208 ms |
| Covered window | both | 82.6 s hidden | 0 | 82.6 s (whole span) | 1,227 | 14.9 fps | 208 ms |
| Background tab, control | presentation only | 47.2 s hidden | 0 | 47.2 s (whole span) | not run | — | — |

**Continuous measured span** (before phase to trial end, warm-up excluded), longest silence per path:

| Trial | Presentation | Track |
|---|---|---|
| Visible and active | 130 ms | 128 ms |
| Background tab | 45.46 s | 209 ms |
| Minimized window | 74.83 s | 208 ms |
| Covered window | 82.60 s | 208 ms |
| Background tab, control | 47.26 s | — |

Each long presentation silence lies inside one condition phase; none crosses into the after phase.

**Confirmed observations.**
- **The track path kept delivering in every hidden condition**, at the same rate as when visible (14.9–15.0 fps, median interval 64 ms, p95 80 ms in every phase).
- **The presentation path stopped.** It delivered no frame for the whole hidden span of the minimized trial, the covered trial and the control. In the background-tab comparison trial it delivered 47 frames in three bursts of about one second each, the first 45.4 s after the page became hidden; otherwise it was silent.
- **A covered window was reported as hidden.** In the covered trial, `document.visibilityState` changed to `hidden` and back, so recovery was measured from visibility, not from "I'm back". All three hidden-condition trials and the control have visibility as their recovery basis.
- **On return, the presentation path resumed at once.** Its first frame came 0.2–0.3 ms after visibility returned in the comparison trials, and 13.8 ms after it in the control. The track path had kept delivering throughout, so it had nothing to resume: its next frame came 7.6–42 ms after visibility returned, within one frame interval.
- **The track path's large hidden-period gaps are in the source timestamps too.** While hidden, a few gaps of about 192–209 ms occurred; the median and p95 did not change. For the longest of them, the arrival and source maxima of the continuous measured span agree to within about 1 ms (209.1 and 208.1 ms in the background-tab trial, 207.9 and 208.1 ms minimized, 207.9 and 208.0 ms covered). The agreement doesn't hold for every summary: in the minimized trial's after phase, the longest arrival interval was 86.9 ms and the longest source interval 80.4 ms. Such gaps aren't specific to hiding: the background-tab trial's after phase, with the page visible, had one of 208 ms, which the presentation path saw at the same moment (204 ms). Otherwise the visible phases' longest track gap was 128 ms.
- **Almost nothing was discarded.** The processor reported one discarded frame in total, in the background-tab comparison trial, and none in the other three.
- **Delivery was about 15 fps on both paths in every visible phase**, although the negotiated frame rate was 30.

**Interpretation** (inferred, not measured).
- On this setup, camera acquisition doesn't depend on video presentation: the camera kept producing frames, and a reader that doesn't need the page to present video received them while the page was hidden. The presentation path's dependency on visibility, recorded in the earlier field observation, is reproduced here in all three hidden conditions.
- Removing the presentation dependency behind the frame-source boundary is therefore a promising smaller path, as "What X1 settles" anticipated. It doesn't show that inference, motion reconstruction, recording or VMC output would keep running while hidden. That needs X3 and X5, which are not authorized.
- Because the large hidden-period gaps also appear in the frames' own timestamps, they are mostly gaps in the frames the processor received, not delays in reading them. Matching maxima support this but don't prove it: X1 doesn't pair each arrival gap with its source interval, so some reader scheduling delay isn't excluded. Nor can X1 tell whether the camera skipped the missing frames or the browser dropped them before the processor.

**Unresolved.**
- **The background-tab bursts.** The control delivered nothing while hidden, and the comparison trial delivered 47 frames. That suggests the track reader might influence the presentation path, but it doesn't establish it:
  - the comparison's first burst came 45.4 s into the hidden span, and the control's hidden span ended at 47.2 s, so the control was barely long enough to show a burst at a similar time;
  - the minimized and covered trials also ran both readers, and their presentation paths delivered nothing for 74.8 s and 82.6 s;
  - what the operator did during the hidden span (for example, interacting with the tab strip) wasn't recorded, so operator activity isn't excluded.
- **Longer hidden spans.** The longest hidden span was 82.6 s. Whether the track path keeps delivering after a page has been hidden for several minutes is not measured.
- **The frame rate.** Why delivery was about 15 fps with 30 fps negotiated is unknown (for example, camera exposure in the lighting at the time). It was the same on both paths, so it doesn't affect the comparison.
- **The negotiated resolution.** 640×360 was negotiated where 1280×720 was requested. Why is unknown; the camera may have been in use by another application, which the empty note can't confirm or exclude.
- **The running revision and environment** are unknown, as above.

#### X5 experiment page (development-only)

Classification: implemented as a development-only page and a separate monitor process for experiment X5, which the owner authorized on its own after X1. It was run on the owner's hardware on 19 December 2026 (UTC, from the report's creation time); the results are in "X5 results" below. X2–X4, runtime selection, a production freshness detector, a recovery policy and any production integration remain unauthorized.

**Question.** In a hidden page, how reliably does a 250 ms timer run, with no WebSocket, with a connected but idle WebSocket, and with a connected WebSocket exchanging messages? Does that change once the page has been hidden for more than 5 minutes, where MDN describes Chrome's *intensive throttling* [MDN setTimeout]? MDN's Page Visibility page also says pages using WebSockets go unthrottled [MDN visibility]. X5 measures which description holds on the owner's setup.

**What runs.** No camera, no model, no VMC output. The page runs one timer and, depending on the condition, one WebSocket to a separate monitor process. It records times only.
- **Isolated serving.** The page is served from its own static build, by `npm run x5:serve`: `vite build --mode x5`, which in `vite.config.ts` builds `background-timer.html` alone into `dist-x5/`, then `vite preview --mode x5` on `http://localhost:4173`. The mode lives in the existing Vite configuration rather than a file of its own, because a second configuration file has no role in the naming convention. The development server (`npm run dev`) is not used for X5: its page loads Vite's development client, which keeps a WebSocket of its own open to the server (checked in Chromium: `ws://localhost:5173/?token=…`, opened before any trial). That connection would make every condition a socket condition and spoil the no-WebSocket control. A built page has no development client. `npm run dev` and the production build don't use the mode and are unchanged. The page reports how it was served (`static-build` or `development-server`), warns on screen when it is the development server, and the monitor refuses the development server's origin.
- **The timer:** a chained `setTimeout` of 250 ms. Each tick records its time and schedules the next from its own callback, so the chain's nesting count passes 5 after five ticks, one of MDN's conditions for intensive throttling. The delay isn't corrected for drift: each interval is one tick's real wait. Ticks do as little as possible (record a time; in the messages condition, send one small message), so the work done doesn't change the budget the browser grants. The page's progress display refreshes only while the page is visible, so while it is hidden the tick chain is its only repeating timer.
- **The conditions**, chosen by the operator and recorded as chosen:
  - `no-socket`: the timer alone;
  - `socket-idle`: a WebSocket to the monitor, opened before the trial and kept open. The page sends nothing after the opening greeting;
  - `socket-messages`: the same connection, with one message per tick to the monitor, which replies to each with an acknowledgement.
- **The hidden condition is the same in every trial:** the operator minimizes the browser window. X1 showed that minimizing makes the page report `hidden`, and it is the easiest action to repeat identically. Which way of hiding the page is not a variable in X5.
- **Equal hidden durations.** The planned hidden span is 8 minutes in every condition, enough to pass the 5-minute boundary and stay past it for about 3 minutes. The page can't tell the operator when to return while it is hidden: a throttled timer would be late, and sound would exempt the page from throttling [MDN setTimeout]. So before the operator minimizes, it shows the wall-clock time to restore the window, read from the taskbar clock. The report records each actual hidden span and their spread across trials. The planned durations are protocol settings, not acceptance thresholds.

**Trial sequence.**
1. **Connecting** (socket conditions only): the page opens the WebSocket to the monitor at `ws://127.0.0.1:39610` and greets it with the condition and the trial's id. If it can't connect, the trial fails with that message before anything is measured.
2. **Warm-up**, 5 s from the timer's first tick, excluded from every phase.
3. **Before**, 30 s with the page visible.
4. **Condition.** The page says **Now** and shows the restore time. The operator minimizes the window, restores it at that time, and presses "I'm back". The phase's boundaries are the operator's, as in X1.
5. **After**, 30 s with the page visible. The trial then stops the timer, ends the measured span and closes the connection at once. Nothing is requested over the measured connection: the monitor's records are read separately (see "Independent monitoring").

**Measurements** (the common measurement protocol, applied to timer ticks; there are no frames or source timestamps):
- per phase and over the continuous measured span: tick count, rate (per second to three decimals and per minute, so one tick a minute reads 0.017 per second, not 0), the distribution of intervals (median, p95, maximum, through the shared `distribution`), and silences (leading, trailing, the longest, and the five longest with the phases they overlap), using the silence definitions X1 uses;
- **per hidden span:** its duration, and the same tick summary for two windows, the first 5 minutes after the page became hidden and the rest. The split follows MDN's description; it is a way to report, not a threshold;
- **recovery:** from visibility returning (or "I'm back" if the page saw no change) to the first tick after it;
- **visibility and page lifecycle**, recorded by the page and kept apart from the operator's condition: every `visibilitychange`, and the `freeze` and `resume` events where the browser fires them. A frozen page runs no timer at all, which timer throttling alone doesn't explain;
- **connection state**, recorded by the page: when the socket opened, every `close` the page observed during the trial with its code, `error` events, and the largest `bufferedAmount` seen at a tick. The trial's own close at the end comes after the record is taken, so the report doesn't list it; the monitor's terminal shows it. A connection that drops during the trial doesn't end it: the timer is still the measurement, and the drop is a result;
- **sent and not sent** (messages condition): each tick records whether its message was handed to an open connection. A tick while the connection is closed sends nothing and is counted as not sent, never as a lost message;
- **acknowledgements** (messages condition): for sent ticks only, each round trip from the page sending it to the page receiving its acknowledgement, and the sent ticks never acknowledged, per phase and per hidden window. A long round trip while hidden means the page received messages late.

**Independent monitoring.** `scripts/background-timer-monitor.host.ts`, started with `npm run x5:monitor`, is a separate Node process. It doesn't import or change the VMC bridge, listens only on `127.0.0.1:39610`, accepts only the X5 page's origins (`http://localhost:4173` and `http://127.0.0.1:4173`), and never receives the page's clock. It timestamps everything on its own clock:
- when each connection opens and closes, with the close code;
- the trial's id and condition, from the page's greeting;
- in the messages condition, when each tick message arrives, with its sequence number.

**Evidence retention and retrieval.** The monitor keeps the record of every connection it has seen, completed, dropped or still open, in memory for as long as it runs. It serves them as one JSON document at `http://127.0.0.1:39610/records` (format `motionlab.x5-monitor-records`), on the same port but over plain HTTP, apart from any trial's WebSocket. So the evidence survives a page that froze, was discarded or lost its connection: nothing depends on the measured connection carrying it back. The page's "Copy report" reads that address after the trials, with a 3 s limit, and the report marks the records as unavailable when they can't be read; the address can also be opened in a browser tab. Records are not written to disk: closing the monitor discards them, so it stays open until the report is copied.

The page's results module finds a trial's record by its id: the page draws a random page id when it loads and numbers its trials, so ids are unique to the page and identify nothing else. A trial whose id is in no record is reported as `no-record` (the greeting never arrived, or the monitor was restarted); when the records couldn't be read, as `records-unavailable`. Within a record, ticks are aligned by sequence number only, never by clock. For each pair of consecutive ticks both sides saw, the module compares the monitor's interval with the page's. A monitor interval much longer than the page's means the message left the page, or reached the monitor, later than the timer fired. Ticks the page didn't send don't count as not received. The record's close time and code also cover the trial's own close at the end, which the page's record doesn't list.

**Terminal lines.** The monitor also prints connections, a summary per connection when it closes, and gaps longer than 2 s between tick messages. A gap line is printed when the gap ends, at the next tick message, not while the silence lasts: a page that is silent now prints nothing until it sends again. The terminal is for watching; the records are the evidence.

What the monitor can see depends on the condition:
- `no-socket`: nothing; by design there is no connection to observe;
- `socket-idle`: whether the connection stayed open, and when it closed;
- `socket-messages`: also the cadence at which the page's messages actually arrived.

**Lifecycle.** `BackgroundTimerRun` owns one trial: it opens the socket, runs the tick chain, sequences the phases, and releases everything.
- **When it ends:** when the after phase elapses, when the operator presses Stop, when the socket can't be opened, when the page is hidden for good (`pagehide`) and when the panel unmounts. Starting a trial while one runs is refused.
- **Release** is immediate and idempotent: the tick chain and phase timers stop, the socket is closed, and nothing measured is added after the trial's end time. Nothing waits on the monitor.

**Ownership.** Everything X5-specific lives apart from the production pipeline and the bridge:

| Responsibility | Owner |
|---|---|
| Message types between page and monitor, the monitor's port, its records document and their parsing | `diagnostics/background-timer-protocol.contracts.ts` |
| One trial's lifecycle: socket, tick chain, phases, release; reading the monitor's records over HTTP | `diagnostics/background-timer-run.logic.ts` |
| One trial's record: phases, ticks, visibility and lifecycle events, connection events, acknowledgements, the return | `diagnostics/background-timer-trial.logic.ts` |
| Summaries (per phase, continuous span, hidden windows, recovery, sent ticks, matching the monitor's record by trial id and aligning it) and the report | `diagnostics/background-timer-trial.results.ts`, with `diagnostics/distribution.logic.ts` and `diagnostics/delivery-silences.logic.ts` |
| Silence definitions shared with X1 | `diagnostics/delivery-silences.logic.ts`, moved out of X1's results without a change in behavior |
| The monitor's per-connection record, the ledger of every connection, terminal lines | `scripts/background-timer-monitor.logic.ts` |
| The monitor process: options, the loopback WebSocket and records server, origin checks | `scripts/background-timer-monitor.host.ts` |
| Controls, prompts, the restore time, trial ids, the serving mode, copying the report | `ui/background-timer-panel.build.tsx`, mounted by `background-timer.host.tsx` from `background-timer.html` |
| The isolated static build and its preview server | the `x5` mode of `vite.config.ts` (`npm run x5:serve`) |

**Report.** "Copy report" copies one JSON document with every trial since the page was opened: the plan, conditions, tick summaries, visibility and lifecycle events, connection events, acknowledgement round trips, the monitor's records matched to each trial, whether those records could be read, how the page was served, and the hidden-duration spread. It has offsets in milliseconds and no wall-clock times except its creation time in UTC. It contains no identifiers beyond the page-local random trial ids. The owner's Windows steps are in `README.md`, "Experiment X5: background timers".

**What X5 settles and what it doesn't.** It describes how the page's own scheduling behaves while hidden on one setup, with and without an open WebSocket, before and after 5 minutes hidden. That bears on any work kept in the page in O0 and O1, such as a page-local stall detector or the page's own output timing. It is diagnostic only. It isn't a freshness detector and sets no threshold. It says nothing about workers (X2, X3) or Electron (X4). It doesn't measure VMC output: the monitor isn't the bridge, and no pose is sent.

#### X5 results (Windows, 19 December 2026, UTC)

Classification: measured field results, derived from the report the owner copied from the page. Only derived statistics are recorded here; the report itself is not committed.

**Conditions.**
- Browser: Microsoft Edge 159 (Chromium 159), user agent reporting Windows NT 10.0. One machine.
- Serving: `static-build` (`npm run x5:serve`) in every trial, so the page had no development WebSocket. The monitor's records were read when the report was copied and held two connections, one per socket trial, with no unreadable message.
- Revision: **unconfirmed.** The note doesn't record it, so the report doesn't show that the page ran at the reviewed head (`fe306b6`).
- Environment, from the note: 16 browser tabs including the X5 page; the monitor and the page server running; Warudo, OBS and the VMC bridge not running. The note is one field per report, written once and copied at the end, so it describes the session, not each trial separately. Whether Edge's efficiency mode or sleeping tabs were on is **not recorded.**
- Four trials, all `endedBy: completed`, with no error: `no-socket` twice, then `socket-idle`, then `socket-messages`. The hidden condition was a minimized window in every trial. The page became hidden 5.7–7.8 s after the page said Now, and the operator pressed "I'm back" 1.0–1.8 s after visibility returned.

**Protocol deviations.** The planned hidden span was 8 minutes (480 s) in every condition. The actual spans were:

| Trial | Condition | Hidden span | Against the plan |
|---|---|---|---|
| 1 | `no-socket` | 1,420.1 s (23 min 40 s) | +940.1 s |
| 2 | `no-socket` | 743.2 s (12 min 23 s) | +263.2 s |
| 3 | `socket-idle` | 451.8 s (7 min 32 s) | −28.2 s |
| 4 | `socket-messages` | 457.1 s (7 min 37 s) | −22.9 s |

The spread is 968.3 s. Every span passed the 5-minute mark, so each trial has a complete first-five-minutes window and some time after it; those windows are compared directly. The later windows differ in length (1,120.1, 443.2, 151.8 and 157.1 s), so only their intervals are compared, not their tick counts. Trial 1 overran the plan by accident; trial 2 repeated the condition.

**The first five minutes hidden** (equal 300 s windows):

| Trial | Condition | Ticks | Median interval | Longest silence |
|---|---|---|---|---|
| 1 | `no-socket` | 63 | 999.3 ms | 60.00 s |
| 2 | `no-socket` | 64 | 1,000.3 ms | 60.01 s |
| 3 | `socket-idle` | 63 | 1,000.4 ms | 60.01 s |
| 4 | `socket-messages` | 64 | 1,000.6 ms | 60.01 s |

At the nominal 250 ms, 300 s holds 1,200 ticks; the trials delivered 5.3% of that. The visible phases ran at 3.83–3.87 ticks/s (median interval 258–264 ms, longest 271 ms), so against the visible rate it is about 5.5%.

**After the first five minutes** (unequal windows):

| Trial | Condition | Window | Ticks | Intervals (min–median–max) |
|---|---|---|---|---|
| 1 | `no-socket` | 1,120.1 s | 10 | 59.99–60.00–60.00 s, then a 539.08 s silence to the end of the span |
| 2 | `no-socket` | 443.2 s | 8 | 59.99–60.00–60.01 s |
| 3 | `socket-idle` | 151.8 s | 2 | one interval of 60.01 s |
| 4 | `socket-messages` | 157.1 s | 3 | 60.00–60.00–60.00 s |

**Confirmed observations.**
- **The same two-stage pattern in every trial and every condition.** After the page became hidden, the timer ticked about once a second (intervals from 985 ms) for 59.0–59.8 s. Then came one gap of 9.0–57.0 s, followed by ticks about once a minute (59.99–60.01 s apart) until the page became visible again or froze:

  | Trial | Last once-a-second tick, after hiding | Gap before the once-a-minute ticks | First once-a-minute tick, after hiding |
  |---|---|---|---|
  | 1 | 59.0 s | 42.0 s | 101.0 s |
  | 2 | 59.8 s | 10.0 s | 69.8 s |
  | 3 | 59.1 s | 57.0 s | 116.1 s |
  | 4 | 59.5 s | 9.0 s | 68.5 s |

- **The minute-long gaps began about one minute after hiding**, not at the 5-minute boundary where MDN places intensive throttling. Each first-five-minutes window holds three intervals of about 60 s after the transition gap.
- **Neither WebSocket condition changed the pattern.** The idle and active trials matched the two `no-socket` trials in tick count within the first five minutes (63 or 64 ticks) and in their later intervals. Individual ticks weren't compared across trials.
- **The connections stayed open.** In both socket trials, the page saw no close, no error and no interruption during the measured span. The monitor's record of each connection ends with the trial's own close (code 1000) when the trial ended. The idle connection carried nothing after the greeting (largest `bufferedAmount` 0 bytes); the active one's largest was 25 bytes.
- **Every message the timer produced arrived.** In the active trial, the page sent a message for all 329 measured ticks (none unsent). The monitor received all 329, and every one was acknowledged: 64 of 64 in the first five minutes hidden and 3 of 3 after them. Round trip from send to acknowledgement: median 0.4 ms, p95 1.7 ms, maximum 7.6 ms over the measured span; median 0.5 ms while hidden.
- **The monitor's clock agrees with the page's.** For consecutive ticks, the monitor's interval minus the page's interval was median 0, range −5.32 to +5.37 ms over the measured span, and −3.24 to +3.21 ms in the first five minutes hidden. The once-a-minute cadence therefore appears in when messages left the page, not only in when the page timestamped its ticks.
- **One freeze, in trial 1 only.** Edge fired `freeze` 900.0 s after the page became hidden, and `resume` when it was restored, 520.1 s later. The last tick before the freeze came 19.0 s before it. The longest silence of the trial, 539.08 s, runs from that tick to the first tick after the return: 19.0 s of once-a-minute waiting, then the freeze. No other trial recorded a lifecycle event; trial 2 was hidden for 743 s, and the socket trials for about 452–457 s.
- **Recovery was immediate.** The first tick after visibility returned came 8, 3, 3.4 and 4.2 ms after it. The after phases ran at 3.83–3.87 ticks/s, like the before phases.

**Interpretation** (inferred, not measured).
- On this setup, a page-side timer is not a reliable clock while the window is minimized: within about a minute it runs about once a minute, and after a longer time the page can be frozen and run nothing at all. An open WebSocket, idle or sending one message per tick, did not exempt the page. MDN's Page Visibility description of WebSocket pages as unthrottled did not hold for Edge 159 here.
- In the active trial the connection was not the limit: it delivered every message the timer produced, at once, in both directions. What limited the message rate was how often the timer ran.
- The early onset of minute-long gaps doesn't match MDN's Chrome description. X5 can't identify the cause. It may be an Edge policy, or a setting the note doesn't record, such as efficiency mode.
- These results bear on any page-side work that would need to run on a timer while hidden in O0 and O1, such as a stall detector or the page's own output cadence. They establish scheduling behavior only. They don't show whether inference, motion reconstruction, recording or VMC output keep running while hidden, and they don't measure camera delivery (X1 did, for hidden spans of at most 82.6 s).

**Not established.**
- **Freezing with a WebSocket open.** The socket trials were hidden for at most 457 s, and the only freeze came at 900 s. Their absence of freezing says nothing about longer hidden spans.
- **Freezing in general.** One freeze in one trial. Whether it always comes at 15 minutes, and under which conditions, isn't measured.
- **Messages the page didn't initiate.** Every message in the active trial was sent by a tick, and each acknowledgement followed one. Whether messages pushed to the page on the monitor's own schedule would arrive, or would run the page's code, while its timers are throttled is not tested.
- **Other hidden conditions, other browsers and other machines.** Only a minimized window, Edge 159 and one machine were tested.
- **The running revision and environment**, as above.

#### X2 experiment page (development-only)

Classification: designed and implemented as a development-only page for experiment X2, which the owner authorized on its own after X1 and X5. It has not been run on the owner's hardware, and no result exists yet. X3, X4, runtime selection and any production integration remain unauthorized.

**Question.** Can a dedicated worker receive camera frames, by path O2a and by path O2b (see "Options compared"), and does each keep delivering while the page is minimized, including for longer than X5's freeze at 15 minutes hidden?

**The two paths**, each feature-detected and run on its own:
- **O2a, worker-owned processor:** the page transfers a clone of the camera track to the path's worker, which creates a `MediaStreamTrackProcessor` from it and reads its frames.
- **O2b, transferred frame stream:** the page creates a `MediaStreamTrackProcessor` from a clone of the camera track and transfers the processor's readable stream to the path's worker, which reads it.

**What is known before running it** (documented and checked here, not on the owner's setup):
- MDN's compatibility data marks Chrome's `MediaStreamTrackProcessor` as partial: "Exposed on `Window` instead of `DedicatedWorker`" [BCD]. That data has no entry for transferring a `MediaStreamTrack`.
- In this repository's test browser (Chromium 158, headless, a synthetic camera), O2a was unavailable on both counts: transferring the track failed (`DataCloneError`: the track isn't a transferable type), and the worker had no `MediaStreamTrackProcessor`. O2b delivered frames to the worker.
- So O2a is expected to be unavailable in Edge on Windows too. That is an expectation, not a result: Edge 159 is a later version, and the page detects each part in the owner's browser.

**Independence.** Each path has its own clone of the track and its own worker. A path that is unavailable, fails or ends is recorded on that path, and the trial goes on with the others. Once startup has settled, the trial ends early, as `no-path-reading`, only when no selected path is still reading. The operator can also run one path alone, as a control: with both paths reading the same camera at once, one reader's presence might change the other's delivery, as X1 noted for its two readers. The control is conditional: run it only if both paths are available.

**Feature detection and startup**, step by step, each step recorded per path, before anything is measured. Cloning, constructing a processor, transferring and starting the reader are told apart, and a failed step is recorded with its reason and its error message:
- either path: `worker-unavailable` when the worker can't be created, or doesn't report ready within 5 s; `clone-failed` when cloning the camera track throws;
- O2a: `track-not-transferable` when transferring the clone fails; then, in the worker, `no-processor-in-worker` when it has no `MediaStreamTrackProcessor`, or `processor-construction-failed` when creating one on the transferred track throws;
- O2b: `no-processor-on-page` when the page has no `MediaStreamTrackProcessor`, `processor-construction-failed` when creating it on the page throws, `stream-not-transferable` when transferring its readable stream fails; then, in the worker, `reader-start-failed` when reading the transferred stream can't start;
- either path, after a successful transfer: `reader-not-started` when the worker reports neither that its reader started nor why not within 5 s. The run then tells that worker to finish, so it stops anything it may still start.

Every step is bounded, so startup settles within about 11 s (ready 5 s, clock check 1 s, reader start 5 s). A path is `reading` once its worker reports that its reader started (the stream is locked and the first read requested). `unavailable`, `stream-ended` and `failed` are final: a report that arrives after them, such as a late `reading`, is kept in the report as ignored and never reactivates the path. A path that becomes final while a startup step is waiting (for example a worker error during its clock check) goes no further: the run rechecks the path after each wait, and acquires and transfers nothing more for it, while the other path carries on.

**Frame ownership and cleanup.**
- The worker closes each `VideoFrame` as soon as its timestamp is read, before anything else. No frame leaves the worker, and nothing is drawn or kept. O2a reuses X1's track reader (`TrackFrameProbe`) inside the worker; O2b uses the same read loop on the transferred stream.
- The run owns every track on the page: the acquired track, the O2b clone and its processor. O2a's clone belongs to its worker once transferred: the worker's reader stops it.
- **Orderly release**, when the trial completes, is stopped, the camera ends or no path is reading. The run checks each ready worker's clock once more, then tells the worker to finish: the worker stops reading at once (cancelling its reader, and in O2a stopping its track), stops its heartbeat and sends back its record. The run waits at most 3 s for each record, then stops every page-owned track and terminates every worker, whether or not its record arrived. The page's tracks stop after the workers are told, so an O2b worker doesn't see its stream end before it knows the trial has ended. Nothing measured after the trial's end is used.
- **Teardown**, when the page fires `pagehide` (closing, reloading, navigating away, or entering the back-forward cache). Asynchronous work may never complete then, so nothing waits: the run stops every page track and terminates every worker at once, without asking for records, and the trial ends as `page-hidden`. A teardown during an orderly release interrupts it the same way. The workers' buffered measurements are lost, and so is everything the page held: a page the browser discards while it is hidden loses every trial it had not yet copied. Nothing is saved to storage, so the operator copies the report after each trial (`README.md`).
- **What happened, and when the page learned it.** The page's live status is what it had learned when the trial ended (`pageStatusAtEnd`); a worker's report can arrive late, for example while the page is frozen, and once the trial has ended it is kept as ignored and changes nothing live. A path's outcome is what happened within the trial, from the evidence, which says where it came from (`outcomeEvidence`):
  - a final status the page received stands (`page-status`);
  - for a path the page last saw reading, the worker's record decides (`worker-record`): if the worker stopped reading because its stream ended or failed before the trial's end, on its clock converted to the page's, that is the outcome; otherwise it read until the end;
  - without that record, nothing confirms that reading continued, so the outcome is `reading-unconfirmed`, not `read-until-end`.
- **Outcome and cleanup are reported apart.** A path's outcome is what happened to its reading: `read-until-end`, `stream-ended`, `failed`, `unavailable` with its reason, `reading-unconfirmed`, or `detecting-at-end` when the trial ended during its startup. Its cleanup is how its worker was released: `acknowledged` (its record arrived), `forced-after-timeout`, `forced-on-teardown`, `terminated-at-startup` (it never reported ready) or `no-worker`. Retrieving a record says nothing about the outcome: an unavailable path whose worker sent its (empty) record stays unavailable.
- A path's stream that ends while the acquired track is live is `stream-ended` for that path. The acquired track's `ended` event ends the trial as `camera-ended`. As in X1, only the track's state is evidence; the physical cause isn't inferred.

**Worker-side and page-side measurements stay apart.**
- **Worker side, measured in the worker and buffered there:** each frame's arrival time and `VideoFrame.timestamp`, and a heartbeat, a chained 1 s timer in the worker that records when it actually ran. In O2a, the processor's `discardedFrames` and `totalFrames` are read with each heartbeat, where the browser has them. The worker sends nothing per frame. While the trial runs it sends only a small progress count with each heartbeat, for the page's display. Its full record comes back once, when the trial ends. So the page's own scheduling can't delay or drop a worker-side timestamp: it can only delay the record's arrival.
- **Page side:** the phases, every `visibilitychange`, the page lifecycle's `freeze` and `resume` events, the operator's return, the negotiated camera settings, each path's detection and status changes, and for O2b the page-side processor's counters at each phase end.
- **Event time and receipt time.** A status the worker reports carries the time it happened on the worker's clock; the page also records when it received it. The two can be far apart if the page was frozen, so the report gives both (`workerOffsetMs` and `offsetMs`). The worker's reading boundaries (when its reader started and stopped) come from its record, on the worker's clock converted to the page's, and are labelled so.
- **What the heartbeat shows, and what it doesn't.** The heartbeat is itself a scheduled timer, and X5 showed that timers can be throttled while other work goes on. A beat shows that the worker's timer callback ran; a missing beat shows only that no callback was recorded, not that the worker was suspended. Read together with the frames:

  | Frames | Heartbeats | What it supports |
  |---|---|---|
  | continue | continue | both kinds of callback kept running |
  | continue | stop | the frame-reading code kept running while timer callbacks were missing |
  | stop | continue | heartbeat callbacks ran during the delivery interruption |
  | stop | stop | neither kind of callback was recorded; the cause is unknown |

  Comparing the longest frame gap with the longest heartbeat gap doesn't show whether they overlap, so the report lists, for each window it summarizes, the five longest frame gaps with the heartbeats recorded inside each, and the five longest heartbeat gaps with the frames recorded inside each. The report states these counts and draws no conclusion from them.
- **Clocks.** Each context timestamps with `performance.timeOrigin + performance.now()`. The page converts a worker's times with the difference between the two contexts' time origins. A clock check, a page-to-worker round trip at the trial's start and end, records how far a converted worker time lies from the midpoint of the round trip, and the round trip itself. It waits at most 1 s for the worker's answer; a missing answer is recorded as missing. A residual much larger than the round trip would mean the conversion can't be trusted. The report states it rather than correcting for it.

**Trial sequence.**
1. **Starting:** the camera is acquired, and each path is detected and started, with its clock checked, until every selected path has settled: reading, or a recorded unsuccessful startup. If none is reading then, the trial ends as `no-path-reading`.
2. **Warm-up**, 5 s from that moment, so the baseline never begins while a path is still starting. Starting and warm-up are excluded from every phase.
3. **Before**, 30 s with the page visible.
4. **Condition.** Two conditions:
   - `visible`: nothing changes, and the phase ends by itself after 60 s;
   - `minimized`: the page shows the time to restore the window, and the operator minimizes it, restores it at that time and presses "I'm back". The planned hidden span is **20 minutes**, longer than the 15 minutes after which X5's page froze, so a freeze can occur within the span. The page can't prompt the return itself, because its timers are throttled while it is hidden (X5).
5. **After**, 30 s with the page visible. Then the trial ends and releases everything.

The durations are protocol settings, not thresholds. A minimized window is the only hidden condition, as in X5: it is the easiest to repeat, and X1 showed it reports `hidden`.

**Measurements, per path** (the common measurement protocol):
- only for a path that read, and only over its reading interval (from its reader's start to its stop or the trial's end): a path that never read has no delivery to summarize, not a delivery stall, and a window the path read during only in part is marked `partial`, with the part it covers;
- per phase, over the continuous measured span (before phase to trial end, starting and warm-up excluded) and per hidden span: frame count and rate, arrival intervals and source intervals (`VideoFrame.timestamp`, only between consecutive frames that both have one), and silences as X1 defines them, through X1's window summary;
- **per hidden span, by time since hiding:** the same summary in four windows, from hiding to 1 minute, 1 to 5 minutes, 5 to 15 minutes, and after 15 minutes. The boundaries are where X5 saw minute-long timer gaps begin, where MDN places intensive throttling, and where X5's page froze. They are ways to report, not thresholds;
- the worker heartbeat in the same windows: beats, and the longest gap between them; and in the measured span, each hidden span and each of its windows, the longest frame gaps with the heartbeats inside them and the longest heartbeat gaps with the frames inside them;
- **recovery:** from visibility returning (or "I'm back" if the page saw no change) to the path's first frame after it, and to the worker's first heartbeat after it;
- the processor's counters, labelled with where they were read (the worker in O2a, the page in O2b);
- the clock checks.

**Per trial:** the condition, the paths selected and, for each, its detection, status changes (with ignored late reports), outcome, reading boundaries, cleanup and whether its record was received; the negotiated settings, without device identifiers (through `CameraFrameSource`'s shared reader); visibility changes and lifecycle events; the browser's user agent; how the page was served; and the operator's note.

**Serving.** The page is served from its own static build, like X5's: `npm run x2:serve` (the `x2` mode of `vite.config.ts`) builds `worker-delivery.html` and its worker alone into `dist-x2/`, then serves it on `http://localhost:4173`. The development server isn't needed for X2, and its client would add its own WebSocket and activity to the measured page. The report records the serving mode.

**Ownership.** Experiment-specific code lives apart from the production pipeline, which is unchanged.

| Responsibility | Owner |
|---|---|
| The read loop: reading a stream of frames, closing each at once, stopping, and saying when reading started | `diagnostics/frame-stream-reader.logic.ts`, moved out of X1's track reader without a change in behavior; the optional start callback was added for X2 and X1 doesn't use it |
| A processor on a track: feature detection, counters, owning the track | `diagnostics/track-frame-probe.logic.ts` (X1's, reused; in O2a it runs in the worker) |
| Window summaries of arrivals (rate, intervals, source intervals, silences) | `diagnostics/arrival-window.results.ts`, moved out of X1's results without a change in behavior |
| Messages between the page and a path's worker | `diagnostics/worker-delivery-protocol.contracts.ts` |
| The worker side of one path: detection in the worker, reading (reported only once its reader started), heartbeat, the buffered record | `diagnostics/worker-frame-session.logic.ts`, started by `diagnostics/worker-frame-reader.host.ts` in the worker |
| One trial's lifecycle: camera, workers, bounded startup, transfer, phases, orderly release and teardown, collecting the records | `diagnostics/worker-delivery-run.logic.ts` |
| One trial's page-side record | `diagnostics/worker-delivery-trial.logic.ts` |
| Summaries and the report | `diagnostics/worker-delivery-trial.results.ts`, with the shared window summary, silences and `distribution` |
| Controls, prompts, the restore time, copying the report | `ui/worker-delivery-panel.build.tsx`, mounted by `worker-delivery.host.tsx` from `worker-delivery.html` |
| The isolated static build | the `x2` mode of `vite.config.ts` (`npm run x2:serve`) |

**Report.** "Copy report" copies one JSON document with every trial since the page was opened. It has offsets in milliseconds and no wall-clock times except its creation time in UTC. It has no images, frames, landmarks or device identifiers. The owner's Windows steps are in `README.md`, "Experiment X2: worker acquisition".

**What X2 settles and what it doesn't.** It shows which worker acquisition path exists in the owner's browser, and whether frames keep reaching a worker while the page is minimized, for up to about 20 minutes. If O2b delivers, that shows that worker-side frame consumption continued under the tested conditions, not that acquisition is independent of the page's lifecycle: O2b's processor is created and owned by the page. A heartbeat gap alone doesn't show that a worker was suspended (see above). It doesn't show whether inference runs in a worker, or keeps running while hidden (X3). It sends nothing to VMC. A result covers one browser, one camera and one machine.

**Not authorized here:**
- runtime selection;
- experiments or implementation;
- changes to the frame contract, the provider, `PerceptionApp`, the bridge, the recorder or the clip format;
- a freshness detector or any change to what is sent during a stall;
- thresholds.

**Sources** (retrieved 17 December 2026). Two further sources are cited in review and were not retrieved here, so their statements are attributed to them: Chrome's developer documentation on transferring a processor's readable stream to a worker, and Chrome's Page Lifecycle documentation on freezing and discarding.
- [MDN rVFC]: MDN, "HTMLVideoElement: requestVideoFrameCallback() method".
- [MDN visibility]: MDN, "Page Visibility API", section "Policies in place to aid background page performance".
- [MDN setTimeout]: MDN, "Window: setTimeout() method", section "Timeouts in inactive tabs" (Chrome's throttling regimes).
- [BCD]: MDN browser-compat-data, `api/MediaStreamTrackProcessor.json`.
- [W3C transform]: W3C, "MediaStreamTrack Insertable Media Processing using Streams" (mediacapture-transform), editor's draft.
- [Electron visibility]: Electron, `BrowserWindow` documentation, "Page visibility".
- [Electron web-preferences]: Electron, `WebPreferences`, `backgroundThrottling`.
- [Electron utilityProcess]: Electron, `utilityProcess` documentation.
- [tasks-vision]: `@mediapipe/tasks-vision` 1.3.0 type declarations (`VisionTaskOptions.canvas`, `ImageSource = TexImageSource`).

### B. Recorder throughput (proposed questions)

1. **Reduced-workload baseline, collected as E8.** With Warudo and OBS closed (MotionLab's visibility was requested, not confirmed), the encoding stage returned to December's level (median 5.9 ms), and the recorder kept up at 15 frames per second. The computer had also been restarted, fewer tabs were open, and both the camera rate and the inference time were lower. So E8 doesn't isolate the cause, and it is no reason to replace the encoder.
2. **Workload comparisons, collected as E9–E11.** Warudo, OBS and both were added back one at a time, without restarting. The recorder kept up in all three, so workload alone didn't reproduce the slowdown (see "E9–E11: workload comparisons").
3. **Next, collected as it occurs, not simulated:** if the slowdown recurs during ordinary use, make a short recording and capture a system snapshot before restarting, and compare both with the healthy records. The procedure and its commands are kept in one place: [Performance troubleshooting](../README.md#performance-troubleshooting) in `README.md`.
4. **If encoding is slow again under a known condition,** measure where the encoding stage waits.

Changes to encoding fall into two architectural categories:

| Category | What changes | Status |
|---|---|---|
| Alternative per-frame JPEG implementations behind `FrameEncoder` | how each frame's copy is encoded: off the main thread, a different encoder implementation, or a desktop-native encoder. The output is the same one-JPEG-per-frame recording, so the clip format, replay and offline analysis are unaffected. | candidate directions for a later proposal, none chosen |
| Continuous video encoding with chunked storage | the recording representation (a stream, not frame files); frame ownership (the encoder keeps frames across calls, where `FrameEncoder` copies during the delivery call); backpressure (the encoder's queue next to the persistence slots); storage; and the replay and offline-analysis contracts (decoding, frame-exact access). It would be a clip-format version change under controlled evolution. | documented, deferred |

Changing the stored data (resolution, quality, format) is not a candidate without a separate decision.

**The live path stays independent.** E1–E7 show perception keeping its rate while the recorder fell behind. Any change keeps that separation.

### Performance baseline records (proposed structure)

Performance problems can be intermittent and can depend on the environment. So healthy and degraded conditions are both kept as baseline records, and a later occurrence can be compared with them instead of being reconstructed from conversations. A record describes conditions and results. It is not an acceptance threshold.

**Provenance of each value.** Every value in a record is marked with one of these:

| Mark | Meaning |
|---|---|
| *recorded* | written by MotionLab: the clip manifest, `raw-observations.jsonl`, or a benchmark report |
| *derived* | computed from recorded values (rates, medians) |
| *reported* | stated by the operator, not recorded by any system |
| *estimate* | reported, but approximate by the operator's own account |
| *unknown* | not available. Stated as unknown, never reconstructed from assumptions |

**Four categories.** Measurements come from the existing manifest and benchmark report. This structure adds no new measurement mechanism.

| Category | Fields | Where a value comes from today |
|---|---|---|
| 1. System environment | hardware, operating system, browser and version, uptime, CPU, GPU and memory load | reported, or unknown. Nothing is recorded automatically |
| 2. Application workload | browser tab count, other applications running (Warudo, OBS, and whether OBS is recording or streaming), MotionLab's visibility, whether the VMC bridge runs | reported |
| 3. MotionLab configuration and provenance | MotionLab revision; provider, model, model hash and verification, runtime version, delegate, face blendshapes; source kind and resolution; timestamp basis; JPEG quality, clip version, persistence slots, outstanding frames | recorded in the manifest, except the MotionLab revision, which the clip doesn't record. The negotiated camera settings are recorded by the perception benchmark report, not by the clip |
| 4. Performance results | camera, perceived and saved rates; source misses, recorder skips, peak pending frames; inference time; recorder stage timings (`encodeMs` and the others, with the meanings in "Recorder: ownership of a recording"); delivery stops; recording status and errors | recorded per frame, and derived |

**Current records:**

| Field | E1–E7 (degraded; E6 shown where clips differ) | E8 (healthy, reduced workload) | E9, E11, E10 (healthy; with Warudo / both / with OBS) |
|---|---|---|---|
| Date (manifest, UTC) | 14 December 2026 *(recorded)* | 15 December 2026 *(recorded)* | 17 December 2026 *(recorded)* |
| Hardware, operating system, browser version | the owner's Windows streaming setup *(reported)*; details *unknown* | the same *(reported)*; details *unknown* | the same *(reported)*; details *unknown* |
| Uptime | about three days; about 71–72 h at shutdown *(estimate)* | recently restarted *(reported)*; duration *unknown* | 2 h 40 min at the snapshot after the tests *(reported, operator-run system query)*; about 2 h 30 min during the recordings *(derived)* |
| CPU, GPU and memory load | *unknown* | *unknown* | CPU and GPU *unknown*; 10.4 of 31.1 GiB free after the tests *(reported, operator-run system query)* |
| Browser tabs | 16–18 *(estimate)* | 13 *(reported)* | 18 at the snapshot after the tests *(reported)*; during the recordings not reported separately |
| Warudo, OBS | running *(reported)*; OBS recording state *unknown* | closed *(reported)* | per test, as named *(reported)*; OBS recording requested, not confirmed |
| MotionLab visibility | E6 visible throughout; E7 varied *(reported)* | visible throughout was requested, not confirmed; no delivery stops *(derived)* | visible throughout was requested, not confirmed; no delivery stops *(derived)* |
| VMC bridge | *unknown* (the session was a Warudo test) | *unknown*: not starting it was requested, not confirmed | *unknown*: running with Warudo was requested, not confirmed |
| MotionLab revision | *unknown*: the session tested #57's filter sets, so #57 or later | *unknown*: pulling `main` was requested, not confirmed; the clip doesn't record it | *unknown*: pulling `main` was requested, not confirmed; the clips don't record it |
| Configuration | December configuration *(recorded)* | the same *(recorded)* | the same *(recorded)* |
| Camera rate | 24–30 per s (E6 24.7) *(derived)* | 15.1 per s *(derived)* | 14.9 per s each *(derived)* |
| Saved rate | 2.6–6.6 per s (E6 3.8) *(derived)* | 15.0 per s *(derived)* | 14.4 / 13.6 / 14.9 per s *(derived)* |
| Recorder skips; source misses | E6 264; 196 *(recorded)* | 0; 1 *(recorded)* | 0; 19 / 52 / 0 *(recorded)* |
| Peak pending frames | 20 of 20 *(recorded)* | 3 of 20 *(recorded)* | 4 / 4 / 3 of 20 *(recorded)* |
| Inference median | 52–59 ms (E6 58 ms) *(derived)* | 33 ms *(derived)* | 42 / 45 / 35 ms *(derived)* |
| Encoding stage median | bimodal: 79–90 ms in three clips, 1,158–1,208 ms in four (E6 1,184 ms) *(derived)* | 5.9 ms *(derived)* | 7.2 / 8.0 / 5.1 ms *(derived)* |
| Delivery stops | two in E7 (14.9 s, 9.6 s) *(derived)* | none; largest interval between saved frames 144 ms *(derived)* | none; largest arrival gap 217 / 201 / 267 ms *(derived)* |
| Status | complete, except E3 and E4: partial (`InvalidStateError` on `close-image`) *(recorded)* | complete *(recorded)* | complete *(recorded)* |

**Where the records live (recommendation, not done here).** As records accumulate, they would make `docs/ARCHITECTURE.md` unnecessarily large. A dedicated performance evidence document would hold:
- the records;
- the field observations they summarize.

`docs/ARCHITECTURE.md` would keep:
- the ownership boundaries;
- the measurement semantics;
- the adopted decisions.

The split belongs to the open decision D4 in `docs/conventions/motionlab-files.inventory.md`, which already lists `field-observations.note.md` as a candidate. The file's name and role are reviewed there. Until then, the records stay in this section.

This proposal adds no automated environment collection, no new schema, no registry and no change to the clip manifest. Recording the MotionLab revision in the clip would be a clip-format addition, which needs its own decision.

### C. Storage reliability

`InvalidStateError` on `close-image` is tracked by its own occurrences. Recovery behaves as designed: the committed frames stay replayable. No investigation is proposed until A and B are done, unless it starts costing material.

### D. Formal filter validation

Formal filter validation needs suitable independent recordings under the D6 protocol. Each recording needs enough temporal coverage for the analysis: recorder throughput comparable to the December baseline, with the page visible while recording, as the owner judges.

E8 shows that coverage like that is obtainable under reduced workload. Whether a condition is suitable for validation recordings is the owner's judgment, not a threshold. Validation doesn't wait for investigation A to finish or for a runtime migration. If B makes recordings suitable under conditions that avoid the known visibility limitation, validation can proceed while A continues. D6 stands as adopted, and there are still no production acceptance thresholds.

### What this proposal does not do

This proposal does not authorize:
- implementation;
- runtime or host selection;
- repository restructuring;
- clip-format changes;
- changes to the hold policy, the filter, or what is submitted to the receiver;
- discontinuity abstractions or new recovery policies;
- performance or acceptance thresholds;
- production filter defaults;
- filter parameter work.

The exploratory clips E1–E11 stay exploratory. None is a D6 validation recording.

## Deferred on purpose

- Generalized skeletal reconstruction, smoothing, avatar calibration and fusion: each with its first concrete consumer. Shared math lives in `motion/math/` only where it already has a consumer.
- Web Worker inference: after measuring responsiveness on real hardware. On its own it would not fix the visibility limitation below, because camera frames are still delivered through the page.
- Desktop runtime: Electron is the preferred direction, after physical validation and perception benchmarking. The React interface stays. The goal is that tracking, VMC output, MCP and other integrations keep running when the interface is hidden. Electron does not provide that by itself: the tracking loop must not depend on page visibility (background throttling disabled, or tracking moved out of the renderer). The Node bridge stays until a desktop runtime replaces it. The existing boundaries (`PerceptionApp` as the one set of operations, a UI-free `bridge/`) keep this a move, not a rewrite.
- Provider registry and multi-provider scheduling: with the second provider.
- Reliability scoring beyond raw measurements: once there is tracking evidence to base it on.

## Known technical debt (non-blocking)

- **Timeline bunching:** when camera capture time returns after a gap, timestamps can bunch together (`capture/cameraFrameSource.ts`).
- **Stale error after cancelling a recording:** a cancelled recording start can leave an earlier error message showing.
- **Replay cancellation settle:** the `replayClip` failure path calls `settleCancelledStart` even when cancellation happened while selecting, so in a narrow race it can settle a newer source that is stopping. The fix is to settle only if this operation reached "starting".
- **No live stall detection:** if inference or the camera stalls while the source still counts as running, no hold expires (the policy is evaluated per frame) and MotionLab submits no new pose messages. In the hidden-page test below, the receiver kept the last pose; that is the receiver's behavior, not guaranteed by MotionLab. Measured stall lengths: see the exploratory recordings of December 2026 (E7).
- **Tracking stops when the browser page is hidden (confirmed on hardware).** Minimizing the browser, covering it with a fullscreen application, or switching tabs stopped finger output; the bridge relay count stopped rising with no errors, and the fingers jumped to a new pose when the page became visible again. Likely mechanism: the browser stops presenting video frames to a hidden or covered page, so `requestVideoFrameCallback` (`capture/cameraFrameSource.ts`) stops firing. With no frames, the hold never expires (see stall detection above) and MotionLab submits no new pose messages; in this test, the receiver kept the last pose. Acceptable for development with the window visible; not for streaming. Addressed by the desktop runtime direction.
- **Knuckle spread hidden at full curl:** with a zero-twist knuckle, sideways spread at the knuckle is invisible in the first finger bone at high flexion and shows up as hinge residual at the next joints. A synthetic check built with an anatomical spread-then-curl knuckle gave about 8° of residual at 10° spread and 80° curl, and 20° at 20° spread and 90° curl. That shows the solver causes some residual. It is not an upper bound, so observed residuals can't yet be split between the solver and the landmarks. Not yet a committed test.
- **No anatomical plausibility check:** valid geometry can still be an implausible hand (extreme hyperextension or sideways bend). `hingeResidual` measures fit; joint limits and reliability scoring wait for real recordings.
- **Hand chirality** is derived from MediaPipe's documented axes. Preliminary real-world check: closed fists showed predominantly positive flexion on both hands, on screen and in Warudo. Still to confirm on recordings across palm orientations: a fist must show positive flexion; negative (hyperextension) would mean the palmar sign is inverted.

## Open questions (don't block anything)

- What exactly Warudo does with a hand MotionLab stops sending (keep the last pose, fall back to another source, return to neutral), and how long it takes. First test: release appeared to work; not yet measured.
- Whether Warudo ignores VMC bone positions for fingers, as normalized-humanoid receivers usually do (MotionLab sends zero).
- Which Warudo integration (if any) can supply avatar dimensions and skeleton measurements for retargeting ratios.
- How well the fixed thumb rest direction matches common VRM avatars before calibration exists.
- Which MediaPipe providers perform best on the target hardware.
- How repeatable replay is across GPU environments (CPU delegate is the baseline).
- Whether SlimeVR's solved skeleton is enough for fusion or per-tracker data is needed.
- Whether modifying MediaPipe graphs ever pays for its maintenance.
- Redistribution licensing of each model asset (check each `.task` file's model card).
