# Agent guidelines for Calculogic MotionLab

## 1. Scope, inheritance and purpose

This file applies to the entire `HCAToolkit/calculogic-motionlab` repository and to every AI assistant working in it (Claude Code, ChatGPT and others). Tool-specific files such as `CLAUDE.md` point here instead of repeating these rules, so there is one source of truth. No directory has its own `AGENTS.md` today; one added later would add instructions for its tree without contradicting this file.

Paths and commands are relative to the repository root. A command exists only if `package.json` defines it.

The file has two parts:
- **Part A, Calculogic development governance (sections 2–7):** practices MotionLab shares with the other Calculogic repositories. They are written so that they could later move into a shared convention without rewording.
- **Part B, MotionLab (sections 8–12):** rules that belong to this application: its architecture, real-time constraints, reproducibility and privacy.

### Roles

- **Project owner:** product direction, real-world testing on the streaming setup, and final decisions, including merges and issue closure.
- **Implementing agent:** implementation, debugging and automated tests, on a branch with a pull request.
- **Reviewing agent:** independent architecture and code review of pull requests. Review findings are verified with a test or a reproduction before they are fixed.
- **GitHub:** the source of truth. Changes reach `main` only through a reviewed pull request.

---

# Part A — Calculogic development governance

## 2. Repository and Validator authority

- **MotionLab owns** its application: capture, perception, motion reconstruction, recording and replay, diagnostics, UI, the VMC bridge, its integration surfaces, and the configuration through which it consumes packages (`package.json`, `package-lock.json`).
- **The standalone `HCAToolkit/calculogic-validator` repository owns** the Calculogic conventions (file naming, concern separation, NL-first workflow, comment and provenance rules) and the Validator implementation. MotionLab consumes it as a dev dependency pinned to one commit and runs it through `npm run validate:naming` and `npm run validate:tree`. Nothing at runtime depends on it.
- The convention documents are installed with the package, under `node_modules/@calculogic/validator/doc/ConventionRoutines/`. That is where they are read, not who owns them.
- MotionLab is a consumer of the conventions, not an authority over them. When MotionLab's code shows a gap or an ambiguity in a convention, record it as consumer evidence (in `docs/` or in an issue in the Validator repository). Do not redefine, extend or work around the convention here.
- Do not change the Validator pin, `package-lock.json` or package wiring unless the task explicitly owns that change. A task that touches more than one repository must explicitly authorize each one.

## 3. Baseline reading for every task

Before editing, read:

1. `node_modules/@calculogic/validator/doc/ConventionRoutines/CCPP.md`: comment and provenance rules
2. `node_modules/@calculogic/validator/doc/ConventionRoutines/CCS.md`: concern separation and dependency direction
3. `node_modules/@calculogic/validator/doc/ConventionRoutines/FileNamingMasterList-V1_1.md`: filename grammar and role semantics
4. `node_modules/@calculogic/validator/doc/ConventionRoutines/General-NL-Skeletons.md`: NL skeleton templates
5. `node_modules/@calculogic/validator/doc/ConventionRoutines/NL-First-Workflow.md`: documentation-first workflow
6. `README.md`: current behavior and commands
7. `docs/ARCHITECTURE.md`: module ownership, contracts, field observations and roadmap

Also read, when the task concerns them:
- **Naming, file roles or renames:** `docs/conventions/motionlab-files.inventory.md`.
- **Document classification:** `node_modules/@calculogic/validator/doc/ConventionRoutines/DocumentContentClassificationConvention-V1.md`, when authoritative, illustrative, draft or transitional content could be confused.

Items 1–5 exist only after dependencies are installed. Before relying on them, check that the installed Validator is the pinned one: the `resolved` entry for `node_modules/@calculogic/validator` in `node_modules/.package-lock.json` must equal the one in `package-lock.json`. That is npm's installation record, not a byte-for-byte comparison. If the documents are missing or the entries differ, run `npm ci` when the environment and task permit it, then check again. If they are still missing or different, stop and report it. Never substitute or invent a convention document.

## 4. Issues, tasks and pull requests

