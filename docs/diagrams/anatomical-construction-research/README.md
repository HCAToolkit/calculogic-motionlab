# Anatomical construction and supplementary reasoning — research figures

**Status: illustrative research / open hypotheses.** This companion to [anatomical spatial reasoning](../anatomical-spatial-reasoning/README.md) preserves the December 11, 2026 design discussion. It does not define production contracts or supersede [ARCHITECTURE.md](../../ARCHITECTURE.md). No tracking code, model, package dependency, capture settings or authoritative architecture has been changed.

## Purpose

Extract useful implicit artistic spatial reasoning, express it explicitly, test it, and selectively synthesize it with established tracking technology. Preserve stronger existing solutions. The proposed geometry consumes observations downstream of Holistic; it neither modifies model inputs nor trains or replaces the neural network. A derived relationship is not independent evidence. Keep observations, assumptions, calibrated measurements, derived values and reconstructed estimates distinguishable.

## Gallery

Open `gallery.html` directly in a modern browser after extracting the folder. No server, npm installation, network access, camera or model is needed. The controls operate on synthetic examples only. Each panel has a reset and an SVG export of its current state. GitHub displays the static SVGs below; it does not execute the gallery's JavaScript on a repository file page.

The local gallery is generated from `demos/` by `node demos/generate.mjs`. The same renderers create the committed SVGs. To verify the research code independently, run `node --test demos/research.test.mjs` from this directory. These scripts are research-only, not application entry points. Do not import them into production without a separately reviewed feature slice.

## Artist construction course

[`artist-tutorial/`](artist-tutorial/README.md) is a guided, offline course built on the same research: 14 lessons from head foundation and facial features through whole-figure proportions, central masses, limbs and a combined character workspace. Open [`artist-tutorial/index.html`](artist-tutorial/index.html) in a browser. Its head and body lessons share one head construction and one live character profile. It has its own sources, tests and generators; see its README. The original gallery and figures in this folder are unchanged.

## Research questions and limits

- Are Holistic's landmarks sufficiently distributed and accurate to establish these references? This is plausible, especially for the face, but unverified. Face, pose and hand coordinate spaces must be aligned before comparing them. Landmark density alone does not establish 3D accuracy.
- Can a local XYZ frame, derived surface centerlines, and calibrated extents represent contactable boundaries? Axes are straight internal references; surface centerlines are associated curves. They can overlap in front projection but are not the same object. The head, torso and other articulated regions have independent local frames. Bounds and surfaces are not equivalent to the full physical geometry.
- The primary cranial circle, its inscribed square, the three facial thirds, lower circle and inner-eye midpoint are candidate artistic relationships. The lower circle touches the square's bottom; its diameter is half the square side in the equal-thirds candidate. Side cuts coincide with the square sides in the construction. Brow/front and top-of-ear/side surface references retain their identities. The top-of-cranium to chin midpoint proposes an **eye height**, not an eye width. Nose base, nose tip, philtrum and lips are distinct, and their projected separations depend on viewpoint.
- The larger circle, squares and diamonds establish proportional measurement references, not necessarily anatomy or physical collision surfaces. Only render useful guides. Whole/half/third/quarter divisions are exact in the ideal construction; fit actual dimensions to each person and avatar, not the reverse. Shape changes, asymmetry and deformations may require more than axis scaling.
- Manual contact calibration can move and resize an overlay on a frozen image; a single 2D edit cannot uniquely establish depth. Store local geometry and provenance rather than screen pixels. The demonstration maps a synthetic surface, not a real camera calibration.
- Preserve hand identity and possible contact relationships through occlusion; do not invent hidden finger observations. Joint limits, temporal continuity and independently calibrated geometry can constrain hypotheses; exact interlocking is not guaranteed.
- MotionLab is not an animation editor. Reusable captured poses and motion clips, export adapters, semantic events and live retargeted outputs are possible consumers. External apps own animation authoring and responses to semantic events. Pet/object tracking and artist-facing tools are potential future consumers, not implemented features.

## Evaluation sequence

