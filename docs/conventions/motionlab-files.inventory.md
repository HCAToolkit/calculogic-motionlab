# MotionLab file inventory for the Calculogic conventions

**Step 2 of the validator adoption plan** (see `docs/ARCHITECTURE.md`, "Conventions and the Calculogic Validator").

**Snapshot:** MotionLab `main` at `32c825e`, validator pinned at `65b0394`.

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
| **Unresolved convention vocabulary**: does the convention have a role that fits at all? | [Open vocabulary questions](#open-vocabulary-questions) (V1–V10), referenced from *Unresolved concerns* | the validator repository, not MotionLab |

**Role status used in this document:**
- **documented**: has an entry in Role Semantics Definitions (`build`, `build-style`, `logic`, `knowledge`, `results`, `results-style`, `host`, `wiring`, `contracts`, and the documentation roles).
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
| — candidate `logic` | 26 |
| — candidate `contracts` | 11 |
| — candidate `results` | 4 |
| — candidate `knowledge` | 3 |
| — candidate `build` / `build-style` | 5 / 1 |
| — candidate `host` | 4 |
| — candidate `wiring` | 2 |
| — no candidate yet (test support, V5) | 4 |
| Tests (allowed special case; follow their subject) | 20 |
| Framework-, tool- or ecosystem-required names (keep) | `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.bridge.json`, `vite.config.ts`, `index.html`, `README.md` (×2), `AGENTS.md`, `CLAUDE.md`, `.gitignore`, both `.d.ts` files |
| Not reportable by the validator | `index.html`, eight `.svg` diagrams |
| Generated, not authored (outside this inventory) | `public/mediapipe-wasm/*` (written by `npm run sync-wasm`; see the generated-files finding in ARCHITECTURE.md) |

Of the 26 `logic` candidates, 25 are open or probable rather than clear, mostly because of V1 (pure computation) and V2 (stateful runtime components). These two questions decide most of the code, and the `motion/math/` pilot is designed to settle V1.

## Inventory

### `src/motion/math/` (pilot)

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `src/motion/math/vec3.ts` | 3D vector | Immutable vector type and pure vector operations | motion: shared math | `logic` (open) | `vec3.logic.ts` | Pure computation; the validator's own pure transforms are `logic` | V1; `vec3` vs `vector3` (V6); the `Vec3` type lives with its operations (V4) |
| `src/motion/math/quat.ts` | quaternion | Quaternion type and operations; also 3×3 matrix type and conversions | motion: shared math | `logic` (open) | `quaternion.logic.ts` | As above | V1; matrix operations are a second target (decomposition D5) |

### `src/motion/hand/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `anatomy/handAnatomy.ts` | hand anatomy representation | The `HandAnatomy` representation (palm frame, finger chains), anatomical axes, degeneracy vocabulary | motion: hand anatomy | `contracts` (probable) | `hand-anatomy.contracts.ts` | Agreement between reconstruction, solver and diagnostics; shared vocabulary (`FingerName`, degeneracy) | V4 (`types`); `describeDegeneracy` is display text (D6) |
| `anatomy/handLandmarkTopology.ts` | hand-21 anatomical index layout | Static index layout of the 21-point hand schema | motion: hand anatomy | `knowledge` (clear) | `hand-landmark-topology.knowledge.ts` | Static reference data, named in `knowledge`'s definition | Second owner of `mediapipe.hand-21` knowledge (P3) |
| `anatomy/reconstructHandAnatomy.ts` | hand anatomy reconstruction | Hand observation → `HandAnatomy`, with degeneracy thresholds | motion: hand anatomy | `logic` (probable) | `hand-anatomy-reconstruction.logic.ts` | Computation over one observation | V1; thresholds could be `settings` (lane) |
| `solvers/solveHandPose.ts` | hand pose solver | `HandAnatomy` → joint rotations (zero-twist baseline), default assumptions | motion: hand solvers | `logic` (probable) | `hand-pose-solver.logic.ts` | Computation; alternative solvers will be siblings | V1; verb → noun naming (V6) |
| `solvers/solvedHandPose.ts` | solved hand pose representation | The `SolvedHandPose` representation and joint vocabulary | motion: hand solvers | `contracts` (probable) | `solved-hand-pose.contracts.ts` | Agreement between every solver and its consumers (hold policy, retargeting, diagnostics) | V4; placement inside `solvers/` (P2) |
| `tracking/handTracking.ts` | hand evaluation | Tracking status vocabulary; per-frame observed → solved / degenerate / missing | motion: hand tracking | `logic` (probable) | `hand-evaluation.logic.ts` | Behavior is the larger part; the status vocabulary is shared | Vocabulary vs evaluation (D7) |
| `tracking/handHoldPolicy.ts` | hand hold policy | Stateful hold / release decision per hand; `HandOutput` type | motion: hand tracking | `logic` (clear) | `hand-hold-policy.logic.ts` | State transitions over time, named in `logic`'s definition | `HandOutput` is consumed by integrations (D8) |

### `src/motion/retargeting/unityHumanoid/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `fingerBones.ts` | Unity finger bones | Unity humanoid finger bone names and the set of them | motion: retargeting | `knowledge` (clear) | `unity-finger-bones.knowledge.ts` | Static map of a target skeleton's names | Folder name casing (V7) |
| `retargetHand.ts` | Unity hand retargeting | Solved pose → Unity normalized humanoid rotations; axis-change matrices; `RetargetedPose` | motion: retargeting | `logic` (probable) | `unity-hand-retargeting.logic.ts` | Coordinate transform computation | V1; `RetargetedPose` is a representation (V4) |

### `src/perception/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `observations/landmarkObservations.ts` | landmark observations | The `LandmarkObservation` representation and provenance (draft contract) | perception: contracts | `contracts` (clear) | `landmark-observations.contracts.ts` | Versioned cross-module agreement between providers and every consumer | none |
| `observations/landmarkSchemas.ts` | landmark schemas | Point names and connections per landmark schema | perception: contracts | `knowledge` (probable) | `landmark-schemas.knowledge.ts` | Static reference data; the word "schema" here is anatomical, not a data-structure `schema` | V4 naming collision with the `schema` lane |
| `perceptionProvider.ts` | perception provider | Provider interface and capability vocabulary | perception: contracts | `contracts` (clear) | `perception-provider.contracts.ts` | Agreement between the pipeline and every provider | `provider` stays a semantic word, as the master list advises for that provisional role |
| `landmarkMeasurements.ts` | landmark measurements | Calculated measurements (in-frame, displacement) with per-key history | perception: measurements | `logic` (probable) | `landmark-measurements.logic.ts` | Stateful computation | V2 |
| `providers/mediapipe/holistic/holisticProvider.ts` | holistic provider | MediaPipe Holistic landmarker lifecycle and inference behind `PerceptionProvider` | perception: MediaPipe provider | `logic` (open) | `holistic-provider.logic.ts` | Owns runtime behavior of an external library | V3 (`adapter`); V2 |
| `providers/mediapipe/holistic/holisticSourceOutput.ts` | holistic source output | Source format identifier and the recorded form of a raw result | perception: MediaPipe provider | `contracts` (probable) | `holistic-source-output.contracts.ts` | The format id is persisted in clips: an agreement with replay | none |
| `providers/mediapipe/holistic/normalizeHolisticOutput.ts` | holistic output normalization | Raw MediaPipe result → `LandmarkObservation`s | perception: MediaPipe provider | `contracts` (open) | `holistic-output-normalization.contracts.ts` | `contracts` names normalization into known shapes | V3: a boundary translation, the `adapter` lane's stated purpose |
| `providers/mediapipe/modelAsset.ts` | model asset | Model download and hash verification policy | perception: MediaPipe provider | `logic` (probable) | `model-asset.logic.ts` | Behavior with a verification outcome | V1 |
| `providers/mediapipe/visionRuntime.ts` | MediaPipe vision runtime | One shared, lazily loaded WebAssembly fileset | perception: MediaPipe provider | `wiring` (probable) | `mediapipe-vision-runtime.wiring.ts` | Shared integration setup that removes repetition | none |

### `src/capture/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `capturedFrame.ts` | captured frame | Frame, timing and timestamp-basis types; the `FrameSource` interface | capture: contracts | `contracts` (clear) | `captured-frame.contracts.ts` | Lifetime and timing agreement between sources and consumers | Frame and source are two targets (D9) |
| `cameraFrameSource.ts` | camera frame source | Camera lifecycle and per-frame delivery (`getUserMedia`, video frame callbacks) | capture: camera | `logic` (probable) | `camera-frame-source.logic.ts` | Stateful lifecycle behavior | V2; `browserCameraMedia` binds a browser API (V3) |

### `src/application/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `perceptionApp.ts` | perception app | Commands and their preconditions, state transitions, coordination of source, pipeline, recorder and VMC output | application | `logic` (open) | `perception-app.logic.ts` | Command behavior and transitions dominate | V2: it also coordinates the parts of the unit (`host`'s meaning); D1 |
| `perceptionPipeline.ts` | perception pipeline | Per-frame flow: source → provider → measurements → listeners; stats | application | `logic` (probable) | `perception-pipeline.logic.ts` | Runtime flow behavior | V2 |
| `handMotionStage.ts` | hand motion stage | Per-frame hand evaluation, then hold policy, as an image-free snapshot | application | `logic` (probable) | `hand-motion-stage.logic.ts` | Stateful per-frame stage | V2; placement (P1) |
| `appState.ts` | app state | Low-frequency state shape read by the UI (and later MCP) | application | `contracts` (probable) | `app-state.contracts.ts` | Shared vocabulary between the app, the UI and future MCP tools | V4 (`types`) |
| `stateStore.ts` | state store | Generic subscribe/update store | application | `logic` (probable) | `state-store.logic.ts` | Small reusable behavior | Generic target (Rule 4); placement (P5) |

### `src/recording/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `clipFormat.ts` | clip format | Clip format id and version, manifest and timing shapes, file layout | recording: contracts | `contracts` (clear) | `clip-format.contracts.ts` | Versioned persisted payload, named in `contracts`' definition | none |
| `validateClipManifest.ts` | clip manifest validation | Guards an untrusted manifest against the format | recording: contracts | `contracts` (clear) | `clip-manifest-validation.contracts.ts` | Shape guard at a persistence boundary; `logic` explicitly excludes it | none |
| `clipRecorder.ts` | clip recorder | Write queue, per-stage timing, commit accounting, failure model, manifest assembly | recording | `logic` (probable) | `clip-recorder.logic.ts` | Stateful behavior | V2; D2 |
| `clipReplaySource.ts` | clip replay source | Replays a recorded clip as a `FrameSource` | recording | `logic` (probable) | `clip-replay-source.logic.ts` | Stateful lifecycle behavior | V2; placement next to camera sources (P4) |
| `clipStorage.ts` | clip storage | File System Access helpers: pick a directory, read and write paths | recording | `logic` (open) | `clip-storage.logic.ts` | Thin binding to a browser API | V3 (`storage`, `adapter` lanes) |
| `frameEncoder.ts` | JPEG frame encoder | Frame → JPEG encoder factory | recording | `logic` (probable) | `jpeg-frame-encoder.logic.ts` | Computation via a browser API | V1 |
| `fileSystemAccess.d.ts` | — | Ambient types for the File System Access API | recording | keep | `fileSystemAccess.d.ts` | Allowed special case (ambient declaration) | none |

### `src/integrations/vmc/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `bridgeProtocol.ts` | bridge protocol | Browser ↔ bridge message version, shape, limits and validation | integrations: VMC (shared with `bridge/`) | `contracts` (clear) | `bridge-protocol.contracts.ts` | Versioned agreement between two processes, with its guards | Shared-module placement (P6) |
| `handPoseMessage.ts` | hand pose bridge message | Hand outputs → one retargeted bridge message | integrations: VMC | `logic` (open) | `hand-pose-bridge-message.logic.ts` | Mapping step between domain output and protocol | V3 (`mapper` lane) |
| `osc.ts` | OSC encoding | OSC 1.0 message and bundle binary encoding | integrations: VMC (shared with `bridge/`) | `logic` (open) | `osc-encoding.logic.ts` | Encodes an external wire format | V3: implements an external agreement; V6 (abbreviation) |
| `vmcMessages.ts` | VMC messages | VMC addresses, bone messages and bundling | integrations: VMC (shared with `bridge/`) | `logic` (open) | `vmc-messages.logic.ts` | Builds messages of an external protocol | V3, as `osc.ts` |
| `vmcBridgeClient.ts` | VMC bridge client | WebSocket connection, status, backpressure | integrations: VMC | `logic` (open) | `vmc-bridge-client.logic.ts` | Stateful connection behavior | V2; V3 (`client`, `transport` lanes) |

### `src/diagnostics/`

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `handInspection.ts` | hand inspection | Hand motion snapshot → rows for the inspector | diagnostics | `results` (clear) | `hand-inspection.results.ts` | Shapes domain data into display structures, named in `results`' definition | Future MCP consumers make it more than display preparation |
| `landmarkInspection.ts` | landmark inspection | Pipeline snapshot → observation sections and rows | diagnostics | `results` (clear) | `landmark-inspection.results.ts` | As above | As above |
| `vmcOutputStatus.ts` | VMC output status | Bridge state → status text | diagnostics | `results` (clear) | `vmc-output-status.results.ts` | As above | none |
| `drawObservations.ts` | observation overlay | Draws landmarks and connections onto a canvas | diagnostics | `results` (open) | `observation-overlay.results.ts` | Rendering-oriented output | V9: imperative canvas drawing is neither component structure nor data shaping |

### `src/ui/` and the browser entry

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `src/ui/App.tsx` | app shell | Places the control bar, viewers, inspector and status line | UI | `host` (clear) | `app-shell.host.tsx` | Placement of sibling sections, `host`'s first use case | `App` is generic; `app-shell` names the unit |
| `src/ui/ControlBar.tsx` | control bar | Source, recording and output controls | UI | `build` (clear) | `control-bar.build.tsx` | One section's structure; handlers only call app commands | none |
| `src/ui/InspectorPanel.tsx` | inspector panel | Inspector tabs and tables | UI | `build` (clear) | `inspector-panel.build.tsx` | One section's structure | none |
| `src/ui/LandmarkViewer.tsx` | landmark viewer | Canvas viewer with sampled redraw | UI | `build` (probable) | `landmark-viewer.build.tsx` | One section; drawing is delegated to diagnostics | none |
| `src/ui/HandMotionView.tsx` | hand motion view | Hand inspection display | UI | `build` (clear) | `hand-motion-view.build.tsx` | One section's structure; data comes from `results` | none |
| `src/ui/StatusLine.tsx` | status line | Status and error text | UI | `build` (clear) | `status-line.build.tsx` | One section's structure | none |
| `src/ui/appContext.ts` | app context | React context and hooks connecting components to `PerceptionApp` | UI | `wiring` (clear) | `app-context.wiring.ts` | Connection glue between the UI and the app | `useSampled` is a generic hook |
| `src/ui/styles.css` | app shell styles | All UI styling in one stylesheet | UI | `build-style` (probable) | `app-shell.build-style.css` | Styling paired to built UI | One stylesheet for all sections (D10) |
| `src/main.tsx` | browser entry | Creates `PerceptionApp`, mounts React | browser entry | `host` (probable) | `motionlab-browser.host.tsx` | Assembles and starts the executable unit | V8: Vite convention, referenced from `index.html` |
| `src/vite-env.d.ts` | — | Vite client types | browser entry | keep | `vite-env.d.ts` | Allowed special case; generated by Vite's template | none |

### `bridge/` (separate Node process)

| Current path | Semantic target | Primary responsibility | Ownership area | Candidate role | Candidate filename | Classification rationale | Unresolved concerns |
|---|---|---|---|---|---|---|---|
| `bridge/vmcBridge.ts` | VMC bridge | Process entry: parse config, start, report, stop on signals | bridge | `host` (clear) | `vmc-bridge.host.ts` | Starts an executable unit; matches the validator's own `bin/*.host.mjs` | `package.json` script path |
| `bridge/bridgeServer.ts` | bridge server | WebSocket server, origin checks, UDP socket, relay hookup | bridge | `logic` (open) | `bridge-server.logic.ts` | Connection behavior dominates | V2: it also assembles the server's parts (`host` / `wiring`) |
| `bridge/bridgeRelay.ts` | bridge relay | Validated message → OSC bundles → UDP, with stats | bridge | `logic` (probable) | `bridge-relay.logic.ts` | Stateful behavior | V2 |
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
| D1 | `perceptionApp.ts` (397 lines) | Source commands, recording commands, replay commands, VMC output commands, browser dependency composition | Commands by area; `browserDependencies` as a `wiring` file. Settle V2 first |
| D2 | `clipRecorder.ts` (379 lines) | Write queue and step timing, commit accounting, failure model, manifest assembly | Manifest assembly from the recorded state is the clearest separable piece |
| D3 | `testSupport/fakes.ts` | Async helpers, frame builder, three unrelated fakes | One file per fake, after V5 |
| D4 | `docs/ARCHITECTURE.md` | Architecture and contracts, roadmap and future modules, field observations, validator adoption | Candidates: `architecture.spec.md`, `roadmap.plan.md`, `field-observations.note.md`, `validator-adoption.plan.md`. Splitting changes every link to the file, so it waits for a docs pass |
| D5 | `motion/math/quat.ts` | Quaternion operations and 3×3 matrix operations | `mat3` as its own target. Could be done in the pilot as a separate commit, or deferred |
| D6 | `anatomy/handAnatomy.ts` | Representation, anatomical axes, degeneracy display text | Minor; only if display text grows |
| D7 | `tracking/handTracking.ts` | Status vocabulary shared across stages; evaluation | Minor |
| D8 | `tracking/handHoldPolicy.ts` | Hold behavior; the `HandOutput` type consumed by integrations | Minor; `HandOutput` could join a hand-output representation |
| D9 | `capture/capturedFrame.ts` | Frame and timing types; the `FrameSource` interface | Minor |
| D10 | `ui/styles.css` | Every section's styles | Per-section `build-style` partners, when sections are next restyled |

## Open vocabulary questions

These questions are for the validator repository. MotionLab, as the second consumer, supplies evidence and doesn't decide them. Per ChatGPT's guidance, no new role is proposed without reviewing its semantics, its overlap with existing roles and whether it applies beyond MotionLab.

- **V1 Pure computation.** `logic` is defined as "interaction/state/behavior logic", but the validator's own projections and converters (pure transforms) are `logic`, 163 files of them. The definition doesn't say whether pure computation (vector math, solvers, coordinate transforms, encoders) belongs there. The candidates above follow the validator's practice. The `motion/math/` pilot exists to settle this question on two small files.
- **V2 Stateful runtime components.** `PerceptionApp`, `PerceptionPipeline`, `ClipRecorder`, the frame sources, `HandHoldPolicy`, `LandmarkMeasurer`, the bridge client, server and relay all hold state across frames and coordinate other parts. `logic` covers the behavior, and `host` covers "coordination of the parts that form the unit". Most of these files do both. The open question is where one stops and the other starts for a real-time application rather than a UI shell or a command.
- **V3 External protocols and library boundaries.** OSC, VMC, the MediaPipe provider and its normalization, the File System Access helpers and the camera binding all translate between MotionLab and an external system. The optional-future `adapter` role ("boundary translation between systems") matches their purpose. So do the lanes `client`, `transport`, `storage` and `mapper`, but none of these has documented semantics yet. The candidates use `logic` or `contracts` until that changes.
- **V4 Representations.** `HandAnatomy`, `SolvedHandPose`, `AppState`, `RetargetedPose` and `LandmarkObservation` are types-first files consumed across modules. Here `contracts` is chosen over the `types` and `schema` lanes. Under `contracts`' own boundary note, the distinction is "what the artifact owns". These files own agreements between modules, not standalone type declarations.
- **V5 Test support.** `mock`, `fixture` and `test` are undocumented lanes. Fakes, fixture generators and test-only decoders have no documented role yet. Two questions are open. First, should a test file keep its subject's role segment (`x.logic.test.ts`, as most validator tests do, though some don't)? Second, where does test support live (`test/fixtures/` in the validator, `src/testSupport/` here)?
- **V6 Semantic-name scoping.** The validator's names repeat module context (`naming-validator.host.mjs`); these candidates mostly don't (`quaternion.logic.ts` in `motion/math/`). It is also open whether abbreviations (`vec3`, `osc`, `vmc`, `jpeg`) count as explicit names under Rule 1, and whether verb-first targets become nouns, as done here.
- **V7 Folder names.** `unityHumanoid/` and `testSupport/` are camelCase folders. The naming grammar covers filenames, and it's unclear whether folder case belongs to Naming, Tree, or neither.
- **V8 Entry points.** `src/main.tsx` is Vite's conventional entry, but it is configurable through `index.html`, so it isn't strictly required. `scripts/sync-mediapipe-wasm.mjs` is an executable unit with its behavior inline. Neither `host` ("assemble and start") nor `entry` (an undocumented lane) clearly covers a one-file script.
- **V9 Canvas drawing.** `drawObservations.ts` renders imperatively to a canvas. `build` is component structure, and `results` is output shaping. Drawing is the output itself, and neither definition names it.
- **V10 Command-line configuration.** `bridgeConfig.ts` parses arguments and the environment into a config. The candidates are the provisional `cli` role ("argument and flag vocabulary"), the `config` lane and `contracts` (parsing at a boundary). Its usage text is inline in `vmcBridge.ts`.

## Pilot scope (next PR, after review)

The `motion/math/` pilot renames `vec3.ts` → `vec3.logic.ts` and `quat.ts` → `quaternion.logic.ts`. It also updates their imports in a rename-only commit. There are no tests to rename: math is tested through its consumers today.

The pilot records what it shows about V1 and V6 and feeds that back to the validator. The matrix split (D5) is a separate decision.