1. Read the task, its issue and parent issue, and every required reference before editing. A required reference that cannot be read is a blocker, not something to reconstruct.
2. Start from current `main` on a dedicated branch. One bounded purpose per pull request. Never push to `main`.
3. The task's allowed changes and non-goals are hard boundaries. Do not bundle opportunistic cleanup, broad renames, speculative decomposition, lockfile or pin changes, or changes to another repository.
4. If the result cannot be reached within scope, stop and report the blocker instead of widening the scope.
5. Issues hold planning, deferred scope and "not this PR" boundaries. Pull requests hold durable repository changes. Copy planning language into repository documents only when it has become implementation truth.
6. Use `Refs #<issue>`. Use a closing keyword only when the owner asks for it. Do not merge a pull request or close an issue unless explicitly asked.
7. Every pull request lists what is deferred and why.
8. Substantial architectural changes get an independent review before merging.

## 5. Source authority and documentation-first work

- Prefer the owning canonical source over recollection, examples, copied guidance from another repository, transitional inventories or planned layouts. Confirm paths, commands and behavior in the code, tests and `package.json` before documenting them.
- **Documentation first.** A change to structure, behavior, contracts or module ownership updates its owning document before, or together with, the implementation. Owning documents are `docs/ARCHITECTURE.md` for module boundaries and data flow, and the contract modules and their doc comments for contracts (for example `src/perception/observations/landmarkObservations.ts` and `src/recording/clipFormat.ts`). Do not create a second authority where an owning document exists.
- **NL skeletons apply as their documents declare.** `NL-First-Workflow.md`, `General-NL-Skeletons.md`, `CCS.md` and `CCPP.md` define skeletons, concern files and section-numbered comments for configurations and shells. Current implementation reality: MotionLab has no NL configuration or shell skeleton. Apply that machinery when a task creates or substantially reworks a UI configuration or shell. Do not instantiate configuration skeletons for non-UI subsystems (solvers, recorders, protocols, providers), and do not retrofit section-numbered comments into existing modules, until applicability is decided. Record where these documents do or don't fit MotionLab as consumer evidence.
- A draft binds only the decisions it explicitly closes. Open and deferred draft decisions are not implementation authority.

### Status wording and documentation tasks

- Keep current implementation reality apart from target architecture and planned work. Describe planned destinations and future enforcement as such, never as current behavior.
- In a structural documentation task, preserve the required sections and acceptance criteria unless they conflict with current repository truth. Wording cleanup alone does not satisfy a structural documentation task.
- Keep task-specific references scoped to their task rather than adding them to the baseline reading.

## 6. Naming and incremental convention adoption

- `FileNamingMasterList-V1_1.md` is the authority for filename grammar (`<semantic-name>.<role>.<ext>`), role meanings, categories and status vocabulary. `docs/conventions/motionlab-files.inventory.md` applies it to MotionLab's files. That inventory is Informative: its candidates are proposals until a rename is reviewed.
- Keep five questions apart, because a file can pass one and fail another:
  - grammar compliance
  - semantic role correctness
  - ownership and structural placement
  - decomposition opportunities
  - unresolved convention vocabulary

  A canonical Naming outcome doesn't prove that the role is right.
- **New files** are named by the convention when they are created.
- **Existing files** are renamed module by module, when that module is next meaningfully edited, never in a mechanical bulk rename. A rename is its own commit with no behavior change. Framework- and tool-required names keep their names.
- **Unresolved cases.** An unresolved classification stays open. It doesn't authorize inventing a role, choosing a lane role whose meaning isn't documented, or splitting a module. Decomposition happens only when the file is next substantially edited for its own reasons.
- A local naming choice (for example `vector3` rather than `vec3`) is not a policy for other files.

## 7. Verification and delivery

- Use the narrowest checks that prove the change, then broader ones where the change warrants them. Root commands currently defined in `package.json`:

  ```bash
  npm run check            # typecheck (app and bridge) and tests
  npm run build            # production build
  npm run validate:naming  # Calculogic naming report
  npm run validate:tree    # Calculogic structure report
  ```

- Code changes: `npm run check` passes before the pull request is opened. Changes to the build, entry points or bundling also run `npm run build`. Renames and new files also run both validators and compare the findings with the recorded baseline (`docs/ARCHITECTURE.md`, "Conventions and the Calculogic Validator").
- Documentation-only changes: run the checks the change can affect, such as the validators for a new or renamed document. For an instructions-only change that runs no tests, record exactly: **Not run — instructions-only change.**
- Add tests for every bug fixed and every lifecycle rule introduced.
- Record exact commands and observed outcomes in the pull request. Distinguish a passing check, an environment-limited check and a check not run. Never claim a check that was not executed.
- Before committing, verify that referenced paths exist, command names match `package.json`, and the diff contains only intended files.

---

# Part B — MotionLab

## 8. Prioritization

