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
- **Reviewing agent:** independent architecture and code review of pull requests. Review findings are verified before they are fixed: with a test or a reproduction for behavior, or by direct inspection of the source or documents where that settles the question deterministically.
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

Items 1–5 exist only after dependencies are installed. Before relying on them, check by hand that the installed Validator is the pinned one (MotionLab has no script for this):

1. **Declaration.** `package.json` declares `@calculogic/validator` at a Git commit (`#` followed by a 40-character hash), and the root entry of `package-lock.json` (`packages[""]`) declares the same.
2. **Committed lockfile.** `package-lock.json` has an entry for `node_modules/@calculogic/validator` whose `resolved` value is a Git URL ending in that same commit. The URL scheme may differ from the declaration (for example `git+https` there and `git+ssh` here); the commit must not.
3. **Installation record.** `node_modules/.package-lock.json`, npm's record of what is installed, has the same entry with the same commit in `resolved`.
4. **Not linked.** Neither record marks the entry `"link": true`, and `node_modules/@calculogic/validator` is a directory, not a symbolic link. A linked development checkout is a different installation: report it as linked, never as the pinned version.

A missing record, a `resolved` value that is missing or isn't a Git commit, or two values that are both missing, is a failed check, not a match. These are npm's installation records, not a byte-for-byte comparison of the documents. If the check fails, run `npm ci` when the environment and task permit it, then check again. If it still fails, stop and report it. Never substitute or invent a convention document.

## 4. Issues, tasks and pull requests

1. Read the task, its issue and parent issue, and every required reference before editing. A required reference that cannot be read is a blocker, not something to reconstruct.
2. Start from current `main` on a dedicated branch. One bounded purpose per pull request. Never push to `main`.
3. The task's allowed changes and non-goals are hard boundaries. Do not bundle opportunistic cleanup, broad renames, speculative decomposition, lockfile or pin changes, or changes to another repository.
4. If the result cannot be reached within scope, stop and report the blocker instead of widening the scope.
5. Transient task planning stays in issues and pull requests: a task's implementation sequence, its scope and its "not this PR" boundaries. Durable architectural knowledge belongs in its owning document, even before it is built: architectural decisions, target architecture, proposed contracts, staged implementation paths and deferred decisions, each classified as what it is (see section 5). Unresolved design exploration belongs in an issue or an explicitly classified draft. Planned behavior is never presented as current implementation reality.
6. Use `Refs #<issue>`. Use a closing keyword only when the owner asks for it. Do not merge a pull request or close an issue unless explicitly asked.
7. Every pull request lists what is deferred and why.
8. Substantial architectural changes get an independent review before merging.

## 5. Source authority and documentation-first work

- Prefer the owning canonical source over recollection, examples, copied guidance from another repository, transitional inventories or planned layouts. Confirm paths, commands and behavior in the code, tests and `package.json` before documenting them.
- **Documentation first.** Intended architecture, module ownership, behavior and contracts are written into their owning document before they are implemented. Where the owning document already describes the intended behavior correctly (for example, a bug fix that restores documented behavior), it needs no artificial update. Details discovered during implementation refine the document as the work proceeds. Current implementation reality is recorded once it is verified, and field observations and benchmark results once they are measured.
- **Owning documents.** These are `docs/ARCHITECTURE.md` for module boundaries and data flow, and the contract modules and their doc comments for contracts (for example `src/perception/observations/landmarkObservations.ts` and `src/recording/clipFormat.ts`). Do not create a second authority where an owning document exists.
- A draft binds only the decisions it explicitly closes. Open and deferred draft decisions are not implementation authority.

### Applying the Calculogic conventions

A configuration is a semantic unit: `CCS.md` opens with "Configuration is semantic, not a file". A file, a React component or a screen doesn't define one. Code of any kind (a build script, a solver, a recorder) can be organized into configurations and atomic components, and the relationships between them (dependency, data flow, ordering, ownership) are part of that organization. The conventions make this implicit organization explicit. That is the intended reach of the model as the project owner states it. The packaged documents currently describe it mainly through UI configurations and shells; where their wording and this reach differ, record the gap as consumer evidence instead of resolving it here.

The conventions apply in three layers:

1. **General principles apply throughout MotionLab, where relevant:** semantic responsibility and ownership, concern purity, directional dependencies, comments that state intent, and provenance (`CCS.md` section 1, `CCPP.md`).
2. **Specific machinery applies within its established scope:** NL skeletons and their numbered sections, the six concern files, atomic component numbering, section-aligned and atomic comments, and structural addressing, as `CCS.md`, `CCPP.md`, `General-NL-Skeletons.md` and `NL-First-Workflow.md` define them for configurations and shells. Current implementation reality: MotionLab uses none of this machinery.
3. **Operationalizing the machinery in other domains is open:** for recording, solvers, providers, protocols and scripts, whether the NL skeleton fits unchanged, which structural-addressing profile applies, and what each representation needs. Record consumer evidence. Do not define new canonical rules here.

**Granularity is proportionate.** The same semantic organization can be made explicit at different levels: a file-level comment stating intent, comments for each semantic section, or full atomic comments with structural addresses. Use the level that serves the work. In MotionLab that is usually file-level intent and section comments. Full atomic representation is worth its cost where detailed structural tracing or deterministic conversion is intended.

**Target vision, not current behavior:** translating authored code into structured JSON that the Calculogic Builder can import, edit and export back to code. Nothing in MotionLab implements or depends on it.

Unless a task explicitly owns the change, do not retrofit atomic comments or structural addresses into existing modules, introduce new addressing grammar, implement code-to-JSON conversion, or redesign the NL skeletons.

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
- **New files** are named by the convention when they are created. Names an ecosystem or tool requires (for example `package.json`, `tsconfig.json`, `vite.config.ts`) keep their required form; the Validator reports them as allowed special cases. A new file whose role can't be classified with the documented roles is recorded as unresolved, not given an invented role.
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
- **Contracts mature through their consumers.** An exploratory contract is a draft until a consumer validates it, and is revised each time a new consumer (solver, second provider, SlimeVR) reads it. An established runtime contract, one that saved data or another process already depends on (the clip format and its version, the bridge protocol), changes only through controlled evolution: compatible additions, or an explicit version change that keeps older data readable or refuses it clearly.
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
- Behavior that needs a camera, a GPU, a particular operating system or the streaming setup can only be verified in an environment that has them. When the current environment doesn't, say so, and give the owner exact steps to verify it on the streaming setup.
