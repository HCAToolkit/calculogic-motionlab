# Agent guidelines for Calculogic MotionLab

Shared instructions for every AI assistant working in this repository (Claude Code, ChatGPT, and others). Tool-specific files such as `CLAUDE.md` point here instead of repeating these rules, so there is one source of truth.

## Roles

- **Project owner:** product direction, real-world testing on the streaming setup, and final decisions.
- **Implementing agent:** implementation, debugging and automated tests, on a branch with a pull request.
- **Reviewing agent:** independent architecture and code review of pull requests. Review findings are verified with a test or a reproduction before they are fixed.
- **GitHub:** the source of truth. Changes reach `main` only through a reviewed pull request.

## Prioritization

- Use return on investment (ROI) as the primary prioritization lens, balancing immediate functionality with clean ownership boundaries, modular decomposition, future extraction paths, deterministic organization, extensibility, semantic fidelity, and long-term maintenance costs. Prefer the smallest implementation that preserves these qualities without introducing speculative infrastructure.
- Build vertical slices (a narrow feature working end to end) before horizontal infrastructure.
- Do not add speculative infrastructure: no registries, schedulers, worker pools, fusion frameworks or plugin systems before a concrete feature needs them. Document intended boundaries in `docs/ARCHITECTURE.md` instead.
- A module gets a folder when it gets its first working feature.

## Architecture

- **Clean ownership boundaries.** Each module owns one responsibility. `application/` coordinates, `capture/` produces frames, `perception/` observes, `motion/` reconstructs and solves, `integrations/` talks to other software, `recording/` stores and replays, `diagnostics/` inspects, `ui/` renders. `bridge/` is a separate Node process with no runtime dependency on capture, perception, application or UI code (checked by `bridge/bridgeBoundary.test.ts`).
- **Perception is not tracking authority.** An observation is what a model saw. Deciding how the avatar moves belongs to motion reconstruction.
- **External observations stay separate from internal results.** What a provider or another system reports (landmarks, a SlimeVR-solved skeleton) is never mixed with what this app solves.
- **Model-reported values stay separate from calculated values.** Keep model signals exactly as reported, and only where the model actually reports them. "Not reported" is different from zero. App-calculated measurements are diagnostics, not reliability verdicts.
- **Keep the original output.** Normalized observations travel with the provider's unmodified output.
- **Explicit coordinate spaces.** Every set of positions states its frame of reference. Add units, axes and handedness as consumers need them.
- **Explicit time.** Keep the timestamp basis visible (camera capture, callback arrival, recorded). Don't treat different clocks as interchangeable.
- **Explicit lifetimes.** Frame images are valid only during delivery; anything retained must be image-free or a copy.
- **One set of operations.** `PerceptionApp` holds every operation, and each operation enforces its own preconditions. The UI and a future MCP integration call the same methods.
- **Real-time independence.** Nothing interactive (React rendering, MCP, AI calls) may block or drive the perception loop.
- **Semantic modeling where it helps.** Name concepts after what they mean (`LandmarkObservation`, `SolvedPose`) so the code matches how a developer thinks about the problem.
- **Contracts are drafts until a consumer validates them.** Revise them each time a new consumer (solver, second provider, SlimeVR) reads them.
- **Provider independence.** Downstream code depends on capabilities and contracts, never on a specific model such as Holistic.

## Reproducibility

- Pin model assets to versioned URLs and record their hash, runtime version and configuration with every recording. A standard model whose hash does not match is refused; an explicitly chosen experimental model may load, marked unverified.
- Replay guarantees identical inputs, not identical outputs: GPU results can differ between machines. CPU is the repeatable baseline.
- Validate files read from disk (clip manifests) at runtime instead of trusting TypeScript types.

## Privacy

- Camera frames and recordings stay on the local machine. Nothing uploads them.
- Never commit real webcam recordings. Shared regression tests use synthetic fixtures or anonymized landmark data.
- Landmark data is not anonymous by default: the face mesh and body proportions describe a person. Treat `raw-observations.jsonl` as personal data; the owner decides what to share.
- Future MCP tools get derived observations and diagnostics by default, not raw camera frames.

## Working rules

- Work on a branch and open a pull request; never push to `main`.
- `npm run check` (typecheck and tests) must pass before a pull request is opened.
- Add tests for every bug fixed and every lifecycle rule introduced.
- Keep pull requests bounded to one purpose. List anything deferred, with the reason.
- Substantial architectural changes get an independent review before merging.