- Use return on investment (ROI) as the primary prioritization lens, balancing immediate functionality with clean ownership boundaries, modular decomposition, future extraction paths, deterministic organization, extensibility, semantic fidelity, and long-term maintenance costs. Prefer the smallest implementation that preserves these qualities without introducing speculative infrastructure.
- Build vertical slices (a narrow feature working end to end) before horizontal infrastructure.
- Do not add speculative infrastructure: no registries, schedulers, worker pools, fusion frameworks or plugin systems before a concrete feature needs them. Document intended boundaries in `docs/ARCHITECTURE.md` instead.
- A module gets a folder when it gets its first working feature.

## 9. Architecture and domain boundaries

- **Clean ownership boundaries.** Each module owns one responsibility. `application/` coordinates, `capture/` produces frames, `perception/` observes, `motion/` reconstructs and solves, `integrations/` talks to other software, `recording/` stores and replays, `diagnostics/` inspects, `ui/` renders. `bridge/` is a separate Node process with no runtime dependency on capture, perception, application or UI code (checked by `bridge/bridgeBoundary.test.ts`).
- **Perception is not tracking authority.** An observation is what a model saw. Deciding how the avatar moves belongs to motion reconstruction.
- **External observations stay separate from internal results.** What a provider or another system reports (landmarks, a SlimeVR-solved skeleton) is never mixed with what this app solves.
- **Model-reported values stay separate from calculated values.** Keep model signals exactly as reported, and only where the model actually reports them. "Not reported" is different from zero. App-calculated measurements are diagnostics, not reliability verdicts.
- **Keep the original output.** Normalized observations travel with the provider's unmodified output.
- **Explicit coordinate spaces.** Every set of positions states its frame of reference. Add units, axes and handedness as consumers need them.
- **Explicit time.** Keep the timestamp basis visible (camera capture, callback arrival, recorded). Don't treat different clocks as interchangeable.
- **Explicit lifetimes.** Frame images are valid only during delivery; anything retained must be image-free or a copy.
- **One set of operations.** `PerceptionApp` holds every operation, and each operation enforces its own preconditions. The UI and a future MCP integration call the same methods.
- **Real-time independence is a constraint on new work.** Nothing interactive (React rendering, MCP, AI calls) may block or drive the perception loop. Current implementation reality: inference itself runs synchronously on the main thread and briefly blocks the page (`README.md`); moving it off the main thread is target architecture, not current behavior.
- **Semantic modeling where it helps.** Name concepts after what they mean (`LandmarkObservation`, `SolvedPose`) so the code matches how a developer thinks about the problem.
- **Contracts are drafts until a consumer validates them.** Revise them each time a new consumer (solver, second provider, SlimeVR) reads them.
- **Provider independence.** Downstream code depends on capabilities and contracts, never on a specific model such as Holistic.

## 10. Reproducibility and evidence

- Pin model assets to versioned URLs and record their hash, runtime version and configuration with every recording. A standard model whose hash does not match is refused; an explicitly chosen experimental model may load, marked unverified.
- Replay guarantees identical inputs, not identical outputs: GPU results can differ between machines. CPU is the repeatable baseline.
- Validate files read from disk (clip manifests) at runtime instead of trusting TypeScript types.
- Field observations and benchmark results in `docs/` are derived statistics only. State the conditions they were measured under, separate what was measured from what is inferred, and say what a comparison does not isolate.
- Choose between implementation strategies (for example a recording storage format) from measurements, not assumptions. A development-only benchmark that writes synthetic data is preferred to changing a production format speculatively.

## 11. Privacy and external access

- Camera frames and recordings stay on the local machine. Nothing uploads them.
- Never commit real webcam recordings. Shared regression tests use synthetic fixtures or anonymized landmark data.
- Landmark data is not anonymous by default: the face mesh and body proportions describe a person. Treat `raw-observations.jsonl` as personal data; the owner decides what to share.
- A recording or manifest the owner shares for analysis is read locally and never committed or uploaded. Only derived, non-identifying statistics go into the repository.
- Future MCP tools get derived observations and diagnostics by default, not raw camera frames.

## 12. MotionLab-specific verification

- Renames update every import site; TypeScript checks the ones it can resolve statically within the app and bridge configurations, so both run in `npm run check`.
- Changes to `bridge/` keep `bridge/bridgeBoundary.test.ts` passing.
- Behavior that needs a camera, a GPU or Windows cannot be verified in a cloud session. Say so, and give the owner exact steps to verify it on the streaming setup.