1. Validate geometry and projection against known synthetic 3D geometry, then imported models.
2. Investigate reusable established implementations before creating new ones; inspect actual pinned Holistic outputs and align coordinate spaces.
3. Build a bounded diagnostic-only supplement; compare with the unchanged baseline using the same recordings and independent references where available. Evaluate latency, position errors, continuity, contact false positives/negatives and failure cases.
4. Adopt only demonstrated improvements in validated conditions. Keep unresolved cases and uncertainty visible; keep evaluation data separate from calibration data.
5. A useful artist construction need not improve tracking, and vice versa. Keep future extraction paths separate from provider/UI coupling.

Original user drawings and physical experiments are design-origin material. This package does not copy or publish those images; its diagrams are new synthetic interpretations. Reconcile exact artistic rules with the owner before promoting any to an implementation specification.

## Figures

### 01 · Proportional construction guides

![01 · Proportional construction guides](figures/proportional-construction.svg)

### 02 · Internal XYZ, surface centerlines and boundaries

![02 · Internal XYZ, surface centerlines and boundaries](figures/internal-axes-and-surface-centerlines.svg)

### 03 · Facial thirds, side cuts and inner-eye midpoint

![03 · Facial thirds, side cuts and inner-eye midpoint](figures/facial-thirds-and-eye-midpoint.svg)

### 04 · Articulated body-relative coordinate frames

![04 · Articulated body-relative coordinate frames](figures/articulated-local-frames.svg)

### 05 · Selective overlays and manual contact calibration

![05 · Selective overlays and manual contact calibration](figures/contact-calibration.svg)

### 06 · Nose-to-philtrum gap under projection

![06 · Nose-to-philtrum gap under projection](figures/nose-philtrum-projection.svg)

### 07 · Proportional correspondence between human and avatar

![07 · Proportional correspondence between human and avatar](figures/proportional-retargeting.svg)

### 08 · Primitive shape projections and silhouette ambiguity

![08 · Primitive shape projections and silhouette ambiguity](figures/silhouette-studies.svg)

### 09 · Flat coordinates mapped onto a curved surface

![09 · Flat coordinates mapped onto a curved surface](figures/surface-mapping.svg)

### 10 · Hand identity through partial occlusion

![10 · Hand identity through partial occlusion](figures/hand-occlusion.svg)

### 11 · Composite anatomy and nested regional references

![11 · Composite anatomy and nested regional references](figures/composite-anatomy.svg)

### 12 · Construction basis, calibrated person and target avatar

![12 · Construction basis, calibrated person and target avatar](figures/profile-comparison.svg)

### 13 · Supplement, compare and synthesize

![13 · Supplement, compare and synthesize](figures/supplement.svg)

### 14 · Research and application ownership

![14 · Research and application ownership](figures/ownership.svg)

### 15 · Capture and export, not animation editing

![15 · Capture and export, not animation editing](figures/assets.svg)

### 16 · Forward projection and inverse reasoning

![16 · Forward projection and inverse reasoning](figures/evidence.svg)

### 17 · Artist and tracking research feedback

![17 · Artist and tracking research feedback](figures/artists.svg)

### 18 · Physical observations to semantic outputs

![18 · Physical observations to semantic outputs](figures/semantic.svg)

## Integration notes

This folder is linked from the [anatomical spatial reasoning figure index](../anatomical-spatial-reasoning/README.md) and from the direction section of [ARCHITECTURE.md](../../ARCHITECTURE.md#direction-anatomical-spatial-reasoning-documented-not-built). The generated HTML is isolated from Vite and works offline; if a local browser blocks file URLs, serve this folder with any local static HTTP server. The source code has separate math, rendering, catalog and gallery responsibilities.

The research scripts are not wired into `package.json`. `npm run check` does not run them, because Vitest only includes `src/` and `bridge/` tests. Run them by hand from this folder:

```bash
node --test demos/research.test.mjs
```

```bash
node demos/generate.mjs
```

Regenerating from the committed sources reproduces the committed `gallery.html` and SVGs byte for byte.

**Validator results for this folder** (validator `bee8c3a`): `geometry.logic.js`, `figures.results.js`, `catalog.knowledge.js`, `gallery.build.js` and `gallery.build-style.css` are canonical; `research.test.mjs` and this `README.md` are allowed special cases; `generate.mjs` is a legacy exception (missing role). Its role is unresolved: no documented role clearly describes a documentation generator script, so it keeps its name until that is settled in the validator repository. Tree reports no new findings.

The original photographs and drawings that started this research are not included. The owner decides whether and where to publish them.
