# MotionLab file inventory for the Calculogic conventions

**Step 2 of the validator adoption plan** (see `docs/ARCHITECTURE.md`, "Conventions and the Calculogic Validator").

**Snapshot:** first written at MotionLab `main` `32c825e` with the validator pinned at `65b0394`. Reconciled with the validator pinned at `bee8c3a` (MotionLab PR #8), whose role definitions clarify `logic`, `results`, `host`, `wiring` and `contracts`, and which formally governs and refines the existing agnostic core meanings. The [Reconciliation at `bee8c3a`](#reconciliation-at-bee8c3a) section lists what changed and why.

**Content classification:** Informative. Every candidate role and filename below is a Draft-Assumption (validator `DocumentContentClassificationConvention-V1`) to be reviewed, not a decision. This document renames nothing and changes no runtime code. Renames happen module by module, starting with the `motion/math/` pilot, and only after this inventory is reviewed.

This file is itself new, so it is named by the convention: `inventory` is a documented active role ("state-oriented documentation of a bounded set of existing artifacts … and its migration, classification, or cleanup status").

## How to read this

Five questions are kept apart, because a file can pass one and fail another:

| Question | Where it is answered | Judged by |
|---|---|---|
| **Naming grammar compliance**: does the filename parse as `<kebab-semantic-name>.<role>.<ext>`? | the validator's outcome per file (the summary below; every authored source file is a legacy exception today) | the validator, mechanically |
| **Semantic role correctness**: is the candidate role the file's actual primary responsibility? | *Candidate role*, *Classification rationale* | review against the role's meaning in `FileNamingMasterList-V1_1.md`, Role Semantics Definitions |
| **Ownership and structural placement**: is the file in the right module, and does that module own it? | *Ownership area*, [Placement findings](#placement-findings) | review against `docs/ARCHITECTURE.md` |
| **Decomposition opportunities**: does the file hold more than one primary responsibility? | [Decomposition opportunities](#decomposition-opportunities), never folded into a rename | review; acted on only when the file is next substantially edited |
| **Unresolved convention vocabulary**: does the convention have a role that fits at all? | [Open vocabulary questions](#open-vocabulary-questions) (V1–V11, three now resolved), referenced from *Unresolved concerns* | the validator repository, not MotionLab |

**Role status used in this document:**
- **documented**: has an entry in Role Semantics Definitions (`build`, `build-style`, `logic`, `knowledge`, `results`, `results-style`, `host`, `wiring`, `contracts`, and the documentation roles). Classifications here follow those entries as they stand at the pinned validator revision, including their boundary notes.
- **provisional**: documented as not finalized (`cli`, `boundary`, `ids`, `catalog`, `provider`, `anchor`).
- **lane**: listed only under "Planned role lanes" or "Optional / Future Roles" (`types`, `schema`, `client`, `transport`, `storage`, `mapper`, `mock`, `fixture`, `config`, `adapter`, …).

The Builtin registry admits most lane roles at runtime, so a file named with one would be reported canonical. That is a legacy exception to the eligibility gate, not evidence that the role's meaning is settled. **Candidates here use documented roles only.** Lane roles appear only as open alternatives.

**Confidence**, after the candidate role:
- **clear**: the role's definition names this responsibility.
- **probable**: it fits, with a stated alternative.
- **open**: depends on a vocabulary question.

**Semantic names:**
- Candidates are kebab-case nouns that name the target. Verb-first names (`solveHandPose`) become the noun of what the file owns (`hand-pose-solver`).
- Folder context is not repeated unless the name would otherwise be generic (Rule 4); how much folder context to repeat is V6.
- Tests keep their subject's semantic name and role: `quaternion.logic.ts` → `quaternion.logic.test.ts`, as the validator's own tests do (V5).

## Summary

| | Files |
|---|---|
| Authored source files (`src/`, `bridge/`, `scripts/`), excluding tests and `.d.ts` | 60 |
| — candidate `logic` (2 already migrated by the pilot) | 25 |
| — candidate `contracts` | 11 |
| — candidate `results` | 6 |
| — candidate `knowledge` | 3 |
| — candidate `build` / `build-style` | 3 / 1 |
| — candidate `host` | 5 |
| — candidate `wiring` | 2 |
| — no candidate yet (test support, V5) | 4 |
| Tests (allowed special case; follow their subject) | 20 |
| Framework-, tool- or ecosystem-required names (keep) | `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.bridge.json`, `vite.config.ts`, `index.html`, `README.md` (×2), `AGENTS.md`, `CLAUDE.md`, `.gitignore`, both `.d.ts` files |
| Not reportable by the validator | `index.html`, eight `.svg` diagrams |
| Generated, not authored (outside this inventory) | `public/mediapipe-wasm/*` (written by `npm run sync-wasm`; see the generated-files finding in ARCHITECTURE.md) |

Of the 25 `logic` candidates, 13 are clear (2 of them now migrated), 5 probable and 7 open. At the first snapshot only 1 of 26 was clear, because V1 (pure computation) and V2 (stateful runtime components) were unresolved. The clarified `logic`, `host` and `wiring` entries settle both (see [Reconciliation](#reconciliation-at-bee8c3a)). The 7 open candidates depend on V3 (external protocols and library boundaries) or V10 (command-line configuration), which remain open.

## Inventory

### `src/motion/math/` (pilot, migrated)

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `src/motion/math/vector3.logic.ts` (was `vec3.ts`) | 3D vector | Immutable vector type and pure vector operations | motion: shared math | `logic` (migrated) | `vector3.logic.ts` (canonical) | Pure computation; `logic` names calculations and transformations, and its boundary note says purity does not decide the role | The `Vec3` type lives with its operations (V4); `vector3` spells out the abbreviation (V6) |
| `src/motion/math/quaternion.logic.ts` (was `quat.ts`) | quaternion | Quaternion type and operations; also 3×3 matrix type and conversions | motion: shared math | `logic` (migrated) | `quaternion.logic.ts` (canonical) | As above | Matrix operations are a second target (decomposition D5) |

### `src/motion/hand/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `anatomy/handAnatomy.ts` | hand anatomy representation | The `HandAnatomy` representation (palm frame, finger chains), anatomical axes, degeneracy vocabulary | motion: hand anatomy | `contracts` (probable) | `hand-anatomy.contracts.ts` | Agreement between reconstruction, solver and diagnostics; shared vocabulary (`FingerName`, degeneracy) | V4 (`types`); `describeDegeneracy` is display text (D6) |
| `anatomy/handLandmarkTopology.ts` | hand-21 anatomical index layout | Static index layout of the 21-point hand schema | motion: hand anatomy | `knowledge` (clear) | `hand-landmark-topology.knowledge.ts` | Static reference data, named in `knowledge`'s definition | Second owner of `mediapipe.hand-21` knowledge (P3) |
| `anatomy/reconstructHandAnatomy.ts` | hand anatomy reconstruction | Hand observation → `HandAnatomy`, with degeneracy thresholds | motion: hand anatomy | `logic` (clear) | `hand-anatomy-reconstruction.logic.ts` | Computation over one observation | Thresholds could be `settings` (lane) |
| `solvers/solveHandPose.ts` | hand pose solver | `HandAnatomy` → joint rotations (zero-twist baseline), default assumptions | motion: hand solvers | `logic` (clear) | `hand-pose-solver.logic.ts` | Computation; alternative solvers will be siblings | Verb → noun naming (V6) |
| `solvers/solvedHandPose.ts` | solved hand pose representation | The `SolvedHandPose` representation and joint vocabulary | motion: hand solvers | `contracts` (probable) | `solved-hand-pose.contracts.ts` | Agreement between every solver and its consumers (hold policy, retargeting, diagnostics) | V4; placement inside `solvers/` (P2) |
| `tracking/handTracking.ts` | hand evaluation | Tracking status vocabulary; per-frame observed → solved / degenerate / missing | motion: hand tracking | `logic` (probable) | `hand-evaluation.logic.ts` | Behavior is the larger part; the status vocabulary is shared | Vocabulary vs evaluation (D7) |
| `tracking/handHoldPolicy.ts` | hand hold policy | Stateful hold / release decision per hand; `HandOutput` type | motion: hand tracking | `logic` (clear) | `hand-hold-policy.logic.ts` | State transitions over time, named in `logic`'s definition | `HandOutput` is consumed by integrations (D8) |

### `src/motion/retargeting/unityHumanoid/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `fingerBones.ts` | Unity finger bones | Unity humanoid finger bone names and the set of them | motion: retargeting | `knowledge` (clear) | `unity-finger-bones.knowledge.ts` | Static map of a target skeleton's names | Folder name casing (V7) |
| `retargetHand.ts` | Unity hand retargeting | Solved pose → Unity normalized humanoid rotations; axis-change matrices; `RetargetedPose` | motion: retargeting | `logic` (probable) | `unity-hand-retargeting.logic.ts` | Coordinate transform computation | `RetargetedPose` is a representation (V4) |

### `src/perception/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `observations/landmarkObservations.ts` | landmark observations | The `LandmarkObservation` representation and provenance (draft contract) | perception: contracts | `contracts` (clear) | `landmark-observations.contracts.ts` | Versioned cross-module agreement between providers and every consumer | none |
| `observations/landmarkSchemas.ts` | landmark schemas | Point names and connections per landmark schema | perception: contracts | `knowledge` (probable) | `landmark-schemas.knowledge.ts` | Static reference data; the word "schema" here is anatomical, not a data-structure `schema` | V4 naming collision with the `schema` lane |
| `perceptionProvider.ts` | perception provider | Provider interface and capability vocabulary | perception: contracts | `contracts` (clear) | `perception-provider.contracts.ts` | Agreement between the pipeline and every provider | `provider` stays a semantic word, as the master list advises for that provisional role |
| `landmarkMeasurements.ts` | landmark measurements | Calculated measurements (in-frame, displacement) with per-key history | perception: measurements | `logic` (clear) | `landmark-measurements.logic.ts` | Stateful computation; statefulness does not decide the role | none |
| `providers/mediapipe/holistic/holisticProvider.ts` | holistic provider | MediaPipe Holistic landmarker lifecycle and inference behind `PerceptionProvider` | perception: MediaPipe provider | `logic` (open) | `holistic-provider.logic.ts` | Owns runtime behavior of an external library | V3 (`adapter`) |
| `providers/mediapipe/holistic/holisticSourceOutput.ts` | holistic source output | Source format identifier and the recorded form of a raw result | perception: MediaPipe provider | `contracts` (probable) | `holistic-source-output.contracts.ts` | The format id is persisted in clips: an agreement with replay | none |
| `providers/mediapipe/holistic/normalizeHolisticOutput.ts` | holistic output normalization | Raw MediaPipe result → `LandmarkObservation`s | perception: MediaPipe provider | `contracts` (open) | `holistic-output-normalization.contracts.ts` | `contracts` names normalization into known shapes | V3: a boundary translation, the `adapter` lane's stated purpose |
| `providers/mediapipe/modelAsset.ts` | model asset | Model download and hash verification policy | perception: MediaPipe provider | `logic` (clear) | `model-asset.logic.ts` | Behavior and decision-making with a verification outcome | none |
| `providers/mediapipe/visionRuntime.ts` | MediaPipe vision runtime | One shared, lazily loaded WebAssembly fileset | perception: MediaPipe provider | `wiring` (probable) | `mediapipe-vision-runtime.wiring.ts` | Shared integration setup that removes repetition | none |

### `src/capture/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `capturedFrame.ts` | captured frame | Frame, timing and timestamp-basis types; the `FrameSource` interface | capture: contracts | `contracts` (clear) | `captured-frame.contracts.ts` | Lifetime and timing agreement between sources and consumers | Frame and source are two targets (D9) |
| `cameraFrameSource.ts` | camera frame source | Camera lifecycle and per-frame delivery (`getUserMedia`, video frame callbacks) | capture: camera | `logic` (probable) | `camera-frame-source.logic.ts` | Stateful lifecycle behavior | `browserCameraMedia` binds a browser API (V3) |

### `src/application/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `perceptionApp.ts` | perception app | Commands and their preconditions, state transitions, coordination of source, pipeline, recorder and VMC output | application | `logic` (probable) | `perception-app.logic.ts` | Command behavior and state transitions dominate | It also constructs its parts and `browserDependencies` chooses them, which is `host` composition (D1) |
| `perceptionPipeline.ts` | perception pipeline | Per-frame flow: source → provider → measurements → listeners; stats | application | `logic` (clear) | `perception-pipeline.logic.ts` | Sequencing behavior per frame is `logic`'s local behavior orchestration, not `host` coordination of a unit's parts | none |
| `handMotionStage.ts` | hand motion stage | Per-frame hand evaluation, then hold policy, as an image-free snapshot | application | `logic` (clear) | `hand-motion-stage.logic.ts` | Stateful per-frame stage | Placement (P1) |
| `appState.ts` | app state | Low-frequency state shape read by the UI (and later MCP) | application | `contracts` (probable) | `app-state.contracts.ts` | Shared vocabulary between the app, the UI and future MCP tools | V4 (`types`) |
| `stateStore.ts` | state store | Generic subscribe/update store | application | `logic` (probable) | `state-store.logic.ts` | Small reusable behavior | Generic target (Rule 4); placement (P5) |

### `src/recording/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `clipFormat.ts` | clip format | Clip format id and version, manifest and timing shapes, file layout | recording: contracts | `contracts` (clear) | `clip-format.contracts.ts` | Versioned persisted payload, named in `contracts`' definition | none |
| `validateClipManifest.ts` | clip manifest validation | Guards an untrusted manifest against the format | recording: contracts | `contracts` (clear) | `clip-manifest-validation.contracts.ts` | Shape guard at a persistence boundary; `logic` explicitly excludes it | none |
| `clipRecorder.ts` | clip recorder | Write queue, per-stage timing, commit accounting, failure model, manifest assembly | recording | `logic` (clear) | `clip-recorder.logic.ts` | Stateful behavior | D2 |
| `clipReplaySource.ts` | clip replay source | Replays a recorded clip as a `FrameSource` | recording | `logic` (clear) | `clip-replay-source.logic.ts` | Stateful lifecycle behavior | Placement next to camera sources (P4) |
| `clipStorage.ts` | clip storage | File System Access helpers: pick a directory, read and write paths | recording | `logic` (open) | `clip-storage.logic.ts` | Thin binding to a browser API | V3 (`storage`, `adapter` lanes) |
| `frameEncoder.ts` | JPEG frame encoder | Frame → JPEG encoder factory | recording | `logic` (clear) | `jpeg-frame-encoder.logic.ts` | Computation via a browser API | none |
| `fileSystemAccess.d.ts` | — | Ambient types for the File System Access API | recording | keep | `fileSystemAccess.d.ts` | Allowed special case (ambient declaration) | none |

### `src/integrations/vmc/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `bridgeProtocol.ts` | bridge protocol | Browser ↔ bridge message version, shape, limits and validation | integrations: VMC (shared with `bridge/`) | `contracts` (clear) | `bridge-protocol.contracts.ts` | Versioned agreement between two processes, with its guards | Shared-module placement (P6) |
| `handPoseMessage.ts` | hand pose bridge message | Hand outputs → one retargeted bridge message | integrations: VMC | `logic` (open) | `hand-pose-bridge-message.logic.ts` | Mapping step between domain output and protocol | V3 (`mapper` lane) |
| `osc.ts` | OSC encoding | OSC 1.0 message and bundle binary encoding | integrations: VMC (shared with `bridge/`) | `logic` (open) | `osc-encoding.logic.ts` | Encodes an external wire format | V3: implements an external agreement; V6 (abbreviation) |
| `vmcMessages.ts` | VMC messages | VMC addresses, bone messages and bundling | integrations: VMC (shared with `bridge/`) | `logic` (open) | `vmc-messages.logic.ts` | Builds messages of an external protocol | V3, as `osc.ts` |
| `vmcBridgeClient.ts` | VMC bridge client | WebSocket connection, status, backpressure | integrations: VMC | `logic` (open) | `vmc-bridge-client.logic.ts` | Stateful connection behavior | V3 (`client`, `transport` lanes) |

### `src/diagnostics/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `handInspection.ts` | hand inspection | Hand motion snapshot → rows for the inspector | diagnostics | `results` (clear) | `hand-inspection.results.ts` | Organizes derived values into consumer-ready readouts | none: `results` now names readouts consumed without being displayed, so future MCP consumers keep the role |
| `landmarkInspection.ts` | landmark inspection | Pipeline snapshot → observation sections and rows | diagnostics | `results` (clear) | `landmark-inspection.results.ts` | As above | none |
| `vmcOutputStatus.ts` | VMC output status | Bridge state → status text | diagnostics | `results` (clear) | `vmc-output-status.results.ts` | As above | none |
| `drawObservations.ts` | observation overlay | Draws landmarks and connections onto a canvas | diagnostics | `results` (clear) | `observation-overlay.results.ts` | Presents readouts through an output surface; `results` names overlays, and imperative drawing does not make a file `logic` | Its colors and opacity rules are `presentation` treatment (`results-style`), inline today; minor |

### `src/ui/` and the browser entry

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `src/ui/App.tsx` | app shell | Places the control bar, viewers, inspector and status line | UI | `host` (clear) | `app-shell.host.tsx` | Placement of sibling sections, `host`'s first use case | `App` is generic; `app-shell` names the unit |
| `src/ui/ControlBar.tsx` | control bar | Source, recording and output controls | UI | `build` (clear) | `control-bar.build.tsx` | One section's structure; handlers only call app commands | none |
| `src/ui/InspectorPanel.tsx` | inspector panel | Inspector tabs, frozen sampling, landmark section tables and raw output | UI | `build` (open) | `inspector-panel.build.tsx` | The tabs are one section's structure | Mixed: the section tables and raw output present readouts (`results`); decomposition D11, not a whole reclassification |
| `src/ui/LandmarkViewer.tsx` | landmark viewer | Canvas viewer: copies each delivered frame, redraws on animation frames | UI | `build` (open) | `landmark-viewer.build.tsx` | One section; drawing is delegated to `results` | Mixed: frame retention and the redraw loop are behavior (`logic`); decomposition D12 |
| `src/ui/HandMotionView.tsx` | hand motion view | Hand inspection display: per-hand state and joint table | UI | `results` (clear) | `hand-motion-view.results.tsx` | Presents readouts prepared by `handInspection`; emitting JSX does not make a file `build` | none |
| `src/ui/StatusLine.tsx` | status line | Source, model, frame, recording, VMC and error readouts | UI | `results` (probable) | `status-line.results.tsx` | Presents derived status readouts | Its Dismiss button calls an app command; minor |
| `src/ui/appContext.ts` | app context | React context and hooks connecting components to `PerceptionApp` | UI | `wiring` (clear) | `app-context.wiring.ts` | Connection glue between the UI and the app | `useSampled` is a generic hook |
| `src/ui/styles.css` | app shell styles | All UI styling in one stylesheet | UI | `build-style` (probable) | `app-shell.build-style.css` | Styling paired to built UI | One stylesheet for all sections (D10) |
| `src/main.tsx` | browser entry | Creates `PerceptionApp`, mounts React | browser entry | `host` (probable) | `motionlab-browser.host.tsx` | Assembles and starts the executable unit | V8: Vite convention, referenced from `index.html` |
| `src/vite-env.d.ts` | — | Vite client types | browser entry | keep | `vite-env.d.ts` | Allowed special case; generated by Vite's template | none |

### `bridge/` (separate Node process)

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `bridge/vmcBridge.ts` | VMC bridge | Process entry: parse config, start, report, stop on signals | bridge | `host` (clear) | `vmc-bridge.host.ts` | Starts an executable unit; matches the validator's own `bin/*.host.mjs` | `package.json` script path |
| `bridge/bridgeServer.ts` | bridge server | Constructs and starts the UDP socket, relay and WebSocket server; origin checks; one-connection policy | bridge | `host` (open) | `bridge-server.host.ts` | Owns which parts form the running server, their construction and its start | The connection policy is behavior (`logic`), a possible decomposition (D13); which is primary is a review judgment, no longer a vocabulary gap |
| `bridge/bridgeRelay.ts` | bridge relay | Validated message → OSC bundles → UDP, with stats | bridge | `logic` (clear) | `bridge-relay.logic.ts` | Stateful behavior | none |
| `bridge/bridgeConfig.ts` | bridge config | Command-line and environment parsing, defaults, loopback rule | bridge | `logic` (open) | `bridge-config.logic.ts` | Parsing behavior | V10 (`cli` provisional, `config` lane, `contracts`) |

### `scripts/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `scripts/sync-mediapipe-wasm.mjs` | MediaPipe wasm sync | Copies the MediaPipe runtime into `public/` | tooling | `host` (probable) | `sync-mediapipe-wasm.host.mjs` | Executable unit; the validator's scripts use `host` | Tiny script whose behavior is inline (V8); `package.json` path |

### `src/testSupport/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `fakeFileSystem.ts` | fake file system | In-memory File System Access fake with fault injection | test support | none yet | — | `mock` and `fixture` are undocumented lanes | V5 |
| `fakes.ts` | — | Async helpers, a frame builder, and three fakes (provider, source, VMC bridge) | test support | none yet | — | Several targets | V5; D3 |
| `oscDecode.ts` | OSC decoding | OSC decoder used to check encoded output | test support | none yet | — | Test-only today | V5; a production receiver would move it (P7) |
| `syntheticHand.ts` | synthetic hand | Generates hand observations from known joint rotations | test support | none yet | — | Fixture generator | V5 |

### Tests (allowed special case)

All 20 tests are `allowed-special-case` today and follow their subject. If the subject is renamed, the test is renamed with it (`solveHandPose.test.ts` → `hand-pose-solver.logic.test.ts`). `bridge/bridgeBoundary.test.ts` has no subject file: it checks that the bridge imports no camera, MediaPipe or React code, so it keeps a semantic name (`bridge-boundary.test.ts`).

### Documentation and repository root

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `README.md`, `docs/diagrams/…/README.md` | — | Conventional docs | docs | keep | unchanged | Allowed special case | none |
| `AGENTS.md`, `CLAUDE.md` | — | Agent instructions | repository | keep | unchanged | Tool-required names | Not special cases in the validator yet (raised there) |
| `docs/ARCHITECTURE.md` | MotionLab architecture | Architecture, contracts, roadmap, field observations, validator adoption | docs | several (open) | see D4 | Mixes specification, plan and notes | D4 |
| `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.bridge.json`, `vite.config.ts`, `index.html`, `.gitignore` | — | Ecosystem configuration and the Vite page | repository | keep | unchanged | Ecosystem-required (`index.html` and `.gitignore` aren't reported) | none |

### Added after the snapshot (named by the convention when created)

| Path | Primary responsibility | Role | Note |
|---|---|---|---|
| `src/recording/storage-benchmark.logic.ts` | Writes synthetic payloads with each storage strategy in a run folder it owns, times each file operation, and cleans up only that folder | `logic` | Development tool; not used by the recorder |
| `src/recording/storage-benchmark.results.ts` | Benchmark runs → summaries and a shareable report | `results` | |
| `src/ui/storage-benchmark-panel.build.tsx` | Benchmark page controls; starts a run and shows its progress | `build` | The run sequence and cleanup belong to `storage-benchmark.logic.ts` |
| `src/ui/storage-benchmark-table.results.tsx` | Benchmark summary table | `results` | |
| `src/storage-benchmark.host.tsx` | Mounts the development-only benchmark page | `host` | Entry of `storage-benchmark.html`, which `npm run dev` serves; not in the production build |
| `src/diagnostics/privacy-screen.logic.ts` | Decides the viewer's privacy cover for one displayed frame from that frame's observations | `logic` | Stateless; display only |
| `src/ui/viewer-display.logic.ts` | The landmark viewer's retained display state: copied pixels, the snapshot they belong to, and discarding them at source boundaries | `logic` | Kept apart from canvas and React so its lifecycle can be tested; whether a stateful UI helper is `logic` is open, as for other stateful components |
| `src/diagnostics/perception-benchmark.logic.ts` | One benchmark session's measurement window, counters and samples (issue #15) | `logic` | Owns no measurement; aggregates those of the source, pipeline and recorder |
| `src/diagnostics/perception-benchmark.results.ts` | Session → distributions and a self-contained report | `results` | |
| `src/ui/perception-benchmark-panel.build.tsx` | Benchmark session controls in the main app; copies the report | `build` | Session lifecycle belongs to `PerceptionApp` |
| `src/ui/camera-delivery-panel.build.tsx` | Benchmark case A0: runs the camera with a counting consumer, no perception | `build` | Development page |
| `src/camera-delivery.host.tsx` | Mounts the development-only camera-delivery page | `host` | Entry of `camera-delivery.html`, which `npm run dev` serves; not in the production build |
| `src/diagnostics/track-frame-probe.logic.ts` | Experiment X1's track path: reads a camera track with `MediaStreamTrackProcessor`, closes each frame at once, reports arrivals and processor counters, and releases its track | `logic` | Experiment-only; not used by the production pipeline |
| `src/diagnostics/track-delivery-run.logic.ts` | One X1 trial's lifecycle: acquires the camera, owns every track and clone, runs the presentation and track paths (or the presentation-only control), sequences the phases, tells a camera end from a stall, releases everything | `logic` | Experiment-only |
| `src/diagnostics/track-delivery-trial.logic.ts` | One X1 trial's record: phases, arrivals per path, visibility changes and the return | `logic` | Owns no measurement |
| `src/diagnostics/track-delivery-trial.results.ts` | Trial record → per-phase and continuous summaries (silences, timestamp provenance, recovery, hidden spans) and the copyable report | `results` | |
| `src/ui/track-delivery-panel.build.tsx` | X1 page controls and condition prompts; copies the report | `build` | Development page; the trial lifecycle belongs to `track-delivery-run.logic.ts` |
| `src/track-delivery.host.tsx` | Mounts the development-only X1 page | `host` | Entry of `track-delivery.html`, which `npm run dev` serves; not in the production build |
| `src/diagnostics/delivery-silences.logic.ts` | Silences of a window of arrival times (leading, between, trailing, whole-window) and their intervals, shared by X1 and X5 | `logic` | Moved out of `track-delivery-trial.results.ts` without a change in behavior |
| `src/diagnostics/background-timer-protocol.contracts.ts` | X5 messages between the page and the monitor, the monitor's port, its records document and their parsing | `contracts` | Experiment-only |
| `src/diagnostics/background-timer-run.logic.ts` | One X5 trial's lifecycle: opens the socket, runs the 250 ms tick chain, sequences the phases, releases; reads the monitor's records over HTTP | `logic` | Experiment-only |
| `src/diagnostics/background-timer-trial.logic.ts` | One X5 trial's record: phases, ticks, visibility and lifecycle events, connection events, acknowledgements, the return | `logic` | Owns no measurement |
| `src/diagnostics/background-timer-trial.results.ts` | Trial record → per-phase, continuous and hidden-window tick summaries, recovery, sent ticks, the monitor's record matched by trial id and aligned, and the copyable report | `results` | |
| `src/ui/background-timer-panel.build.tsx` | X5 page controls, prompts, restore time, trial ids and serving mode; reads the monitor's records and copies the report | `build` | Development page; the trial lifecycle belongs to `background-timer-run.logic.ts` |
| `src/background-timer.host.tsx` | Mounts the development-only X5 page | `host` | Entry of `background-timer.html`, served for X5 by `npm run x5:serve` (the `x5` mode of `vite.config.ts`); not in the production build |
| `scripts/background-timer-monitor.logic.ts` | X5 monitor: per-connection record on the monitor's own clock, the ledger of every connection, terminal lines | `logic` | Separate from the VMC bridge |
| `scripts/background-timer-monitor.host.ts` | The X5 monitor process (`npm run x5:monitor`): options, the loopback WebSocket server and `GET /records` | `host` | Development-only; imports nothing from `bridge/` |
| `src/diagnostics/frame-stream-reader.logic.ts` | Reads a stream of video frames, closes each one at once, reports each arrival with its source timestamp, and cancels the stream on stop | `logic` | Moved out of `track-frame-probe.logic.ts` without a change in behavior; shared by X1's track path and X2's O2b path |
| `src/diagnostics/arrival-window.results.ts` | Summary of one window of arrivals: count, rate, silences, source-timestamp provenance and intervals | `results` | Moved out of `track-delivery-trial.results.ts` without a change in behavior; shared by X1 and X2 |
| `src/diagnostics/worker-delivery-protocol.contracts.ts` | X2 messages between the page and a frame-reading worker | `contracts` | Experiment-only |
| `src/diagnostics/worker-frame-session.logic.ts` | One X2 worker's behavior: starts a path from what it receives, reads frames, runs its heartbeat, answers clock checks, returns its record when told to finish | `logic` | Runs inside the worker; testable without one |
| `src/diagnostics/worker-frame-reader.host.ts` | Starts a worker frame session inside a dedicated worker with the worker's own scope | `host` | Worker entry; see V11 |
| `src/diagnostics/worker-delivery-run.logic.ts` | One X2 trial's lifecycle: acquires the camera, detects and starts each path independently, owns every track, clone and worker, sequences the phases, collects the worker records, releases everything | `logic` | Experiment-only |
| `src/diagnostics/worker-delivery-trial.logic.ts` | One X2 trial's record: phases, path detection and status, page events, worker records, clock checks, the return | `logic` | Owns no measurement |
| `src/diagnostics/worker-delivery-trial.results.ts` | Trial record → per-path phase, continuous and hidden-window summaries, heartbeat, recovery, labelled counters, clock checks and the copyable report | `results` | |
| `src/ui/worker-delivery-panel.build.tsx` | X2 page controls, prompts and restore time; copies the report | `build` | Development page; the trial lifecycle belongs to `worker-delivery-run.logic.ts` |
| `src/worker-delivery.host.tsx` | Mounts the development-only X2 page | `host` | Entry of `worker-delivery.html`, served for X2 by `npm run x2:serve` (the `x2` mode of `vite.config.ts`); not in the production build |

## Placement findings

These are ownership questions, separate from naming. None needs a change now.

- **P1 `handMotionStage.ts`** lives in `application/` but composes only hand-domain parts (evaluation, hold policy). It could belong under `motion/hand/`. The application would keep just the call per frame.
- **P2 `solvedHandPose.ts`** is the representation every solver produces and every consumer reads, yet it sits inside `solvers/`. With a second solver it would sit better at `motion/hand/`, beside `anatomy/`.
- **P3 `mediapipe.hand-21`** is known in two places: `landmarkSchemas.ts` (point names, connections) and `handLandmarkTopology.ts` (anatomical index layout). This is a reasonable split: perception owns the schema, and motion owns its anatomical reading. The convention for recording it as such is not yet written down.
- **P4 Frame sources** are split between `capture/` (camera) and `recording/` (replay). Both implement `FrameSource`, and the split follows the source of the frames. Either placement is defensible. It becomes a question if a third source arrives, such as a video file.
- **P5 `stateStore.ts`** is a generic utility in `application/`. It could move if a second consumer appears; no shared module exists yet.
- **P6 `bridge/`** imports `bridgeProtocol.ts`, `osc.ts` and `vmcMessages.ts` from `src/integrations/vmc/`. These are the bridge's actual dependencies: a shared-protocol set used by two processes. `bridgeBoundary.test.ts` enforces the boundary. Extracting the bridge into its own package would move these with it. Tree's `bridge/` finding is the validator-side view of the same question.
- **P7 `oscDecode.ts`** is test support today. If MotionLab ever receives VMC (SlimeVR over VMC is on the roadmap), the decoder becomes production code under `integrations/vmc/`.

## Decomposition opportunities

These are kept apart from renames. Each one is a responsibility split, done only when the file is next substantially edited (rename policy: "the file is being split"). None is part of the pilot.

| | File | Responsibilities it holds | Possible split |
|---|---|---|---|
| D1 | `perceptionApp.ts` (397 lines) | Source commands, recording commands, replay commands, VMC output commands, browser dependency composition | Commands by area; `browserDependencies` as `host` composition (it chooses and constructs the unit's parts, which `wiring` does without owning) |
| D2 | `clipRecorder.ts` (379 lines) | Write queue and step timing, commit accounting, failure model, manifest assembly | Manifest assembly from the recorded state is the clearest separable piece |
| D3 | `testSupport/fakes.ts` | Async helpers, frame builder, three unrelated fakes | One file per fake, after V5 |
| D4 | `docs/ARCHITECTURE.md` | Architecture and contracts, roadmap and future modules, field observations, validator adoption | Candidates: `architecture.spec.md`, `roadmap.plan.md`, `field-observations.note.md`, `validator-adoption.plan.md`. Splitting changes every link to the file, so it waits for a docs pass |
| D5 | `motion/math/quaternion.logic.ts` | Quaternion operations and 3×3 matrix operations | `mat3` as its own target. Deferred: kept out of the pilot, and done only when the quaternion or matrix code is next substantially edited |
| D6 | `anatomy/handAnatomy.ts` | Representation, anatomical axes, degeneracy display text | Minor; only if display text grows |
| D7 | `tracking/handTracking.ts` | Status vocabulary shared across stages; evaluation | Minor |
| D8 | `tracking/handHoldPolicy.ts` | Hold behavior; the `HandOutput` type consumed by integrations | Minor; `HandOutput` could join a hand-output representation |
| D9 | `capture/capturedFrame.ts` | Frame and timing types; the `FrameSource` interface | Minor |
| D10 | `ui/styles.css` | Every section's styles | Per-section `build-style` partners, and `results-style` partners for readout styling, when sections are next restyled |
| D11 | `ui/InspectorPanel.tsx` | Tab structure, frozen sampling, tab and section selection, landmark section tables, raw output with copy | Tab structure as `build`; section tables and raw output as `results`; frozen sampling and interaction behavior as possible `logic` |
| D12 | `ui/LandmarkViewer.tsx` | Canvas element, frame retention during delivery, animation-frame redraw | Frame retention and redraw as `logic`, if the viewer grows |
| D13 | `bridge/bridgeServer.ts` | Composition, initialization and shutdown of the running server; connection ownership and message-handling policy | Connection policy as `logic`, if it grows. No extraction now |

## Open vocabulary questions

These questions are for the validator repository. MotionLab, as the second consumer, supplies evidence and doesn't decide them. Per ChatGPT's guidance, no new role is proposed without reviewing its semantics, its overlap with existing roles and whether it applies beyond MotionLab.

- **V1 Pure computation. Resolved at `bee8c3a`.** `logic` is now "computational or behavioral implementation", and its boundary note says purity does not decide the role. Vector math, solvers, coordinate transforms and encoders are `logic`. The `motion/math/` pilot no longer settles V1; it tests the rename itself.
- **V2 Stateful runtime components. Resolved at `bee8c3a`.** The `host`, `wiring` and `logic` entries now say that statefulness, size and internal step coordination do not decide among them. `host` owns a unit's composition (which parts form it, their construction and initialization, its starting point); sequencing behavior inside an implementation is `logic`. Each file is classified by its primary responsibility: most of these components are `logic`. `bridgeServer.ts` is now a `host` candidate, and `PerceptionApp`'s composition part is D1. Where a file holds both, the question is a review judgment or a decomposition, not a vocabulary gap.
- **V3 External protocols and library boundaries.** OSC, VMC, the MediaPipe provider and its normalization, the File System Access helpers and the camera binding all translate between MotionLab and an external system. The optional-future `adapter` role ("boundary translation between systems") matches their purpose. So do the lanes `client`, `transport`, `storage` and `mapper`, but none of these has documented semantics yet. The candidates use `logic` or `contracts` until that changes.
- **V4 Representations.** `HandAnatomy`, `SolvedHandPose`, `AppState`, `RetargetedPose` and `LandmarkObservation` are types-first files consumed across modules. Here `contracts` is chosen over the `types` and `schema` lanes. Under `contracts`' own boundary note, the distinction is "what the artifact owns". These files own agreements between modules, not standalone type declarations.
- **V5 Test support.** `mock`, `fixture` and `test` are undocumented lanes. Fakes, fixture generators and test-only decoders have no documented role yet. Two questions are open. First, should a test file keep its subject's role segment (`x.logic.test.ts`, as most validator tests do, though some don't)? Second, where does test support live (`test/fixtures/` in the validator, `src/testSupport/` here)?
- **V6 Semantic-name scoping.** The validator's names repeat module context (`naming-validator.host.mjs`); these candidates mostly don't (`quaternion.logic.ts` in `motion/math/`). It is also open whether abbreviations (`vec3`, `osc`, `vmc`, `jpeg`) count as explicit names under Rule 1, and whether verb-first targets become nouns, as done here.
- **V7 Folder names.** `unityHumanoid/` and `testSupport/` are camelCase folders. The naming grammar covers filenames, and it's unclear whether folder case belongs to Naming, Tree, or neither.
- **V8 Entry points.** `src/main.tsx` is Vite's conventional entry, but it is configurable through `index.html`, so it isn't strictly required. `scripts/sync-mediapipe-wasm.mjs` is an executable unit with its behavior inline. Neither `host` ("assemble and start") nor `entry` (an undocumented lane) clearly covers a one-file script.
- **V9 Canvas drawing. Resolved at `bee8c3a`.** `results` now covers presenting readouts through an output surface, names overlays, and says imperative drawing does not make a file `logic`. `drawObservations.ts` is `results`.
- **V10 Command-line configuration.** `bridgeConfig.ts` parses arguments and the environment into a config. The candidates are the provisional `cli` role ("argument and flag vocabulary"), the `config` lane and `contracts` (parsing at a boundary). Its usage text is inline in `vmcBridge.ts`. The clarified `logic` boundary note narrows it: parsing the terms of a cross-participant agreement is `contracts`, and other parsing may be `logic`. Whether a command line is such an agreement depends on `cli`, which is still provisional.
- **V11 Worker entry points.** `worker-frame-reader.host.ts` is the entry a dedicated worker runs. The registry lists `worker` only as a planned concurrency lane, with no documented semantics, so it is not used. The file starts a unit inside the worker's scope, which `host` covers ("assemble and start"). Whether code that runs in another execution context needs its own role or lane stays open.

## Reconciliation at `bee8c3a`

The validator update between `65b0394` and `bee8c3a` changed governing documentation, registry definitions and Naming registry validation (the style inheritance rules). None of it changed MotionLab's findings: every Naming and Tree finding is identical at both pins (`docs/ARCHITECTURE.md`). The changes here are therefore semantic, not mechanical. No file is renamed.

| Change | Files | Governing text |
|---|---|---|
| `build` → `results` | `HandMotionView.tsx`, `StatusLine.tsx` | `results` presents readouts through an output surface; emitting JSX does not make a file `build`, and `build` does not supply derived readouts |
| `logic` → `host` | `bridge/bridgeServer.ts` | `host` owns which parts form a unit, their construction and initialization, and its start |
| `results` (open) → `results` (clear) | `drawObservations.ts` | V9 resolved |
| `logic` confidence raised | 12 files to clear (13 clear in all); `perceptionApp.ts` open → probable; V2 dropped from `holisticProvider.ts` and `vmcBridgeClient.ts`, which stay open on V3 | V1 and V2 resolved; purity and statefulness do not decide the role |
| Concern removed | `handInspection.ts` | `results` covers readouts consumed without being displayed |
| Kept `build`, marked mixed | `InspectorPanel.tsx`, `LandmarkViewer.tsx` | Decomposition candidates D11 and D12, not whole reclassifications |
| D1 target role | `perceptionApp.ts` | `browserDependencies` is `host` composition, not `wiring` |
| Candidate filename | `vec3.ts` → `vector3.logic.ts` | Spells out the abbreviation (Rule 1, V6) |

Still open, unchanged in substance: V3 (external protocols and library boundaries), V4 (representations), V5 (test support), V6 (semantic-name scoping), V7 (folder names), V8 (entry points) and V10 (command-line configuration). Of the seven open `logic` candidates, six wait on V3 and `bridgeConfig.ts` on V10. `normalizeHolisticOutput.ts` (`contracts`, open) waits on V3.

## Pilot result: `motion/math/`

The pilot renamed `vec3.ts` → `vector3.logic.ts` and `quat.ts` → `quaternion.logic.ts` in a rename-only commit. Exported symbols, implementation, behavior and module placement are unchanged.

| Cost or effect | Result |
|---|---|
| Files renamed | 2 |
| Import specifiers updated | 15 lines in 11 files, including `quaternion.logic.ts`'s own import of `vector3.logic` (6 production files, 4 tests, 1 test-support file) |
| Tests renamed | none: math is tested through its consumers, whose tests follow their own subjects |
| Configuration, scripts, `package.json` | none |
| Naming | canonical 1 → 3, legacy exception 65 → 63, allowed special case 29 unchanged; the two renamed files are the only changed findings |
| Tree | unchanged: `bridge/` and `dist/` only |
| Typecheck, tests, production build | pass (156 tests) |

What it shows:
- A file whose role is clear and whose dependents import it by path renames mechanically. The cost is its import sites, which TypeScript checks wherever they are statically resolvable within its configured compilation scope (here the app and bridge configurations).
- The `.logic` segment sits in import specifiers (`../../math/vector3.logic`). That is a visible cost of the grammar for TypeScript consumers, not a problem.
- `vector3` is a local naming decision for this file. It does not settle V6: it does not establish that every abbreviation (`osc`, `vmc`, `jpeg`) is expanded, or how much module context a name repeats.

The matrix split (D5) and the broader vocabulary questions remain outside the pilot.
