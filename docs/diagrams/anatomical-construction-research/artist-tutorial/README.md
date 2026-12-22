# Artist construction laboratory — candidate follow-up to #19

> **Licensing:** the implementation in this folder is MIT; the original instructional prose, including this README, is all rights reserved; your own exports are free to use, including commercially. See [LICENSING.md](LICENSING.md).

**Status: illustrative research / experimental artist tool.** Open `index.html` after extracting. Head and body lessons are mounted inside one self-contained offline page. The head and body geometry from the previous research previews are the basis. The original `../gallery.html` and its figures remain unchanged.

**Reference drawings.** The owner's own construction drawings are in [`reference-drawings/`](reference-drawings/README.md). They settle which forms the construction has and how they relate; a form in the construction traces to one of them or to a recorded owner decision. They are not published on the site.

## Shared construction and live profile

- `head/head.logic.js` owns V4 dimensions, outline and candidate neck-root references. `head/head.results.js` renders the same head in the head lesson or as an SVG group in the body lesson. Feature and ear visibility are local display choices; the body preserves those parameters even when hiding features.
- `head/profile.logic.js` owns validation, the shared in-memory head profile, optional browser persistence and portable head JSON. The mounted lessons subscribe to one profile; edits in either lesson are immediately reflected in the other. The head tutorial's defaults are the fallback when no saved profile is available. Browser storage is best effort, not a prerequisite for sync. JSON import/export is optional.
- `body/body.logic.js` owns the experimental body proportions, skeletal attachments and regional masses. Neck curves consume head attachment references and shoulder positions. The original 6.4-head baseline, thorax circle sequence, heart-shaped pelvis, buttock masses and joint-relative limb ovals are preserved. Body-only parameters and lesson state remain mounted while moving between head and body. `body/profile.logic.js` saves body-only parameters on change when browser storage is available and validates portable whole-character JSON. The original head storage remains independent; JSON contains both regions, not view state.
- `head/head.build.js` and `body/body.build.js` mount their respective UI. `tutorial.build.js` owns navigation and mounting. Separate shadow roots isolate lesson IDs and CSS; geometry modules are loaded once in the combined page. Standalone lesson pages are also generated for independent use, but use the combined page for guaranteed live sync. A standalone HTML copied without the ZIP cannot open the linked original gallery.
- The current body controls are retained, with head width, height, jaw, side curvature and independent neck width available in body views. Changes to these head controls update the shared head profile. Independent thorax width/height, waist width/height, pelvis height, upper-arm and forearm lengths, knee and ankle spacing extend the prior dimensions. An explicit experimental minimum hip–ankle span of 1.6 cranial radii preserves a valid construction when requested total height is too short. The view reports requested and effective head units; it does not overwrite the requested slider value. Body presets change only body parameters and are illustrative artistic starting points, not sex-specific anatomical models. The outline and neck are still front-view artistic approximations, not anatomical constants.

## Parameter and lesson-knowledge ownership

- **Core head parameters:** `head/parameters.knowledge.js` (`HeadParameters`) is the one definition of each core head parameter's permitted range and unit. Defaults stay in `HeadGeometry.defaults`. Profile validation (`head/profile.logic.js`), the head lesson's sliders (`head/head.build.js`) and the body's head controls all derive their ranges from it. Contour and feature parameters keep their existing single definitions in `FaceContour.controls` and `FacialFeatures.controls`.
- **Presentation stays with the lesson:** a lesson chooses its own label and slider step, and may narrow a range for a study, but never widens it. The head lesson enforces this when it builds its fields.
- **Body head controls:** `BodyHeadProxies` in `body/catalog.knowledge.js` maps each body control that edits the shared head (`headWidth`, `headHeight`, `headJaw`, `headCurvature`) to its head parameter and scale. The body's head-control ranges (each head parameter's range through the proxy scale, with the body lesson's own label and step), its sync code and its persistence exclusions all read that one map.
- **Head lesson knowledge:** `head/catalog.knowledge.js` (`HeadCatalog`) holds the 24 construction steps and their explanations, the part labels, the four feature-study step lists, the layer sets and the view presets, matching `body/catalog.knowledge.js`. `head/head.build.js` mounts and sequences it.

## Lesson links and embedding

One generated page, `index.html`, serves three presentations, chosen by the URL hash:

| URL | Presentation |
|---|---|
| `index.html` | full guided course, opening on the finished character (`explore`) |
| `index.html#eyes` | the full course, opened at that lesson |
| `index.html#eyes&embed` | that lesson without the course navigation, for embedding in another page |

- Lesson IDs are the `id` values in `course.knowledge.js` (`explore`, `geometry`, `cranium`, `grid`, `placement`, `eyes`, `nose`, `mouth`, `ears`, `head-checkpoint`, `proportions`, `central`, `arm`, `legs`, `combined`). Renaming an ID breaks links to it.
- Choosing a lesson in the course updates the hash, so the browser's back and forward buttons move between lessons, and the address can be copied as a link.
- An unknown ID opens the first lesson with a short notice instead of a blank page, and the address is corrected.
- `embed` hides only the course navigation bar and introduction. The lesson title, objective, controls, footer and licensing information stay visible.
- `course-route.logic.js` owns reading and writing the hash; it has no DOM access and is tested in Node. `tutorial.build.js` applies it to the page.

Embedding example (expected Pages address; to be confirmed after the first deployment, issue #22; publication is described in `docs/ARCHITECTURE.md`, "Public pages"):

```html
<iframe src="https://hcatoolkit.github.io/calculogic-motionlab/artist-tutorial/index.html#eyes&embed" title="Eye construction" loading="lazy" style="width:100%;height:1000px;border:0"></iframe>
```

In embed mode the course shows a short note under the lesson objective:

- whether the browser lets the frame save changes (an embedding website's frame may be denied storage; where it is allowed, some browsers keep it separately for each embedding website and others do not);
- an **Export character JSON** button (head and body), which uses the combined lesson's existing export, so the character can be kept in every lesson;
- a link that opens the same lesson in the full course in a new tab, for importing a character or continuing with other lessons.

If the embedding page sandboxes the frame, it needs `allow-scripts` and `allow-downloads` for the course and its exports, and `allow-popups` for the full-course link, which opens a new tab.

A hash that names an element of the page itself rather than a lesson (for example the licensing terms appended to the generated page) is treated as an in-page link: the page scrolls there and opens it, and the current lesson is kept.

## Play-first opening (#35)

The course opens on a finished character to play with before it explains how the character is built.

- **Lesson.** `explore` ("Explore a finished character") is the first lesson, in its own opening chapter before *I · Construct the head*. Opening `index.html` without a lesson ID now shows it; every existing lesson ID is unchanged, so published links and embeds keep their lessons.
- **Same workspace, finished presentation.** It reuses the combined character workspace (`kind: 'combined'`) with every control available. Its `presentation: 'finished'` in `course.knowledge.js` asks the body view to show the resolved character (head, face, ears, contours, feet) instead of the construction guides. The layer presets still switch to *All guides* or *Masses & joints*, so the construction is one click away.
- **One character.** Changes made here are the shared character used by every lesson, so a visitor starts the guided lessons with the character they made. Nothing new is stored.
- **Ownership.** `course.knowledge.js` owns the lesson and its presentation; `body/body.build.js` applies a presentation to its existing layers. No geometry, renderer or saved-character format changes.
- **Not in this slice:** in-lesson previews of each region's result, a separate preview renderer, or new presets.

## Contour refinement and view controls

The underlying 6.4-head baseline, regional circles and ovals, body presets, joint positions and shared V4 head remain intact. The connecting outline now consumes shared shoulder-top, underarm, waist, hip-side and groin anchors. Shoulder and neck curves meet at a shared endpoint; the torso and outer thigh meet at the same hip-side anchor. Arm curves join at an offset elbow reference rather than pinching into the joint center. Knee and calf transitions are built from relative segment distances. The small hand and foot silhouettes remain placeholders, not detailed anatomical construction. Six new experimental outline parameters adjust shoulder roundness, trapezius slope, rib fullness, waist transition, hip transition and joint softness. Default value 1 is a proposed starting basis; these controls do not change the skeletal or mass coordinates. Older version-1 JSON profiles acquire defaults for these new fields; no schema bump is required for additive optional parameters.

The combined body lesson can display shared facial features and ears independently, off by default; the existing head tutorial retains its own rendering. Body-only presets do not overwrite head settings. Regional focus and zoom change only the SVG viewport; Save full SVG exports the uncropped view with selected layers. The one-step cumulative experiment no longer displays a disabled construction slider. Body sliders are grouped by region. The previous independent scroll areas have been replaced by the shared drawing stage described below. Mobile uses stacked panels.

## Regional contour stations and shared diagram interface

This slice preserves the head geometry, construction circles, reference ovals, joint centers, dimensional defaults and body presets. It replaces the limb outline curves (including the default outline) with an experimental shared local-segment construction. `BodyGeometry.contourStations` takes two attachment endpoints, a longitudinal segment, side, width, fullness position, distal taper and softness. It returns cubic segments and inspectable fullness/taper points. The broad reference is placed at an adjustable fraction of the attachment span; the distal reference is at 82% of that span. Taper is the fraction of reference width at the distal station. The broad reference is not guaranteed to be the global maximum of the outline, since endpoints may be wider. Gold station markers are an independent visualization layer, off by default. The upper arm, forearm, thigh and calf each have their own three additive profile parameters. They affect outlines, not joint centers or construction ovals. Older JSON profiles acquire defaults; the previous release remains available separately for comparison. Extreme combinations, contour crossings and anatomical fidelity still require artistic review.

`diagram.build.js` and `diagram.build-style.css` provide shared fit, zoom and sticky diagram behavior. Head fit uses visible SVG geometry rather than the background rectangle; body fit uses visible geometry or regional focus. Zoom changes only the viewport. Both lessons retain their state and re-fit when shown. Head controls are grouped by region. The drawing stage stays visible during desktop document scrolling; controls no longer have their own scrollbar. The full SVG export behavior remains separate from the viewport.

## Construction-derived arm study (#35)

Status: **removed from the active construction** in the construction reset's arm joints phase (#70; see "Arm joints (phase 2)"). This section and its subsections describe that research as it was built; its code (`ArmConstruction`, `ArmStudy`, `ArmStudyParameters`, `ArmProfileGeometry`) is kept in the history, last on `main` at `d0c6b8f`. The Arm forms lesson now draws the rebuilt joint chain and joints only. The shared modules it used (`LimbConstruction`, `ConstructionShape`, `ConstructionPath` and others) stay, for the leg study.

The Arm forms lesson builds its arm outline only from construction relationships. Its former ovals, connecting contours and stations have been retired in that lesson; the derived joints, masses and contours are now the ordinary construction. Choose **Contour study** to isolate the silhouette, or **Derived contour study** to inspect all its relationships. The combined character and saved character schema are unchanged. The leg study is described [below](#construction-derived-leg-study-experimental-35).

### Construction principle: joint-anchored masses

Every mass constructed over a joint is anchored by its proximal tip to the joint's proximal boundary, on the segment axis (joint center − axis × joint radius), and extends distally along that axis. Width and length change the mass without moving the tip or the joint, so narrowing a mass never pushes its cap away from the joint. Full containment of the joint is secondary: it is reported, not enforced. With the tip shared, a joint of radius r fits inside a mass of semi-axes a (along the segment) and b exactly when a ≥ r and b ≥ √(a·r). Where the mass is narrower, the joint and mass boundaries intersect, and the joint's arc may form part of the outline. A mass shorter and narrower than its joint lies within it, touching only at the tip. The study names which of the three relationships holds. The arm and leg studies apply this now; later joint-anchored masses are to follow it when their regions are reworked. The existing thigh and calf ovals are unchanged.

### Ownership and stages

The geometry is split between shared construction modules and the regional definition that uses them:
- `body/construction/planar-vector.logic.js` (`PlanarVector`) owns planar vector arithmetic, and `body/construction/resolution-cache.logic.js` (`ResolutionCache`) owns reuse of a resolved construction; the caller owns the cache key.
- `body/construction/construction-shape.logic.js` (`ConstructionShape`) owns single-form primitives: evaluating a shape, its boundary level, support, containment and boundary crossings, and the anchoring and seating rule (a mass anchored by its proximal tip on its joint's proximal boundary, containment reported, not enforced). It knows no chain, body part or study.
- `body/construction/construction-path.logic.js` (`ConstructionPath`) owns pieces and paths: lines, arcs on a shape and conics, their exact directions, exact cutting and reversing, lengths and trimming along the curve (numerical approximations: a 64-segment polyline and bisection on it), and turns at joins, kept as two operations (an open path's interior joins; a closed contour's joins including the last back to the first). Each kind of piece implements its own evaluation, direction, cutting and reversal; every operation that takes pieces, including those that read only their ends (`gaps`, `real`, trimming by nothing), refuses a piece of any other kind. A conic is cut exactly, by the blossom of its homogeneous control points, and put back in standard form: the cut starts and ends where the original is at the two cut positions and follows the same curve, but its own parameter is not a linear rescaling of the original's, as it is for lines and arcs.
- `body/construction/study-parameter.contracts.js` (`StudyParameterContract`) owns the shape a study input is defined by, `{key, default, domain, control}`, and derives the study's defaults, validation and panel controls from an ordered list of definitions. The domain (positive, the unit interval, or non-negative) is where an input is valid; the control's range is presentation only, so in-domain values beyond a slider resolve. Inputs are checked in definition order, and an input a study does not define is not read. The definitions are enforced, not only described: each list is declared through `define`, which refuses unknown or missing fields, empty or duplicate keys, an unknown domain, a default outside its domain or its control's range, and a control whose bounds or step are not finite, whose step does not fit its range, or whose range leaves the domain (the domain may be wider; values beyond the slider stay valid). The definitions are `body/studies/shoulder-construction.knowledge.js` (the shared shoulder's `shoulderJoint` and `upperLength`), `body/studies/arm-study.knowledge.js`, `body/studies/leg-study.knowledge.js` and `body/studies/neck-shoulder-study.knowledge.js`.
- The transition operation: `body/operations/transition-operation.logic.js` (`TransitionOperation`) holds the tangent corner and the tangent fillet (a conic from one point to another along given directions, its control point at the tangents' corner, its weight the curvature, with the straight chord and a limitation code where the tangents do not meet). `body/operations/transition-operation.contracts.js` (`TransitionOperationContract`) keeps four parts of an operation apart: the **configuration** an instance sets (each input's meaning, domain, default presentation range and consumer: the region, which interprets it to choose the execution inputs, or the execution, which receives it unchanged), the **execution** inputs the implementation is called with (geometry: points and directions; metadata: identity and relationship; and the configuration inputs it consumes), the **result** fields and the **limitations**. It validates an operation's definition, an instance (its fields, a default and label per configuration input, and a presentation that only narrows the contract's), a call and a result against the definition it is given. For the tangent fillet, the extent is configured and interpreted by the region, and the curvature is configured and passed to the operation; the implementation refuses any other input, the extent included, and a curvature outside its domain. Domains are judged at the execution boundary by the same rule as in study validation (`StudyParameterContract.domainRefusal`), which the implementation supplies to the contract's check, so the contracts still depend on nothing. `body/operations/transition-operations.knowledge.js` (`TransitionOperationCatalog`) is the static, ordered catalog: `tangentFillet` with references to its contract and implementation. It is checked where it is defined: its entries, each contract's structure, and each configuration input's domain and presentation range under the study parameter contract. The neck study's three instances (`transition`, `neckJunction`, `shoulderJunction` in `body/studies/neck-shoulder-study.knowledge.js`) are resolved through it; their parameters, domains and controls derive from the instance and the contract, and each runs the operation with its own inputs. The fillet reads only endpoints, directions and curvature: the transition's extent is a share of its tangent rails, a junction's a share of the neighbouring boundaries, and the region decides which.
- Rails: `body/operations/transition-rails.logic.js` (`TransitionRails`) holds the rail-based use of a transition operation, which the neck-to-shoulder and pelvis-and-hip studies both make (review of PR #67). From two anchors, each leaving along its form's direction, the rails run to the corner where the tangents meet. The extent is the share of the rails, from the corner back toward the anchors, that the fillet takes over: 0 keeps the corner, 1 reaches the anchors. The fillet is the resolved operation's own implementation. It returns the pieces, the corner, the fillet's ends and the limitation, whether the rails do not meet or the fillet itself is limited. Which anchors, identities, labels and spans a transition has stays regional.
- Candidates: `body/construction/construction-candidate.logic.js` (`ConstructionCandidate`) assembles a candidate from its pieces (ends meet, no piece inside another form, turns, validity) and holds the selection rule: a chosen resolved candidate is the contour, a chosen unresolved one is unresolved, and neutral offers the resolved candidates for comparison; selection never changes validity. `body/construction/construction-candidate.results.js` (`CandidatePresentation`) draws pieces (exact lines and arcs; conics as polylines through evaluated points), a selection's states, markers and control polygons, and words a candidate's state. The neck study consumes both; the limb studies' own selection is unchanged (see the known discrepancy below), and they draw their pieces through `CandidatePresentation`.
- Hosting: each lesson lists the studies it hosts, by study identity (`BodyLessonStudies` in `body/catalog.knowledge.js`), so the catalog loads without the studies' modules; `BodyFigures.studies(lesson)` in `body/body.results.js` resolves the identities when a lesson is drawn and refuses one that no study defines. A study is defined by its own modules: its text and inputs (`body/*-study.knowledge.js`) and its presentation (`body/studies/limb-study.results.js` for `LegStudy`, `body/studies/neck-shoulder-study.results.js` for `NeckShoulderStudy`), which give its view choice, how it resolves against the body build, its report, its layers and their names, and its drawing. `body/body.results.js` draws a lesson's own forms and then each hosted study; `body/body.build.js` routes the panel's state (each study's view choice and inputs, kept by study) and holds no study-specific configuration or wording. The panel shows one block per hosted study, so a lesson can host more than one; each lesson hosts one today. Studies hosted together that list the same input definition describe one construction. `StudyParameterContract.host` resolves one value for each such input, which `body/body.results.js` applies to drawing and to the page's reports alike, and it refuses different supplied values. A joint reference that two hosted studies both draw, such as the hip, is drawn once.
- `body/studies/limb-construction.logic.js` (`LimbConstruction`) owns the two-segment limb geometry: the chain's construction from those primitives, belt outlines, the traced exterior, crossings, crease candidates, corners and selection. A chain is three joints on two segments, with one mass anchored on each of the first two joints and optional regional profile support forms. It knows no joint or mass by name and holds no anatomical assumption.
- `body/studies/shoulder-construction.logic.js` (`ShoulderConstruction`) owns the shoulder joint's radius and the shoulder mass's dimensions. The arm study and the neck-to-shoulder study both took the shoulder from it; since the arm joints phase (#70) only the neck-to-shoulder study does, as research, and the rebuilt arm sizes its own joints (`body/studies/arm-joints.logic.js`).
- `body/studies/arm-construction.logic.js` (`ArmConstruction`) owned the arm: its joints (shoulder, elbow, wrist), masses (shoulder, forearm), their dimensions, the study's research inputs and the overlap orders. It described the arm as a chain and called the shared construction. Removed in the arm joints phase (#70).
- `body/studies/leg-construction.logic.js` (`LegConstruction`) owns the leg in the same way: hip, knee and ankle; thigh and calf masses; their dimensions, inputs and overlap orders. Nothing in it is derived from the arm's dimensions or anatomy.

The stages are:
1. **Construction** (`construct`): joint circles and anchored masses, and for each pair its minimum containing half-width, whether it contains the joint, and where their boundaries cross.
2. **Relationships and candidates** (`relate`):
   - **Region outlines.** Each region (shoulder joint, shoulder mass and elbow joint; elbow joint, forearm mass and wrist joint; with the arm profile support forms) has a belt outline. This is the boundary of the region's convex hull: retained boundary arcs joined by common tangents. When one form contains the region's other forms, the outline is that form's whole boundary.
   - **Exterior.** The exterior is traced around both region outlines as one closed loop. An arc both outlines retain, such as the elbow joint's at the outer elbow, is treated as one shared boundary and never as a crossing.
   - **Crease candidates.** Where the outlines cross at the inside of the bend, two crease candidates continue each outline into the other region, to the end of the piece it was on.
   - **No crease is a valid result.** When the outlines do not cross, or the segments are collinear (straight, up to floating-point rounding), there is no inside of the bend to crease. The exterior is still the resolved contour; the result reports `crease: {derived: false, reason}`, and no interior line is made up. `problems` holds only genuine failures, such as an exterior trace that does not close, and a result with problems is not drawn as a contour.
   - **Corners.** Every turn between exterior pieces is measured: tangent joins and shared arcs are smooth, so sharp turns occur only at crossings.
3. **Visibility** (`select`): a manually chosen planar overlap order selects among the candidates.
   - *Upper arm nearer* keeps the upper-arm line through the crease.
   - *Forearm nearer* keeps the forearm boundary.
   - *Neutral* is an unresolved study: both candidates are drawn dashed, and neither is the contour.

`resolve` keeps the last resolved construction, so a change of overlap order or layers reuses it instead of rebuilding. Nothing is derived while none of the study's layers is visible.

### Rendering and inputs

- **Rendering.** `body/studies/limb-study.results.js` draws exactly what the logic derives, as exact SVG lines and elliptical arcs. Each piece of geometry is its own layer: derived joint references (the joint circles the study uses, which follow its resolved joint-radius inputs), anchored masses and support forms, common tangents, contact points and tips, intersections and shared boundaries, retained boundary arcs, the exterior contour, the interior (crease) contour and derived fullness/taper stations. Segments carry `data-segment` and `data-relationship`.
- **Research inputs.** The **Derived study** panel holds these inputs, which are view state and are not saved with the character:
  - overlap order;
  - shoulder and elbow joint radius;
  - shoulder and forearm mass length.

  Mass widths come only from the Shoulder and Forearm mass scale controls. The contour-width factors size the corresponding profile supports, not the anchored masses. The panel reports each anchored mass's half-width against its minimum containing half-width, and every sharp exterior turn. All arm lesson proportion controls feed the derived construction.
- **What it shows at the default proportions.** The anchored masses are narrower than the containment requirement: shoulder 0.42 versus 0.54, forearm 0.32 versus 0.39. The regional support forms extend the same hull toward the distal stations. The exterior is continuous, and the inner elbow crease is a crossing of the regional outlines. The lesson starts with the upper arm nearer the viewer as a display hypothesis; other overlap choices remain available.
- **Not applied yet.** No independent artistic curve adjustments; the controls act on the geometric forms and the derived contour follows them.
- **Not yet built:** in-lesson interactive previews, other regions, overlap inferred from a pose, or a general contour engine.

### Arm lesson adoption

**Trial 1 (#72, implemented for review):** Separate the three profile controls for each arm segment. Contour width sizes only its fullness support (relative to the anchored mass width); fullness position moves only that support along its segment; taper size is independently relative to the same anchored mass width. This separation is of the input forms: the selected exterior is still one envelope, so a wider or moved fullness form may change a neighbouring tangent or obscure a taper support. The arm retains the upper taper at 82% of the shoulder–elbow span with its 8% longitudinal semi-axis. The trial places the forearm taper at 74% of the elbow–wrist span with a 16% semi-axis, extending its proximal reach from 74% to 58% while keeping its distal reach at 90%. This makes the form a longer transition support rather than a wrist-adjacent station. Keep the shoulder cap in the construction (the shoulder control still shapes it) but do not duplicate the shoulder joint guide with its dotted support ellipse. Keep the one shared elbow transition guide and the wrist joint alone. No saved key, range, anatomical mass, joint or other regional solver changes. The owner can compare the trial against #71 before adopting it.


The Arm forms lesson replaces the legacy shoulder/forearm ovals, joint guides and connecting curves with its derived construction. The combined character and other lessons retain their existing renderers and the saved character schema stays unchanged. This is a scoped adoption of the arm study, not the integration of all regions (#51, #52).

- The skeleton supplies the three unchanged joint centres. The study draws the joint shapes, anchored masses and the one resolved exterior; the ordinary guide and contour presets select these layers. Fullness/taper markers use the derived exterior, not the legacy cubic stations.
- The arm region owns a profile made from its joint-anchored ellipse and two additional elliptical support forms along its segment. The contour-width factor multiplies the anchored mass width only when calculating the fullness support; the taper is independently relative to that same mass width. The shared shoulder definition receives the unchanged character mass scale, joint scale and mass-length inputs; the neck and arm apply it to their own reference poses. Neither contour width nor rounding changes the shoulder/forearm mass, joint or seating. The fullness support is centred at the chosen segment fraction and has that width; the taper support uses the region’s independently defined station and longitudinal span described in Trial 1. The support parameters are defined in the arm study knowledge. These are contour relationship supports, not additional anatomical masses or separate outlines. The common belt hull uses all the forms; it may bridge over a support or another joint, so the selected exterior's width at a station is a derived result, not an independent displacement. The displayed station points are intersections of the resolved exterior with the station's transverse line.
- Shoulder roundness extends an elliptical contour-cap support along the upper-arm axis; joint softness places a distinct circular contour-transition support outward along the elbow bend bisector. The shoulder cap has its centre at the shoulder joint; the elbow support has a fixed width relative to the elbow joint and variable outward extent. Neither replaces or scales the joint or its seated mass. The upper and forearm hulls share the same elbow support geometry so their outer transition is one arc. These are explicit planar contour-envelope approximations, not a free smoothing of the resolved line. The saved controls retain their roles in all lessons (contour width, fullness, taper and rounding); legacy renderers still calculate those relationships with their existing curves rather than the derived support construction.
- The shared limb solver accepts an optional list of named support forms for each region; it derives the same tangents, retained arcs and union, and the study draws their guides (the shoulder cap guide is omitted to avoid duplicating the joint reference). The arm supplies its own profile parameters and owns the station calculation. To avoid computing unnecessary tangent points during distance queries, the shared shape primitive exposes the same support height without point allocation. For the repeated union/crease distance queries, the limb solver computes the coarse support heights once per hull evaluator; the angular refinement is unchanged. The leg supplies no additional forms. Layer and overlap selection never change geometry.
- Acceptance: every exposed arm proportion control changes the derived exterior across its slider range; profile width, fullness, taper and rounding controls preserve the actual joints, masses and seating, and the saved-character fixtures check the new arm rendering digests alongside the unchanged combined and leg digests. All arm presets and stages show only derived masses/contours; the old layer flags cannot draw the old arm. Other lessons retain their snapshot and saved dimensions.

## Construction-derived leg study (experimental, #35)

An opt-in study in the Pelvis and leg forms lesson that builds each leg's outline from the same construction as the arm, with the leg's own definitions. The pelvis, buttocks, existing thigh and calf ovals, connecting contours, contour stations, feet and saved characters are unchanged, and the new layers start hidden. Both legs are drawn; each is resolved on its own.

- **Joints.** Hip, knee and ankle. The joint radii are the existing leg's (the hip reference circle, the knee and ankle radii of the selected basis), scaled by the hip and knee joint inputs. The hip joint and the thigh mass are the shared hip definition.
- **Thigh mass.** Anchored by its proximal tip on the hip joint's boundary, on the femur axis. Its default length reaches the distal end of the existing thigh oval, 1.10 of the femur from the hip center, so it extends past the knee; its half-width is the existing thigh radius times Thigh mass scale. This preserves the existing regional dimension as the starting basis and is open to review.
- **Calf mass.** An elongated mass anchored by its proximal tip on the knee joint's boundary, on the shin axis, like the forearm. Its default length reaches the distal end of the existing calf oval, 0.57 of the shin from the knee center; its half-width is the existing calf radius times Calf mass scale. Separate muscle masses are deferred until this simpler construction proves insufficient.
- **Hip.** The hip joint's arc contributes to the thigh outline only where the boundary relationships put it there; it is not forced into the outline. How the thigh joins the pelvis, buttocks and crotch is the pelvis-and-hip study's (below), hosted in the same lesson; the two studies share the hip joint and thigh mass (`body/studies/hip-construction.logic.js`) and their two inputs, and neither reads the other's solver.
- **Knee.** The overlap order defaults to neutral (both crease candidates drawn dashed, neither is the contour); *Thigh nearer* and *Calf nearer* select by the same principle as the elbow.
- **Straight legs.** A standing leg is nearly straight (the default knee bends 4.9°). An exactly straight leg has no inside of the bend and no inner crease: the exterior is still the resolved contour, and the knee joint stays an independently toggleable reference. In the default construction a nearly straight leg still has a crossing on each side of the knee; the one toward the bend is the crease, so the result approaches the straight one continuously and differs only in that labeling. No threshold for "looks straight" is applied.
- **Ankle and foot.** The ankle is the distal joint; the foot placeholder is unchanged.
- **What it shows at the default proportions.** Both masses are narrower than containment: the thigh mass is 0.72 and would need 0.83; the calf mass is 0.48 and would need 0.77. The hip joint's arc is part of the outline at the top of the thigh. Because the thigh mass extends past the knee, its boundary crosses the calf outline on both sides of the knee: the inner crease turns 23.9° and the outer knee 14.0°. A thigh wide enough to contain both its joints (Thigh mass scale 1.3, or the Feminine study basis) makes the thigh outline the mass's own boundary.
- **Inputs.** The Derived study panel shows the leg's inputs in this lesson: knee overlap order, hip and knee joint radius, thigh and calf mass length. They are view state, kept per lesson and not saved. The status reports each leg's bend, each mass's half-width against its minimum containing half-width, the sharp exterior turns, and, when there is no inner crease, why. In the leg lesson, controls that shape only the existing connecting contours are labeled "existing outline only".
- **Not applied yet.** No artistic adjustment; no pelvis, buttock or crotch integration; no foot construction.

## Construction-derived neck-to-shoulder study (experimental, #51)

An opt-in study in the Central body forms lesson that builds the outline from the neck to the shoulder from construction relationships, beside the existing curves. It is #51's second slice: frontal, planar and local to the study. The existing neck, shoulder and torso drawing, the legacy imported construction and saved characters are unchanged; the new layers start hidden and the study is drawn from the Attachments step (8). Choose **Derived contour study** or turn on its layers.

**References (layer 1).** All come from the standing figure (`BodyGeometry.build`) and the study moves none of them: the neck root on the jaw (the head's `neckRoot`, as the existing neck curve uses it), the neck reference's centre, half-width and half-height, the neck base on the midline (its lowest point), the shoulder joint and the upper-arm segment of each side.

**Masses (layer 2).**
- **Neck mass:** the existing neck reference ellipse.
- **Shoulder mass:** the shared shoulder definition (`body/studies/shoulder-construction.logic.js`) applied to the standing side: anchored by its proximal tip on the shoulder joint's boundary, on the upper-arm axis, with the arm study's default dimensions. The arm study's bent pose is not used.
- **Trapezius mass** (mass and combination hypotheses): an ellipse whose axis runs from the neck base to the shoulder joint centre, with a study-local half-width in neck half-widths.

**Relationships (layer 3).**
- **Head–neck tangent.** The neck side is the tangent from the neck root to the neck mass, then the neck mass's boundary down from that tangency. Where the neck is no wider than the jaw, the tangency is the neck's widest point and the side is vertical. Where it is wider (a small head on a large body unit), the tangent reaches the neck mass above its widest point.
- **What a transition has.** A transition between two forms is described by four separate things:
  - its *attachments*, where it leaves each form;
  - its *extent*, how far along the neighbouring boundaries it spreads;
  - its *curvature*, how it bends within that extent;
  - its *arc length*, which is measured and never set.
- **Why extent needed its own construction.** In the first construction of this slice, the conic's endpoints were the attachments. Extent and attachment were then one quantity: spreading the transition meant moving its attachments. Arc length followed from attachments and curvature, so a length control would have duplicated them. The study now uses a bounded alternative:
  - *Rails:* from each attachment, the form's tangent continues to the corner where the two tangents meet.
  - *Fillet:* a conic tangent to both rails replaces the corner. The extent e (0–1) places the fillet's ends on the rails: e = 0 keeps the corner, and e = 1 spans from attachment to attachment, which is the first construction.
  - The attachments, the extent and the curvature are each adjusted without moving the others. No arc-length control was added, and no other mass is reshaped.
- **Trapezius hypothesis.** The trapezius is studied as a hypothesis, not assumed. Each hypothesis is a candidate contour from the neck root to the shoulder mass's lateral side, where the upper-arm outline would continue:
  - *Transition:* no trapezius mass. The contour leaves the neck side at an attachment and joins the shoulder mass at another, by the rails and the fillet above. The fillet is a conic (a rational quadratic) whose weight is the curvature: 0 is a straight line between the fillet's ends, with a corner at each; larger weights bend it toward the corner. The neck attachment runs from the neck mass's widest point (0) up to the neck root (1). Below the widest point, the neck boundary already turns inward. The shoulder attachment runs from the mass's proximal tip (0) to its medial side (1).
  - *Mass:* the contour follows the neck, trapezius and shoulder mass boundaries and turns where they cross.
  - *Combination:* the same trapezius mass, joined to the neck side and to the shoulder mass by transitions at the two crossings. Each transition has a fillet tangent to both boundaries. Its extent is a share of the neighbouring boundaries:
    - on the neck side, the path from the crossing up to the neck root;
    - on the trapezius, half of its retained arc for each junction;
    - on the shoulder mass, its arc from the crossing up to the mass's proximal tip.
  - The combination's attachments are the crossings, so they follow the masses; it has no attachment controls. It shares the mass hypothesis's trapezius half-width.
  - **Each junction owns its extent and curvature.** The neck–trapezius and trapezius–shoulder junctions are separate relationships: an artist may want a gradual junction at the neck and a tight one at the shoulder, or the reverse. Adjusting one junction never changes the other junction, a mass or a crossing. The defaults equal the transition's (extent 0.6, curvature 1), so the default construction is unchanged.
  - **The one relationship between the junctions** is the trapezius side they share. Each may take only its own half of it, so they never compete for it; at extent 1 both reach its middle and meet there, and the status says so. Where the shoulder crossing lies beyond the shoulder mass's tip, the shoulder junction takes none of the shoulder boundary, and the status says that too. Neither case adjusts another input.
  - A junction at extent 0 keeps its crossing's corner. Both at 0 are the mass hypothesis exactly.
- **Limitation of a construction.** Where the two tangents do not meet ahead of the transition, this construction (a conic tangent to both) cannot connect the boundaries there. The status says so and adds that another kind of curve is not ruled out. It is a limitation of this construction, not a proof that no tangent curve exists.
  - The same limitation is reported where the rails meet but the fillet itself cannot connect its ends, for instance at an extent so small that its ends lie within the operation's tolerance of the corner. Until the review of PR #67 the transition hypothesis dropped the fillet's limitation and reported itself resolved; it now carries it, through the shared rails (`TransitionRails`).
- **Overlap and containment.** The shoulder mass's containment of its joint is reported as in the arm study. Every candidate piece is checked against the forms it is not drawn on: a piece that passes inside another form makes its candidate unresolved.

**Stages.** `body/studies/neck-shoulder-construction.logic.js` (`NeckShoulderConstruction`) keeps the limb studies' stages without the two-segment chain. It uses the shared primitives (`ConstructionShape`'s shape evaluation, anchoring, seating and boundary crossings; `ConstructionPath`'s pieces, lengths, trimming and open-path turns) and the shared shoulder:
1. **Construction** (`construct`): references and masses for one side.
2. **Relationships** (`relate`): for each hypothesis, its candidate pieces, attachments, tangents and corners, crossings, the turn at every join, the measured lengths, and every relationship that does not resolve. Whether a candidate resolves is decided here.
3. **Selection** (`select`): selection never changes whether a candidate resolved.
   - A chosen candidate that resolves is the contour. A chosen candidate that does not resolve is drawn as unresolved, never as the contour.
   - *Neutral* selects none. Resolved candidates are offered for comparison: dashed, coloured by hypothesis, and marked "resolved, not selected". Only candidates that do not resolve are drawn and reported as unresolved.

`resolve` keeps both sides' last constructions, so a change of hypothesis or layers reuses them. Nothing is derived while none of the study's layers is visible.

**Reported, never corrected.** A relationship that does not resolve is named in the status and the candidate stays unresolved. No input is corrected, and no other form is reshaped to make it resolve. The transition inputs never change a mass. The trapezius half-width never changes the transition hypothesis. Legitimate downstream resolution does change with them: the contour, the attachments that follow from the masses, and the reported lengths and turns.

**Layers and inputs.**
- **Layers:**
  - derived joint reference (the shoulder joint the study uses);
  - study masses;
  - attachment points and references (neck root, head–neck tangency, the shoulder end, the attachments and the transitions' ends);
  - attachment tangents and corners (the rails and the combination's control polygons);
  - intersections (the crossings);
  - retained boundary arcs;
  - the derived exterior contour;
  - candidates for comparison (resolved, not selected);
  - unresolved candidates.

  Segments carry `data-segment`, `data-relationship` and `data-candidate`; compared pieces carry `data-comparison`, unresolved ones `data-unresolved`.
- **Inputs:** the **Derived study** panel holds:
  - the trapezius hypothesis (neutral, transition, mass or combination; default neutral);
  - neck attachment (0.25) and shoulder attachment (0);
  - transition extent (0.6) and transition curvature (1), for the transition hypothesis;
  - the combination's neck junction extent and curvature, and its shoulder junction extent and curvature (0.6 and 1 each);
  - trapezius half-width (0.5).

  They are view state, kept per lesson and not saved. Mass dimensions come from the existing controls: Neck mass scale and neck width, Shoulder mass scale (Arm forms lesson) and the shoulder span. In this lesson, `trapezius` and `shoulderCurve` are labeled "existing outline only": they shape the existing curves, and the study does not read them.

**What it shows.** Measured with the classical default proportions, right side, unless stated. "Smooth" below means the joins of a resolved candidate whose curvatures are positive. A curvature of 0 draws a straight line between a fillet's ends, with a corner at each, on purpose.

- *Transition.* Chord between the attachments 1.95. The table gives the arc length from attachment to attachment and the fillet's length for each extent, at curvature 1:

  | Extent | Arc length | Fillet length | Joins |
  |---|---|---|---|
  | 0 | 2.53 | 0 | one corner |
  | 0.3 | 2.41 | 0.64 | smooth |
  | 0.6 (default) | 2.29 | 1.27 | smooth |
  | 1 | 2.12 | 2.12 | smooth |

  Curvature at the default extent: 0 gives 2.18, 2.5 gives 2.38, with the fillet's ends unchanged. Toward the shoulder mass's medial side, the shoulder tangent turns toward the neck side's direction. The corner moves far below and the transition dips: 7.04 at shoulder attachment 0.5 and 32.3 at 0.8. From 0.9 the tangents do not meet, and this construction cannot connect them.
- *Mass.* It always turns sharply where the forms cross: 143.1° at the neck and 77.7° at the shoulder at the default proportions, and 98°–144° and 67°–79° across the bases. Contour length 4.06. A trapezius half-width of 1.2 neck half-widths crosses the neck above the reach of its side, and the candidate is unresolved.
- *Combination.* The same masses as the mass candidate. Lengths at curvature 1:

  | Neck junction extent | Shoulder junction extent | Length | Joins |
  |---|---|---|---|
  | 0 | 0 | 4.06 | the mass candidate's two corners |
  | 0 | 0.6 | 4.00 | one corner, 143.1° at the neck crossing |
  | 0.6 | 0.6 (defaults) | 3.66 | smooth |
  | 1 | 0.1 | 3.57 | smooth |
  | 0.1 | 1 | 3.91 | smooth |
  | 1 | 1 | 3.50 | smooth; the junctions meet at the trapezius side's middle |

  At the default proportions, the neck junction may take 0.91 of the neck side, each junction 0.91 of the trapezius side (its half), and the shoulder junction 0.26 of the shoulder mass's boundary up to its tip. A neck junction curvature of 0 draws straight lines with corners of 40.1° and 46.7°. The combination is unresolved where the mass candidate is, and at half-width 1.2.
- *Sweeps.* 16 constructions (the 15 bases and the legacy construction) × both sides × body unit 0.01, 0.05, 0.4, 1, 1.8, 20 and 1e7: 224 configurations, with default study inputs, run two ways.
  - **Primary: each basis at its own height** (the legacy construction at 6.4). This keeps each basis's intended starting proportions.

    | Candidate | Resolved | Unresolved at 20 | Unresolved at 1e7 |
    |---|---|---|---|
    | Transition | 172 / 224 | 22 | 30 |
    | Mass | 172 / 224 | 22 | 30 |
    | Combination | 164 / 224 | 30 | 30 |

    - Every configuration from 0.01 to 1.8 resolves for all three.
    - All three are unresolved in 22 configurations at 20 and 30 at 1e7 for one cause: the jaw's neck root lies within the neck mass, so no head–neck tangent exists. Only the legacy construction resolves at 1e7.
    - The combination is unresolved in 8 more configurations at 20, where the neck side's tangent and the trapezius mass's tangent do not meet ahead of the junction (the limitation above). Only the legacy construction resolves the combination at 20.
  - **Additional: every basis at the default height of 8.** This tests heavily modified characters, not each basis's intended proportions. Transition 206 / 224, mass 206 / 224, combination 156 / 224. The extra combination cases include the super-chibi basis stretched to 8, on both sides at every body unit from 0.01 to 1.8: there the trapezius and shoulder tangents do not meet ahead of the junction.
  - Across both sweeps, with the default junctions and three uneven pairs (1 and 0.1, 0.1 and 1, and both at 1 with curvatures 3 and 0.2), 1,792 runs raised no exception and gave no non-finite turn. The largest turn at a smooth join is 4.2e-12° for the transition and 8.0e-10° for the combination.
- *Evidence so far.* The mass candidate's sharp corners count against using the intersecting boundaries alone as the contour. They do not count against a trapezius mass: joined by junctions with positive curvature, the same mass gives a smooth contour, and each junction can be gradual or tight on its own. The transition hypothesis also gives a smooth contour, with no trapezius mass. Which hypothesis the combined character should use is not decided here; the comparison is recorded for review.

**Not built in this slice:** integration into the combined character, saved transition parameters, a general transition framework, the torso below the shoulder, curriculum changes and artistic refinement (layer 5).

## Construction-derived pelvis-and-hip study (experimental, #51)

An opt-in study in the Pelvis and leg forms lesson. It builds the outer hip and the crotch from construction relationships, beside the existing curves and beside the leg study. It is #51's third slice: frontal, planar and local to the study. It is the second regional consumer of the construction operation model (below). The existing pelvis, buttock, thigh and contour drawing, the legacy imported construction and saved characters are unchanged.

**Hosting.** The lesson hosts two studies: the leg study, then this one (`BodyLessonStudies.legs`: `leg`, `pelvisHip`). Each keeps its own inputs, view choice, report and drawing. Both use the standing figure's own legs (`BodyGeometry.build`), so the hip joint and the thigh mass they share are the same construction, in the same coordinates.

**References (layer 1).** All come from the standing figure, and the study moves none of them:
- the pelvic centre;
- for each side, the hip joint centre and the thigh segment (hip to knee);
- the crotch height on the midline (`crotchY`).

**Masses (layer 2).**
- **Pelvic mass (experimental):** the existing pelvic ellipse, as the lesson draws it: centre (0, `pelvisY`), half-width `pelvisRX`, half-height `pelvisRY`. `pelvis` is not reclassified, and the ellipse is not assumed to be the final pelvic mass. Four things are kept apart, and their disagreement is reported as evidence for slices 5 and 7, never reconciled here:
  - the ellipse's dimensions;
  - the nominal pelvic half-width `pelvisHalf`, which sizes the heart-shaped guide and the joint spacing;
  - the hip joint positions;
  - the contour the study resolves.
- **Hip joint and thigh mass:** the shared hip definition, `HipConstruction` (`body/studies/hip-construction.logic.js`), which the leg study also uses. It owns:
  - the hip joint radius;
  - the thigh mass's length and half-width;
  - the thigh's anchoring by its proximal tip on the hip joint's boundary, on the thigh segment.

  It depends on no study's solver.
- **Buttock mass:** the existing buttock ellipse. Its geometry moved verbatim from the lesson's drawing into `BodyGeometry.buttock` (`body/body.logic.js`). The drawing (`glutes` in `body/body.results.js`) and the study now read that one definition. Its scaling and the drawn SVG are unchanged.

**Shared inputs.** The hip joint radius scale and the thigh mass length scale (`hipJoint`, `thighLength`) belong to the shared hip form.
- They are defined once, in `body/studies/hip-construction.knowledge.js`, and both studies list the same definitions.
- The lesson's hosting boundary holds one value for an input whose definition the hosted studies share (`StudyParameterContract.host`, applied in `body/body.results.js` to the drawing and to the page's reports). A value supplied for either study is the value for both. Different supplied values are refused, naming the studies and their values, so the leg study and this study never build different hips or thighs. Each study evaluated on its own still takes its own values.
- The page (`body.build.js`) keeps its panels in step with that boundary: setting a shared input in either study's panel sets it for both, and resetting either restores both.
- The hip joint both studies draw is drawn once, by the first hosted study (the leg study). A later study draws a joint reference only where no hosted study has drawn it; two drawings of one joint at different sizes are refused.
- Every other input stays local to its study. There is no general registry.

**Relationships (layer 3).** Each side is built on its own; the left is the mirror of the right.
- **Outer hip.** A candidate contour runs from an upper endpoint on the pelvic boundary down to the thigh mass's widest lateral point, where the thigh outline continues.
  - *Upper endpoint:* on the pelvic ellipse, at the pelvic attachment. It is measured along the boundary from the ellipse's widest point (0) up to its top (1). The waist and thorax above it are slice 5.
  - *Lower end:* the thigh mass's widest lateral point.
  - **Hypotheses**, as in the neck study:
    - *Transition:* the buttock mass is not part of the contour. The contour leaves the pelvic boundary at the upper endpoint and joins the thigh mass at a thigh attachment, measured along the thigh's lateral boundary from its widest point (0) up to its proximal tip (1). It uses tangent rails and a fillet: the catalog's `tangentFillet`, instance `transition`. Its extent is a share of the rails; its curvature is the fillet's conic weight. Where the buttock mass reaches beyond this contour, the report says so, without judging it.
    - *Buttock mass:* the contour follows the pelvic, buttock and thigh boundaries and turns where they cross. The crossings are the first pelvis–buttock crossing below the upper endpoint, then the first crossing of the buttock's boundary with the thigh's lateral side.
    - *Combination:* the same masses, joined at the two crossings by two `tangentFillet` instances (`pelvisJunction`, `thighJunction`). Each junction owns its extent and curvature, and neither reads the other's. A junction's extent is a share of its neighbouring boundaries:
      - for the pelvis junction, the pelvic boundary from the crossing up to the upper endpoint;
      - for the thigh junction, the thigh boundary from the crossing down to the lower end;
      - for each, its own part of the retained buttock arc (next item).
    - *Neutral* selects none and offers the resolved candidates for comparison.
  - **The buttock span rule is regional.** The retained buttock arc runs from the pelvis crossing up over the buttock's highest point, out to its most lateral point (the hip's widest point), and down to the thigh crossing.
    - The pelvis junction may take the arc up to its highest point. There the boundary still rises out of the notch it makes with the pelvic boundary, so a junction bending across the notch can follow it. Beyond the highest point, the boundary turns down, away from the pelvic tangent.
    - The thigh junction may take the arc from its most lateral point down to the thigh, where the buttock narrows into the thigh.
    - The part between the highest and the most lateral point is the buttock's own bulge, and neither junction takes it. So the junctions never compete for the arc. Where the two points coincide, both junctions at extent 1 meet there.
    - Where the arc does not rise from the crossing, the pelvis junction has no buttock span. Where the arc never reaches its most lateral point, the thigh junction has none.
    - This is the pelvis's own rule, with its own justification. It is not the neck study's trapezius midpoint rule, which stays the neck's. A first construction divided the arc at its most lateral point alone. The pelvis junction then had to follow the boundary past its highest point, where the two tangents no longer meet, so the combination did not resolve at the classical defaults.
  - Where the upper endpoint lies inside the buttock mass, the buttock and combination candidates are unresolved, and the status says so.
- **Crotch.** A central crotch reference sits on the midline at `crotchY`, where the contour is horizontal by symmetry.
  - From it, a crotch junction (a fourth `tangentFillet` instance, `crotch`) runs to the thigh mass's medial boundary, then down the medial side to its widest point. Each side mirrors the other.
  - Its attachment on the thigh is measured along the medial boundary from the widest point (0) up to the proximal tip (1). The junction owns its attachment, extent and curvature.
  - Where the thigh's tangent at the attachment does not meet the horizontal ahead of it (an attachment above the crotch height), the construction cannot connect them, and the status says so.
  - The crotch is checked against the pelvic mass and both thighs. It is not checked against the buttock mass, which lies behind the pelvis and the thighs.
  - The crotch resolves or not independently of the outer hip: no outer-hip input changes it, and no crotch input changes the outer hip.
- **Thigh relationship.** The thighs are classified, never adjusted, from the gap between their medial extents:
  - *separated*: a positive gap;
  - *touching*: no gap;
  - *overlapping*: a negative gap.

  The default gap is evidence, not an invariant. A crotch piece that passes inside the other thigh is reported, and its candidate is unresolved.
- **Reported, never corrected.**
  - The hip joint's containment in the thigh mass is reported as in the leg study.
  - Every candidate piece is checked against the forms it is not drawn on. A piece that passes inside one makes its candidate unresolved.
  - No input is corrected and no form is reshaped.
  - The transition inputs never change a mass.
  - The buttock mass changes only the relationships that depend on it: the buttock and combination candidates. It never changes the transition or the crotch.

**Integration endpoints (for slice 4).** The study reports, per side, the point and unit tangent of each place where a combined character would join it:
- the upper endpoint on the pelvic boundary;
- the lower end on the thigh's lateral side;
- the crotch reference;
- the medial attachment on the thigh, and the medial end at the thigh's widest medial point.

The study does not read the leg study's solver. A test compares the endpoints with the leg study's resolved contour for five bases on both sides:
- The lower end, the medial attachment and the medial end lie on arcs of the leg study's exterior, on the thigh mass.
- The upper endpoint and the crotch reference do not. The leg's exterior around the hip is the hip joint's arc and its tangents to the thigh, not the pelvis, so it departs from both the thigh ellipse and this study there.

Slice 4 therefore starts from measured agreement on the thigh and from a known gap at the hip. Nothing joins the two studies here.

**Stages.** `body/studies/pelvis-hip-construction.logic.js` (`PelvisHipConstruction`) keeps the neck study's stages:
1. **Construction:** references and masses.
2. **Relationships:** each candidate with its attachments, tangents and corners, crossings, turns and measured lengths, and every relationship that does not resolve.
3. **Selection:** which outer-hip candidate is the contour. Selection never changes whether a candidate resolved. The crotch is not a hypothesis: it is the contour where it resolves and unresolved where it does not, whatever the outer-hip choice.

The module consumes the shared primitives, the transition operation catalog, the shared candidate semantics and presentation, and the shared hip. Its instances and other inputs are in `body/studies/pelvis-hip-study.knowledge.js`; its drawing and report are in `body/studies/pelvis-hip-study.results.js`.

`resolve` keeps both sides' last constructions. Its key holds the values it reads, as derived values: the pelvic ellipse, the buttock mass, both hip joints and thigh segments, the thigh's dimensions, the detail unit and the crotch height. Nothing is derived while none of the study's layers is visible.

**Layers and inputs.**
- **Layers:**
  - derived joint references;
  - study masses (pelvis, buttock and thigh);
  - attachment points and references;
  - attachment tangents and transition control;
  - intersections;
  - retained boundary arcs;
  - the derived exterior contour;
  - candidates for comparison;
  - unresolved candidates.

  The joint, intersection, retained and exterior layers are the leg study's layers too. Turning one on shows both studies' constructions together.
- **Inputs** (the **Derived study** panel):
  - the outer hip hypothesis (neutral, transition, mass or combination; default neutral);
  - the shared hip joint radius scale and thigh mass length scale (1 each);
  - pelvic attachment (0.75) and thigh attachment (0);
  - the transition's extent and curvature (0.3 and 1);
  - each combination junction's extent and curvature (0.3 and 1 each);
  - the crotch attachment (0.1), extent (0.6) and curvature (1).

  They are view state, kept per lesson and not saved. The defaults come from the sweep below:
  - At an outer-hip extent of 0.6, the transition crosses the thigh's proximal end, and the junctions' tangents stop meeting, in many more configurations. At 0.3, as many resolve as at any smaller tested extent.
  - Crotch attachments above 0.1 rise above the crotch height in the compact bases.
  - The crotch extent changes no resolution in the sweep.

  Mass dimensions come from the existing controls: the pelvic reference sets the pelvic ellipse, Buttock mass the buttock mass, and Thigh mass scale the thigh's width. In this lesson, `hipCurve` and `thighContour` are labeled "existing outline only".

**What it shows.** Measured with the classical default proportions, right side, unless stated.
- *Pelvic evidence.* The ellipse's half-width is 0.84, the nominal pelvic half-width 1.81, and the hip joint lies 1.30 from the midline. The outer hip candidates reach 1.99 (transition), 1.91 (mass) and 1.91 (combination). The ellipse is narrower than the joints it should carry, and the heart-shaped guide is wider than any construction here.
- *Transition.* Smooth throughout. Arc length 4.94 from the pelvic boundary to the thigh. The buttock mass reaches beyond this contour.
- *Buttock mass.* It turns 70.0° at the pelvis–buttock crossing and 55.0° at the buttock–thigh crossing.
- *Combination.* Smooth at the default extents (0.3 each). The buttock's own bulge, 1.35 long, is kept between the junctions. Every pair of junction extents from 0 to 1 (0, 0.3, 0.6 and 1 each) resolves.
- *Crotch.* Smooth. Arc length 1.98 from the crotch reference to the thigh.
- *Thighs.* Separated, with a gap of 0.57.
- *Sweeps.* 16 constructions (the 15 bases and the legacy construction) × both sides × body unit 0.01, 0.05, 0.4, 1, 1.8, 20 and 1e7: 224 configurations, with default study inputs.
  - **Primary: each basis at its own height** (the legacy construction at 6.4).

    | Candidate | Resolved |
    |---|---|
    | Transition | 196 / 224 |
    | Buttock mass | 186 / 224 |
    | Combination | 142 / 224 |
    | Crotch | 196 / 224 |

    At body unit 1, everything resolves except the following:
    - the transition in the super-chibi basis and the legacy construction (it passes inside the thigh's proximal end);
    - the combination in the older-child and adolescent bases (the pelvis junction's tangents do not meet) and in the legacy construction (the thigh junction's tangents do not meet);
    - the crotch in the super-chibi basis (its tangents do not meet) and in the cartoon basis (the pelvic ellipse reaches below the crotch height, so the crotch's rail passes inside it).
  - **Additional: every basis at the default height of 8.** Transition 196 / 224, mass 116 / 224, combination 72 / 224, crotch 210 / 224.
  - Every configuration in the thighs' classification is separated.
  - No run raised an exception or gave a non-finite turn. The largest turn at a smooth join is 1.4e-12° for the transition, 1.6e-12° for the crotch and 3.7e-9° for the combination.
- *Known discrepancy in the buttock mass, recorded, not corrected here.* Where a basis has no detail-scaled reference (the classical, naturalistic, compact and anime bases, and the legacy construction, which does not scale with the body unit), the buttock's half-height is a fixed 0.86 × Buttock mass × the pelvis height, while its width follows the nominal pelvic half-width. In those four bases, away from body unit 1, the buttock is out of proportion with the figure: at body unit 0.01 its half-height is 0.86 on a pelvic ellipse of half-height 0.0084. Every unresolved buttock-mass candidate in the primary sweep is in those four bases. The geometry moved verbatim and the drawn guide is unchanged; its correction belongs to a later change of the buttock mass.
- *Evidence so far.*
  - The transition gives a smooth outer hip in most configurations with no buttock mass at all. Where it fails, it crosses the thigh's proximal end, because the pelvic ellipse is too narrow to clear it.
  - The buttock mass alone turns sharply at both crossings.
  - Joined by junctions with positive curvature, the same buttock mass gives a smooth outer hip that keeps its own bulge. Each junction can be gradual or tight on its own.
  - Which hypothesis an artist should prefer is not decided here. The pelvic ellipse's disagreement with the joints and the nominal width is the strongest finding, and it belongs to slices 5 and 7.

**Delivery, in this slice's pull request.**
1. This documentation.
2. `HipConstruction` and the shared hip parameter definitions, extracted from the leg study with no change in behavior.
3. The leg study's resolution cache key gains the missing `detailUnit`, which the hip joint radius reads, with a test.
4. The buttock geometry, moved verbatim into `BodyGeometry` with no change in behavior.
5. The study itself: its panel, drawing and report, its tests and the generated pages.
6. Review corrections (review of PR #67): one value for each shared input at the hosting boundary, with the shared hip joint drawn once; and the rail-based transition extracted into `TransitionRails`, used by both regional studies, which now report the fillet's own limitation.

**Not built in this slice:**
- integration into the combined character;
- saved transition parameters;
- a general transition framework;
- the heart-shaped guide as a mass;
- the waist and thorax;
- the feet;
- the buttock mass's scaling discrepancy;
- the stylized-basis width discrepancy (#52);
- curriculum changes (#53, #60);
- artistic refinement (layer 5).

## Reproduce

From this directory:

```bash
node generate.mjs
```

```bash
node head/generate.mjs
```

```bash
node body/generate.mjs
```

```bash
node --test course.test.mjs head/profile.test.mjs body/body.test.mjs ../demos/research.test.mjs
```

Current verification: 84 tests pass (75 artist tests, including 4 curriculum tests, 2 lesson-link tests and 1 licensing test, and the 9 original spatial research tests), and the three generated pages (`index.html`, `head.html`, `body.html`) regenerate byte for byte. The verification counts in the dated sections below record each earlier slice when it was made; they are history, not the current result.

## Construction reset (#70)

Status: plan. **It changes no construction yet.** The "Current state" table and the descriptions of today's arm record current implementation reality; everything else is the plan. Each later step is its own pull request.

Classification: Normative, for the rules, the phase gates and the parameter dispositions. Where "Development progression", "Contours from construction" or "Construction model and control ownership" below disagree with this section, this section governs.

### Why

Two separate errors made the arm worse with each change:

1. **The joints and masses did not match the owner's drawings**, even before #69. Measured by eye against `reference-drawings/arm-stages.png`, the joints are about half the drawing's size relative to their segments, the shoulder mass is a long narrow oval hanging below its joint instead of a round mass enclosing it, and the forearm mass is thin, with the elbow joint showing outside it. Contour changes cannot correct wrong masses.
2. **Controls determined the construction.** The arm's profile controls were inputs to the legacy outline (`BodyGeometry.contourStations`). When #69 made the derived arm the Arm forms construction, it introduced support forms (fullness, taper, shoulder cap and elbow transition) and wired those controls to them, so each control had something to move. #70, opened after #69 merged, made "every control visibly changes the derived contour" an acceptance criterion, and #73 refined the existing support forms. The owner never drew those forms.

The reset fixes both: the construction is rebuilt from the drawings, phase by phase, and controls follow the approved construction.

### Rules

- **The drawings are the specification.** `reference-drawings/` settles which forms exist and how they relate. A form in the construction traces to a drawing or to an owner decision recorded in an issue or pull request; a form with neither is not added. Sizes read from the drawings are provisional until the owner approves them.
- **The construction determines the controls.** A control exists to adjust a relationship the owner has approved. No form is added so that a control has something to move.
- **No silent remapping.** An existing parameter never takes on a different meaning to keep its slider working. Until its proper responsibility is established, it stays inert.
- **Owner approval gates each phase.** Each phase is its own pull request, and the next phase starts only after the owner approves the previous one visually. Passing tests is necessary but does not show that the construction matches the owner's method.
- **No premature generalization.** Each region's specification names its own relationships. An anatomical relationship becomes a shared operation only after two approved regions use it. Proven general mathematics (planar vectors, tangents, arcs, path tracing) may be reused from the start.
- **Nothing is restored automatically.** An existing module (`LimbConstruction`, `TransitionRails`, `ShoulderConstruction` and others) is used only where an approved specification calls for the relationship it computes, not because it was used before.

### Phases

| Phase | Settles | Approved by |
|---|---|---|
| 1. References | Skeleton, joint positions and proportions. An audit against the drawings: only what is wrong changes. | Audit report |
| 2. Joints | Joint sizes and placement | Checkpoint images |
| 3. Masses | Each mass's shape, size and orientation, and which joint it holds and how | Checkpoint images |
| 4. Basic contours | Tangents, intersections, and where the contour stays open (for example the armpit), from the approved joints and masses only | Checkpoint images |
| 5. Contour refinement | Localized departures from the basic contour, such as muscle definition, indentation and taper, each with a position, extent and curvature | Checkpoint images |
| 6. Integration | Connections between regions, and adoption in the combined character | Checkpoint images |
| Later research | Alternative constructions and anatomical variation | Not in the active construction |

Phases 1 to 3 are done for each region before any region returns to contours. The order of work:

1. Reference drawings in the repository (#74, #76). Done.
2. This plan.
3. Arm: audit the references (findings under "Arm reference audit (phase 1)").
4. Arm: joints, approved (proposal under "Arm joints (phase 2)").
5. Arm: masses, approved.
6. The other regions (legs, torso, neck and shoulders), phases 1 to 3 each.
7. Contours, refinement and integration, region by region.

### Visual checkpoints

Each phase's pull request shows a fixed set of renders, the same set every time, so an approval means the same thing from one phase to the next:

- **Reference pose:** the construction drawn over the owner's drawing. Only this render is compared with a drawing. The whole overlay uses one transform (a translation, a rotation and a uniform scale), recorded in the pull request with how it was chosen. Segments, joints and forms are never moved or scaled separately to line them up, so differences in joint positions, segment proportions and pose (for example the elbow angle) stay visible. The audit reports how far each joint centre lies from the drawing's.
- **Other poses and proportions:** both ends of each approved proportion control, one stylized basis with a small detail scale (for example Chibi style), and at least two other elbow angles (rendered by a development script, because the lesson's bend is fixed). These are not compared with a drawing of a different pose. They show that the approved relationships still hold, for example that the shoulder mass still encloses its joint.

The set for each region is recorded in the pull request for its audit. A later change that alters an approved checkpoint render shows the before and after in its pull request for the owner's review; it is never accepted silently.

### Parameter disposition

A disposition belongs to a construction that reads a parameter, not to the saved key. The same key can be inert for the rebuilt arm while a legacy outline still reads it. Each parameter gets one recorded outcome for each construction the reset rebuilds:

| Outcome | Meaning |
|---|---|
| **Inert** (the default) | The rebuilt construction does not read it. Saved profiles keep the key, load it and save it again unchanged, and other constructions that read it are not affected. Where the rebuilt construction is shown, the control is hidden or labelled inactive, so it does not look broken. |
| **Map** | The owner approves a new meaning in a pull request that states the old meaning, the new one and how saved values are read. |
| **Retire** | The owner approves removing the key. Older files that contain it still load; the key is ignored and reported. |

Current state, checked against the source at `main` `ca6f912`. The legacy arm and leg are drawn by `arm()` and `leg()` in `body/body.results.js`, the legacy torso by `torsoContour()` there. Whole-figure proportions draws the legacy skeleton, joints and masses (from its Anatomical masses step) but no outlines, so the outline controls have no effect there.

| Parameters | Read today by | Disposition |
|---|---|---|
| `upperFullness`, `upperContour`, `upperTaper`, `foreFullness`, `foreContour`, `foreTaper` | Legacy arm outline (`contourStations`), in Combined body construction. Derived arm support forms (`ArmProfileGeometry` in `body/studies/arm-study.knowledge.js`), in Arm forms. | Rebuilt arm: inert. Legacy arm outline: unchanged until the arm's integration. |
| `shoulderCurve` | Legacy arm outline, in Combined body construction. The legacy torso contour's shoulder cap, in Central body forms only: Combined body construction suppresses that cap, so there it reaches the drawing through the legacy arm outline alone. Derived shoulder cap support form, in Arm forms. The neck-to-shoulder study lists it as legacy and does not read it. | Rebuilt arm: inert. Legacy arm and torso outlines: unchanged until their regions' integration. |
| `jointSoftness` | Legacy arm outline, in Combined body construction. Legacy leg outline, in Pelvis and leg forms and Combined body construction. Derived elbow transition support form, in Arm forms. | Rebuilt arm: inert. Legacy outlines: unchanged until integration. Legs: decided in the leg audit. |
| `arm`, `forearm` | Legacy shoulder and forearm ovals, in Whole-figure proportions and Combined body construction. Half-width of the derived shoulder and forearm masses, in Arm forms. `arm` also places the underarm anchor (`outlineAnchors` in `body/body.logic.js`), where the legacy torso's side line starts (Central body forms and Combined body construction) and the legacy arm outline ends (Combined body construction); it widens the legacy torso's shoulder cap (Central body forms only); and it sets the width of the shared shoulder mass the neck-to-shoulder study uses. The Masculine study, Feminine study and Anime stylized presets set it (1.15, 0.9 and 0.85; Masculine and Anime stylized also set `forearm`, to 1.1 and 0.85). | Rebuilt arm: decided in its masses phase. Legacy readers: unchanged until integration. Neck-to-shoulder study: handled as "What is shown during the rebuild" requires. |
| `armLength`, `upperArmLength`, `forearmLength` | Segment lengths of the arm skeleton (`body/body.logic.js`, `body/proportions.logic.js`), in every lesson that draws the arm. | Decided in the arm audit (phase 1): kept unless the audit finds them wrong. |
| `hipCurve` | Legacy torso contour at the hip, in Central body forms and Combined body construction. Not read by the leg or pelvis-and-hip studies, which list it as legacy. | Decided in the leg audit. Legacy torso contour: unchanged until integration. |
| `thighFullness`, `thighContour`, `thighTaper`, `calfFullness`, `calfContour`, `calfTaper` | Legacy leg outline, in Pelvis and leg forms and Combined body construction. Not read by the leg study, which lists them as legacy (the pelvis-and-hip study also lists `thighContour`). | Decided in the leg audit. Legacy leg outline: unchanged until integration. |

The arm study also has four research inputs, which are not character parameters and are not saved: `shoulderJoint` and `upperLength` (the shared shoulder definition in `body/studies/shoulder-construction.knowledge.js`, which the neck-to-shoulder study uses at their defaults), `elbowJoint` and `foreLength` (`body/studies/arm-study.knowledge.js`). `shoulderJoint` and `elbowJoint` are decided in the arm's joints phase, `upperLength` and `foreLength` in its masses phase: each becomes a character parameter, stays a study input or is removed.

**Since the arm joints phase (#70).** The table above is the state before the rebuild. Arm forms no longer has a derived arm, so nothing in that lesson reads the arm profile controls, `shoulderCurve`, `jointSoftness`, `arm` or `forearm`; the rows' legacy readers in the other lessons, and the neck-to-shoulder study's shoulder, are unchanged. `shoulderJoint` and `elbowJoint` are retired from the rebuilt arm, and `foreLength` went with the derived arm; `upperLength` remains for the neck study ("Arm joints (phase 2)").

The presets whose basis has a detail scale below 0.75 (Super chibi, Chibi and Cartoon style; Newborn, Infant and Toddler development) set `upperTaper`, `foreTaper`, `thighTaper`, `calfTaper` and `jointSoftness`. Their values are kept, and the legacy outlines keep reading them; the rebuilt arm does not.

#70 asked for every one of its controls to change the derived contour. This plan withdraws that requirement; whether #70 is revised or closed is the owner's decision.

### What is shown during the rebuild

- **Only approved geometry is active in a rebuilt lesson.** The arm's joints phase makes the rebuilt arm the Arm forms construction. From then on, that lesson shows only stages the owner has approved. A stage not yet rebuilt and approved (masses, contours) is unavailable there; it is not drawn from the old construction. The support forms leave the active construction in that same pull request.
- **Legacy drawings elsewhere stay as they are.** The legacy arm, leg and torso in Central body forms, Pelvis and leg forms, Whole-figure proportions and Combined body construction are unchanged until each region's integration.
- **Shared definitions change only with their consumers handled.** `ShoulderConstruction` (`body/studies/shoulder-construction.logic.js`) is used by the arm study and by the neck-to-shoulder study. A pull request that changes the shoulder joint or mass first says what happens to the neck study: it keeps the current shoulder definition as research, or it leaves the lesson as deferred research. The neck is not rebuilt early, and the neck study is never changed silently.

### Known disagreements for the audits

Found by eye while comparing the drawings with the construction. Each audit confirms or corrects them; nothing here is decided yet.

- **Shared proximal tip.** "Contours from construction" says a mass is never extended past its joint to contain it. In `arm-stages.png` the shoulder mass encloses the shoulder joint and is slightly larger than it, and the forearm mass holds the elbow joint.
- **Arm contour.** The drawing's contour is open between the top of the shoulder and the armpit, where the arm meets the torso; the derived arm closes it.
- **Legs.** `leg-stages.png` has no thigh mass. Its masses are the two pelvis lobes, each with a hip joint at its outer top, and calf masses hanging from the knee joints. The leg study (`body/studies/leg-construction.logic.js`) has a thigh mass anchored at the hip.

### Deferred research

These stay as described in their own sections, as research. Their implementations are taken out of the active construction as part of the reset; whether their code is kept unused or removed is decided in the pull request that takes them out.

- The arm's support forms: fullness, taper, shoulder cap and elbow transition (introduced in #69, refined in #73, `ArmProfileGeometry`). They leave the active construction in the arm's joints phase.
- The neck-to-shoulder study (Central body forms, #51 slice 2).
- The pelvis-and-hip study (Pelvis and leg forms, #51 slice 3).

### Arm reference audit (phase 1)

Status: approved by the owner in #79, with the decision to keep the proportion bases and length controls. **No construction changed.** The lesson's arm skeleton (`armStudy` in `body/body.logic.js`) was compared with the first stage of `reference-drawings/arm-stages.png`.

**Method.** Each joint in the drawing was measured by fitting a circle to its stroke (`body/audits/arm-reference.knowledge.mjs` records the values and the method). The overlay uses one transform for the whole drawing: rotation 0°, because both are upright front views; the drawing's shoulder centre on the lesson's; and one scale, from the drawing's shoulder-to-elbow distance to the lesson's upper-arm length, since the drawing has no other length to scale by. The elbow and wrist are free to differ. The renders are made by `body/audits/arm-reference-audit.build.mjs`:

- `body/audits/arm-reference-overlay.svg`: the lesson's reference pose (the Classical artistic preset, the lesson's opening character) over the drawing, with the fitted joint circles and the joint-centre differences.
- `body/audits/arm-reference-checkpoints.svg`: the arm's checkpoint set, each case beside the reference pose.

**Findings.**

| Reference | Drawing | Lesson (Classical artistic preset) | Finding |
|---|---|---|---|
| Upper arm direction, from vertical | 18.4° | 18.2° | Matches. The lesson's directions (`-0.87, 2.65` and `1.82, 1.11` in `armStudy`) follow the drawing. |
| Forearm direction, below horizontal | 31.7° | 31.4° | Matches. |
| Elbow centre | | 0.5% of the upper-arm length from the drawing's | Matches. |
| Bone line | Joins the joint centres | Joins the joint centres | Matches. |
| Forearm length ÷ upper-arm length | 0.710 | 0.629 | Differs: the lesson's wrist centre lies 7.7% of the upper-arm length short of the drawing's. |

The pose and the skeleton follow the drawing; only the forearm proportion differs. The lesson's segment lengths come from the selected preset's proportion basis and height. Across the presets the forearm ratio ranges from 0.553 (Toddler, 5H) to 0.776 (Super chibi, 2H). Two presets match the drawing: Balanced compact (6.4H, 0.718) and Cartoon (4.5H, 0.715). Under "Owner reference drawings", sizes read from a drawing are informative, so this is a difference to decide, not an error.

**Recommendation.** Keep the reference pose, the bone line, the proportion bases and the three length controls (`armLength`, `upperArmLength`, `forearmLength`) as they are. The drawing's forearm proportion is already represented by existing bases (Balanced compact and Cartoon), so the Classical basis is not changed to match it. Owner decision on review: keep the bases and the length controls.

**Measured for phase 2, not decided here.** Joint radius ÷ upper-arm length, drawing against lesson (Classical artistic preset): shoulder 0.169 against 0.083, elbow 0.102 against 0.052, wrist 0.058 against 0.028. The lesson's joints are about half the drawing's size. The lesson's joint radii follow the basis's detail unit, not the segments, so the ratio varies by preset: shoulder radius ÷ upper-arm length is 0.082 (Heroic) to 0.088 (Naturalistic) in the realistic adult presets, 0.108 in Balanced compact (radius 0.32, upper arm 2.96) and in Chibi (radius 0.147, upper arm 1.36), and 0.151 in Super chibi, the only preset near the drawing's 0.169. Phase 2 decides what a joint's size is relative to.

**The arm's checkpoint set.** Every later arm phase renders these cases, with that phase's forms:

- reference pose (Classical artistic preset), the only case compared with the drawing;
- `armLength` 0.85 and 1.15, `upperArmLength` 0.8 and 1.2, `forearmLength` 0.8 and 1.2, each on the Classical artistic preset;
- the Balanced compact (6.4H) preset, which matches the drawing's forearm proportion, and the Chibi (3H) preset, which has a small detail scale. Each is the preset as choosing it in the lesson sets it (basis, height and its other values), not its basis at the classical height;
- the elbow 30° more bent and 30° straighter than the reference pose (drawn by the audit script, because the lesson's bend is fixed).

In phase 1 each case keeps its relationships: the bone line joins the three joint centres, the segment directions stay those of the reference pose (except in the two elbow cases), and each length follows its control.

**Reproduce.** From the repository root:

```bash
node docs/diagrams/anatomical-construction-research/artist-tutorial/body/audits/arm-reference-audit.build.mjs
```

It rewrites the two SVG files byte for byte; they embed the drawing, so they display on their own.

### Arm joints (phase 2)

Status: the joint proposal was approved on review of #81 at `cd4b086`; the Arm forms lesson now draws the rebuilt joints, for the owner's review of the completed lesson. The segment relationships below are the approved ones.

**What a joint is.** A circle centred on a joint centre of the approved reference pose (`armStudy` in `body/body.logic.js`, phase 1). Phase 2 settles only its size. No mass, support form, station or contour reads or extends the joints in this phase.

**Size.** Each joint's radius is a fixed fraction of one arm segment's length, read from the first stage of `reference-drawings/arm-stages.png` (`body/studies/arm-joints.knowledge.js`):

| Joint | Follows | Radius ÷ that segment | Radius ÷ upper arm, drawing | Today (Classical artistic) |
|---|---|---|---|---|
| Shoulder | upper arm | 0.169 | 0.169 | 0.083 |
| Elbow | upper arm | 0.102 | 0.102 | 0.052 |
| Wrist | forearm | 0.0815 | 0.058 | 0.028 |

- These ratios are the drawing-derived default proportions, not a permanent limit on how a character's joints may vary. The drawing sets the starting proportions; it cannot settle every variation. Independent joint sizing, if it is wanted later, is a new control for the owner to approve with the relationship it adjusts, not a return of the retired radius scales below.
- The shoulder and elbow are the two ends of the upper arm, so they follow its length; the wrist ends the forearm, so it follows the forearm. The drawing shows one arm, so it cannot tell these choices apart; these were approved over the alternative of every joint following the upper arm, which would match the drawing's wrist in every preset but leave the forearm length control without effect on it.
- In the Classical artistic preset the proposed wrist is 0.051 of the upper arm, smaller than the drawing's 0.058, because that preset's forearm is shorter than the drawing's (phase 1). In Balanced compact, whose forearm matches the drawing, it is 0.058.
- Today's joints are fixed multiples of the detail unit (0.32, 0.20 and 0.11), so they ignore the segments: about half the drawing's size in the realistic presets, and relatively larger in the stylized ones (shoulder 0.108 of the upper arm in Chibi). The proposed joints keep the drawing's relationship in every preset, and change only when a length control or a preset changes a segment.

**Controls.**
- `armLength`, `upperArmLength` and `forearmLength` (kept in phase 1) size the joints through their segments.
- The study inputs `shoulderJoint` and `elbowJoint` (radius scales, not saved) are **retired** from the rebuilt arm: the drawing fixes each joint's size relative to its segment, and no approved relationship needs a separate scale. They are not character parameters, so no saved file contains them. `shoulderJoint` stays defined in `ShoulderParameters` for the neck-to-shoulder study, which uses its default. `elbowJoint` and `foreLength` were defined only by the derived arm study and are removed with it; `upperLength` stays in `ShoulderParameters` for the neck study.
- `arm`, `forearm`, `shoulderCurve`, `jointSoftness` and the six arm profile controls are not read by the joints. They stay **Inert** for the rebuilt arm, as the parameter table records. Their saved values are kept: profiles load and save them unchanged, and the legacy drawings in the other lessons still read them.

**The shared shoulder definition.** The rebuilt arm does not use `ShoulderConstruction`. The neck-to-shoulder study keeps it unchanged, as research, so its shoulder joint stays 0.32 detail units until the neck and shoulder region's own joints phase. Until then the two studies' shoulder joints differ; this is recorded, not resolved.

**Renders** (`body/audits/arm-joints-audit.build.mjs`, with the phase 1 transform unchanged). Every checkpoint cell has the same size, taken from the extents of all cases' joints, so no case is clipped:

- `body/audits/arm-joints-overlay.svg`: the proposed joints (blue) and today's (grey, dashed) on the reference pose, over the drawing and its fitted joint circles (orange).
- `body/audits/arm-joints-checkpoints.svg`: the arm's checkpoint set with the proposed joints, each over today's.

The checkpoint set is defined once, in `body/audits/arm-audit.logic.mjs`, which both audit scripts read; the phase 1 renders are unchanged by that.

**The lesson** (as "What is shown during the rebuild" requires):
- Arm forms has two steps: **Joint chain** (the bone line) and **Joints** (the bone line and the approved joints). Its former Anchored masses, Derived contours and Contour study steps are gone until their phases are approved.
- The lesson offers only the views it can draw (All guides and Hide all; the Masses & joints and Contour study buttons are hidden there), and its panel explains the joint stage instead of the shared text about contour stations (`presets` and `explore` in its catalog entry). The other lessons keep their buttons and text.
- **The length controls are a hierarchy** (`ArmJoints.pose` in `body/studies/arm-joints.logic.js`). Each segment is its preset length times its scales: the upper arm times the overall arm scale (`armLength`, labelled "Overall arm scale") and the upper-arm scale, the forearm times the overall arm scale and the forearm scale. The overall scale therefore enlarges or shrinks whatever arm the other two have made and keeps its proportions exactly; each segment scale leaves the other segment alone; no control changes another's value. `BodyGeometry.armStudy`, which the earlier lessons and the phase 1 audit use, is unchanged: it takes its segments from the standing figure, whose joints have a fixed sideways offset, so there the overall scale is only close to proportional (within about 1%).
- The lesson's frame is set by the selected preset, not fitted to the drawn arm (`frame: 'drawing'` in its catalog entry; `armFrame` in `body/body.results.js`). It holds every joint of every combination of the three length controls' slider limits, so moving any of them visibly resizes the arm instead of being cancelled by the fit. Changing the preset sets a new frame; Fit returns to it. Line widths and centre marks follow the preset's own arm, so they do not change with the sliders.
- The lesson shows only `armLength`, `upperArmLength` and `forearmLength`, and hosts no derived study.
- The derived arm study (`ArmConstruction`, `ArmStudy`, `ArmStudyParameters`) and its support forms (`ArmProfileGeometry`) are removed from the code; the history keeps them. `LimbConstruction` stays, because the leg study uses it, and `ShoulderConstruction` stays for the neck-to-shoulder study, unchanged.
- Legacy drawings elsewhere (Whole-figure proportions, Central body forms, Combined body construction) are unchanged.

**Reproduce.** From the repository root:

```bash
node docs/diagrams/anatomical-construction-research/artist-tutorial/body/audits/arm-joints-audit.build.mjs
```

## Development progression (proposed)

Status: proposed, tracked in #35 and the integration milestone #51. Nothing below is built until its slice lands. Where this section disagrees with "Construction reset (#70)" above, the reset governs. Existing lesson IDs stay, so published links keep working.

### Teaching order

The course opens with the combined character to play with, then explains how it is built. Each region follows the same stages, using that region's own references (joint chains only for limbs):

| Stage | Head | Arm | Torso |
|---|---|---|---|
| References | axes, square, diamond and facial grid | joint chain | central axis and landmarks |
| Masses | cranium and facial forms | shoulder and forearm masses | thorax, waist and pelvis |
| Boundary relationships | cranial arcs and jaw connections | tangents, intersections and overlaps | connections between regional masses |
| Resolved contour | face silhouette | limb silhouette and inner lines | connected torso silhouette |
| Refinement | facial variation | fullness and definition | body-shape variation |

Proposed sequence:
0. Play with the combined workspace (built: the `explore` lesson, see "Play-first opening").
1. Foundations, including a new lesson on outlines from construction shapes.
2. Head.
3. Features.
4. Figure: proportions, then arm, legs and torso, then the combined workspace.
5. Later: hands and feet, planar posing, spatial construction.

### Contours from construction

Outlines are selected from the construction, not drawn near it. These are distinct relationships:

- **Boundary arc:** part of a mass or joint boundary becomes the outline.
- **Common tangent:** a line touching two neighbouring forms. The taper between them comes from the forms, not from a separate setting.
- **Intersection:** where a tangent or boundary crosses another form, a line ends or an inner line begins.
- **Crease or attachment:** an intentional corner, such as the inner elbow, the armpit, the crotch or the knee.

The common tangents describe the outer envelope. Inner lines come from intersections and from **overlap order**: the form closer to the viewer keeps its boundary, and lines of the farther form end at it. In the flat front view, overlap order is an explicit input. A form contained in another may have no usable tangent; containment is detected, not forced into the outline.

**Masses hug their joints: shared proximal tip.** A mass constructed over a joint shares its proximal tip with the joint: the shoulder mass starts at the shoulder joint's far edge, the forearm mass at the elbow joint's. The shared tip is the placement rule; a mass is never extended past its joint to contain it. Containment is reported (the mass contains the joint, their boundaries intersect, or the mass lies within the joint), not required.

**Artistic adjustments** (fullness, width, taper) become departures from the derived outline, not its definition.

**Head proportions stay as they are.** The chin lands on the tip of the diamond tangent to the primary circle, √2R below its center (inscribed square side √2R; face square and lower circle half of that).

### Construction model and control ownership (#51)

Status: the refined model is the target for the integration milestone (#51). **The current body construction does not follow it yet.** The table under "Control ownership" records, for each control, what the code does today, where the model places it and how the two relate, so current behavior is not mistaken for the model. The classification starts from the control audit (#52) and was checked against the source at `main` 952b753.

**Five layers.** Each layer owns one kind of decision:

| Layer | Owns | Adjusted through |
|---|---|---|
| 1. Structural references | Proportions, landmarks, axes, joint positions and attachment points | Proportion controls (#43) |
| 2. Mass geometry | Each form's dimensions, shape (rounded, elongated, tapered, where it is widest) and placement relative to its references | Mass dimensions and mass shape |
| 3. Boundary and transition relationships | Attachments, tangencies, intersections, overlap and containment; where the contour leaves one form and approaches the next, over what length and how gradually | Attachment, transition position, length and curvature |
| 4. Resolved contour | The visible boundaries and inner lines that result from layers 1–3 | Overlap order (which inner lines show) |
| 5. Artistic refinement | Line selection, emphasis and smoothing of the resolved boundary only | Refinement controls (not built, #35) |

**Rules:**
- An adjustment that changes a form belongs to layer 2. One that changes how two forms connect belongs to layer 3. Only an adjustment to the resolved visible line belongs to layer 5.
- Variation and stylization can come from layers 1, 2 and 3, not only from refinement.
- **One geometry for guides and contour:** the masses and joints that are drawn are the geometry the contour is computed from. Once a region is integrated, its guide layers draw the derived construction, and the legacy guides stay only with the legacy outline.
- The shared proximal tip stays the placement baseline. Containment is reported, never forced. An adjustment never reshapes unrelated forms to satisfy a relationship.

**Current state of the construction.** Two constructions exist side by side:
- **The combined character:** legacy oval masses, plus an outline built separately from contour stations (`BodyGeometry.contourStations`) and hand-shaped connecting curves (`body/body.results.js`).
- **The arm and leg studies:** derived outlines from joint-anchored masses, common tangents and intersections (`body/studies/limb-construction.logic.js` and its two specializations).

In the combined character, the outline is parameterized separately from the masses drawn under it, so the two can disagree. The Arm forms lesson uses only its derived construction; the leg lesson can still show the legacy ovals beside the derived study's anchored masses. The neck-to-shoulder connection has a derived study in the Central body forms lesson (slice 2), not yet integrated into the combined character; the torso and hip connections have no derived construction yet.

#### Control ownership

"Current implementation" is what the control changes in the code today. "Intended layer" is its place in the refined model. "Relationship to the model" says how the two relate, using these kinds:

| Kind | Meaning |
|---|---|
| Direct ownership | The control changes geometry in its intended layer, and nothing else. |
| Derived dependency | Other geometry also moves, through a defined construction relationship, such as forms attached below a mass moving when its height changes. This is intended, not a discrepancy. |
| Coupled responsibility | One control directly sets several independently meaningful properties. It may be intended; whether to separate them is a design decision. |
| Ownership discrepancy | The implementation changes a different property from the one the control is meant to own, such as an outline width competing with its mass's width. #51 resolves these. |
| Applicability | The effect exists but is not visible, or not relevant, in some views. This belongs to the control audit (#52), not to ownership. |

A control that affects more than one layer is therefore not, on that account, a discrepancy.

| Controls | Current implementation | Intended layer | Relationship to the model |
|---|---|---|---|
| `height`, `legShare`, `bodyScale`, `legBalance` | Head-unit landmarks: sole, crotch, knee and the body unit (`BodyProportions`, `BodyGeometry.build`) | 1 | Direct ownership. |
| `armLength`, `upperArmLength`, `forearmLength` | Elbow and wrist positions along the arm chain | 1 | Direct ownership. |
| `shoulders`, `kneeSpan`, `ankleSpan` | Shoulder, knee and ankle joint spacing | 1 | Direct ownership. Knee and ankle spacing are also proportional to the pelvic width (derived dependency, see `pelvis`). |
| `hipJoint` | Hip joint spacing, as a proportion of the pelvic half-width. The proportional bases and the legacy imported construction use different factors. | 1 | Direct ownership, with a derived dependency on `pelvis`. The leg study and the pelvis-and-hip study share an unrelated input with the same name, `hipJoint` (hip joint radius scale, defined once with the shared hip). |
| `navelOffset` | Moves the navel landmark, drawn only by the landmark guides | 1 | Direct ownership. Not visible in outline views: applicability (#52). |
| `neck`, `neckWidth` | Neck mass size; a larger `neck` places the chest, shoulders and arms lower | 2 | Direct ownership, with a derived dependency: the forms below attach below the neck. |
| `thorax` | In the proportional bases, one size factor for the thorax, waist and pelvic forms together | 2 | Coupled responsibility: one control scales three forms. Their individual width and height controls refine each. |
| `thoraxWidth`, `thoraxHeight`, `waistWidth`, `waistHeight`, `pelvisHeight` | Thorax, waist and pelvic form dimensions. The heights also place the forms below them; `pelvisHeight` also places the hip and crotch | 2 | Direct ownership, with derived dependencies through the stacking of the torso forms. The torso outline joins these forms with separately shaped curves (see `ribTaper`, `waistCurve`, `hipCurve`). |
| `pelvis` | Pelvic width; the hip, knee and ankle spacing follow it | 2 | Direct ownership, with a derived dependency: joint spacing is defined relative to the pelvic width. |
| `glute` | Buttock mass guide only | 2 | Ownership discrepancy: the outline ignores the mass it surrounds, so the hip and thigh outline cannot follow a fuller buttock form. The pelvis-and-hip study (#51, slice 3) reads the same buttock mass, so its buttock and combination candidates follow it. |
| `arm`, `forearm`, `thigh`, `calf` | Legacy oval masses. The legacy outline width also reads them, multiplied by the matching `*Contour` control. In the derived studies they scale the anchored masses directly. | 2 | Direct ownership. The outline reading the mass is a derived dependency; the competing part is `*Contour`. |
| `upperContour`, `foreContour`, `thighContour`, `calfContour` | A width factor on the legacy outline only (`contourStations`); the oval mass is unchanged | 2 (merged into the mass dimension, or a mass-shape parameter) | Resolved in Arm forms as a contour relationship: the matching factor multiplies fullness support width only; the anatomical mass is unchanged. Outside that lesson the legacy outline can still disagree with the mass; inactive in the other derived studies. |
| `upperFullness`, `foreFullness`, `thighFullness`, `calfFullness` | The position of the legacy outline's widest station along the segment | 2 (mass shape: where the form is widest) | Resolved in Arm forms: moves the fullness support form along the segment, which changes the derived hull. The actual widest contour position follows from the forms. Outside that lesson the discrepancy remains. |
| `upperTaper`, `foreTaper`, `thighTaper`, `calfTaper` | The legacy outline's width at the distal station (82% of the span) | 2 (mass shape) | Resolved in Arm forms: sets the taper support form width independently relative to the mass, at the upper distal or forearm transition station; tangents and joints determine the resulting taper. Outside that lesson the discrepancy remains. |
| `jointSoftness` | The curve-handle length between the legacy outline's stations, at every limb | 3, or 5 if it acts only on the resolved line | Undecided. Today it shapes the resolved legacy line, which fits layer 5. The transition experiments (slices 2 and 3) decide whether the intended adjustment changes how forms connect (layer 3). In Arm forms it sets the extent of a separate elbow contour-transition support, not the joint radius; inactive in the other derived studies. |
| `shoulderCurve` | A control point of the legacy shoulder-cap curve | 3 | Ownership discrepancy: it shapes a drawn curve rather than the shoulder mass's attachment to the trunk. In Arm forms it sets the extent of the contour-cap support, without modifying the shared shoulder joint or mass; inactive in the neck-to-shoulder study. |
| `trapezius` | Control points of the neck-to-shoulder curve | 3 | Ownership discrepancy, pending: a hand-shaped curve standing in for the neck-to-shoulder transition. The derived study (slice 2) treats the trapezius as a hypothesis (transition, mass or combination) and does not read this control; it is labeled "existing outline only" there. |
| `ribTaper`, `waistCurve`, `hipCurve` | Control points of the torso's connecting curves from the underarm to the waist and hip | 3 | Ownership discrepancy, pending: hand-shaped curves between independent forms (slice 5). `ribTaper` ("Ribcage fullness") scales a curve handle from the thorax width, not the thorax. `hipCurve` is drawn only by the torso renderer, so it has no effect in the legs lesson: applicability (#52). Inactive in the leg study. |
| `headWidth`, `headHeight`, `headJaw`, `headCurvature` | Proxies for the shared head profile, applied from the body page only if the body construction resolves the result | Head construction | Outside the five body layers. The head laboratory classifies its own controls (#52). |
| Derived-study inputs: joint radius scales and mass length scales (arm: `shoulderJoint`, `elbowJoint`, `upperLength`, `foreLength`; leg: `hipJoint`, `kneeJoint`, `thighLength`, `calfLength`) | Study-local inputs, not saved character parameters | 1 (joint radii) and 2 (mass lengths), once integrated | Direct ownership within the studies. They become character parameters only in their integration slice. |
| Neck-to-shoulder transition inputs: `neckAttachment`, `shoulderAttachment`, `transitionExtent`, `transitionCurvature` | The transition hypothesis's attachments, extent and curvature; study-local, not saved | 3, once integrated | Direct ownership within the study, one responsibility each: extent never moves the attachments, and curvature never moves the fillet's ends. Arc length is a derived, reported result with no control. |
| Combination junction inputs: `neckJunctionExtent`, `neckJunctionCurvature` (neck–trapezius junction); `shoulderJunctionExtent`, `shoulderJunctionCurvature` (trapezius–shoulder junction) | Each combination junction's own extent and curvature; study-local, not saved | 3, once integrated | Direct ownership per junction: adjusting one never changes the other junction, a mass or a crossing. The junctions' attachments are the crossings, derived from the masses, with no control. One relationship links the two through the shared boundary: each may take only its own half of the trapezius side, and at extent 1 both meet at its middle, which the status reports. Defaults equal the transition's. |
| `trapeziusWidth` | The trapezius mass's half-width (mass and combination hypotheses); study-local, not saved | 2, once integrated | Direct ownership. It never changes the transition hypothesis. The crossings, and so the combination's attachments, follow from it as derived dependencies. |
| Overlap order (elbow, knee) | Study-local input selecting which inner lines are kept | 4 | Direct ownership. |
| Trapezius hypothesis (neutral, transition, mass, combination) | Study-local choice of which candidate is the contour | 4 | Direct ownership. It selects among resolved candidates; it builds nothing and never changes whether a candidate resolved. Neutral selects none and offers the resolved candidates for comparison. |
| No control today | | 5 | Refinement is deferred (#35, slice 8). |

**Governing relationship, not geometry: the head–body ratio lock.** The lock (the body page's lock toggle, `setLock` in `body/body.build.js`) is not a construction control and belongs to no layer. It governs how the body unit, a layer 1 reference, responds to later head changes:
- **Unlocked:** head changes leave the body unit as it is.
- **Locked:** the body unit follows the head height in proportion from the moment of locking.

Locking and unlocking change no geometry by themselves. Locking stores the current head height (`headRef`); unlocking stores the body unit the lock reached as `bodyScale`. The landmarks and masses then respond to the body unit through their derived dependencies. It is recorded here as a character-composition rule: it governs which adjustments propagate, not what any form is.

**Not a control, but an ownership discrepancy:** in compact bases (detail scale below 0.75, from superChibi to toddler), `contourStations` blends the requested contour width into the attachment envelope. Only 35% of the requested width reaches the outline (`body/body.logic.js`, `envelope`). This damps every `*Contour` and `*Taper` control in the stylized bases (#52). It is resolved through the derived construction, where width comes from the masses and their tangents, not by changing the blend on its own.

**Consumer evidence.** The table separates five things: what a control owns, what responds to it through defined construction relationships, what it sets jointly with other properties, where it acts on a different property from the one it is meant to own, and where its effect is merely not visible. Only the fourth is an ownership discrepancy. A check that treated every effect beyond a control's own layer as a violation would flag intended construction relationships. This is consumer evidence for Calculogic's semantic ownership conventions (AGENTS.md section 2). No registry or validation framework is added here.

### Construction operation model (#51, target architecture)

**Status: implemented.** This records the organization of the construction studies' shared operations and study definitions. The foundation pull request established it with the existing studies as consumers, with no change in behavior; the modules are described with the current implementation above. The pelvis-and-hip study (#51, slice 3, its own section above) is the second regional consumer.

**Why.** The studies reuse mathematics (`limb-construction.logic.js`, `shoulder-construction.logic.js`), but an operation's definition is not yet separated from its uses. An audit of `main` at 9d419b5 found:
- **Duplicated definitions.**
  - The vector helpers are defined in both `limb-construction` and `neck-shoulder-construction`.
  - The turn between two adjacent pieces is computed in both.
  - The neck module re-implements piece evaluation and sub-pieces to add the conic.
  - Each of the 17 study inputs of the arm, leg and neck studies is defined three times: its default (`studyDefaults`), its validity rule (hand-coded in each `construct`) and its label, range and step (`*StudyControls` in `catalog.knowledge.js`).
- **Implicit operations.**
  - The tangent fillet (rails, extent, curvature, limitation) is one operation with three neck instances: the transition and the two combination junctions. Each instance's inputs are wired by hand.
  - The candidate shape and its selection rule exist only inside the neck module.
- **Responsibilities in the wrong owner.**
  - `limb-construction` mixes general shape mathematics with the two-segment limb chain, so the neck study imports a limb module for non-limb geometry.
  - `body.build.js` holds study configuration and study-specific report text beside lesson orchestration.
  - `body.results.js` holds candidate rendering that is not specific to the neck.
  - `catalog.knowledge.js` holds every study's inputs and wording beside the lessons.

**Responsibilities.** Each is a separate owner; none is a catch-all. Owners are named relative to `body/`.

| Responsibility | Owner | Owns | Does not own |
|---|---|---|---|
| Vectors | `construction/planar-vector.logic.js` | Planar vector arithmetic | Shapes, paths |
| Shapes | `construction/construction-shape.logic.js` | Ellipse and joint shapes: points, parameters, levels, support, crossings, anchoring, seating, signed distance | Caching, limb chains |
| Paths | `construction/construction-path.logic.js` | Line, arc and conic pieces: evaluation, exact direction, exact sub-pieces, approximated length and trimming; the turn between two adjacent pieces; join turns along an **open path** and around a **closed contour**, two distinct operations over the same primitive | Which pieces a region keeps |
| Resolution cache | `construction/resolution-cache.logic.js` | The bounded memo of a study's last resolved constructions | Geometry |
| Limb chain | `studies/limb-construction.logic.js` (reduced) | The two-segment limb construction: belt hull, union trace, overlap selection | General shape or path mathematics |
| Operation implementation | `operations/transition-operation.logic.js` | The tangent corner and the tangent fillet: geometry plus a limitation code | Anatomical text, spans, attachments |
| Operation contract | `operations/transition-operation.contracts.js` | Each operation's **configuration** (input meaning, **mathematical domain** (extent [0, 1]; curvature ≥ 0), default presentation range, and whether the region or the execution consumes it), its **execution** inputs (geometry and metadata), its result fields and limitations; validation of an operation definition, an instance, a call and a result against a definition the caller supplies | Instance values or labels; looking operations up |
| Operation rails | `operations/transition-rails.logic.js` | The rail-based use of an operation: the rails from two anchors to their corner, the extent as a share of the rails, the fillet through the operation's implementation, and the limitation of either | Anchors, identities, labels, spans |
| Operation catalog | `operations/transition-operations.knowledge.js` | A small, static, ordered collection: each operation's stable identity (`tangentFillet`) with references to its contract and implementation; resolving an identity to its entry | Implementations, contracts, instances |
| Study parameters | `construction/study-parameter.contracts.js` | The parameter-definition shape (key, default, domain, presentation control) and the derivation of defaults, validation and panel controls from definitions; one value for a definition that studies hosted together share | Any particular study's parameters |
| Candidate semantics | `construction/construction-candidate.logic.js` | Candidate assembly (ends meet, pieces inside other forms, joins, validity) and the selection rule: a chosen resolved candidate is the contour, neutral offers resolved candidates for comparison, and selection never changes validity | Which candidates a region builds |
| Candidate presentation | `construction/construction-candidate.results.js` | Drawing pieces and candidate states (contour, retained, comparison, unresolved), crossings and control polygons; the shared state wording | Regional forms and markers |
| Shared forms | `studies/shoulder-construction.logic.js` with `studies/shoulder-construction.knowledge.js`; `studies/hip-construction.logic.js` with `studies/hip-construction.knowledge.js` (slice 3) | The form's geometry and its own parameter definitions (shoulder joint radius, shoulder mass length; hip joint radius, thigh mass length) | A study's other inputs |
| Regional construction | `studies/neck-shoulder-construction.logic.js`; `studies/pelvis-hip-construction.logic.js` (slice 3) | References, masses, attachment definitions, available boundary spans (such as the trapezius midpoint rule), dependencies, which candidates exist, the anatomical interpretation of results and limitations | Reusable mathematics |
| Regional definitions | `studies/neck-shoulder-study.knowledge.js`, `studies/pelvis-hip-study.knowledge.js`, `studies/leg-study.knowledge.js` | Operation instances, the study's other parameter definitions, hypothesis names and panel text | Mathematics |
| Regional presentation | `studies/neck-shoulder-study.results.js`, `studies/pelvis-hip-study.results.js`, `studies/limb-study.results.js` | Regional forms and markers; the study's report | Shared candidate drawing |
| Lesson hosting | `catalog.knowledge.js`; `body.results.js` | Which studies a lesson hosts, and the lessons' own text; resolving the hosted studies with one value for each shared input, and drawing a shared joint reference once | Study definitions |
| Orchestration | `body.build.js` | Mounting the lesson, routing changes, persistence, the panel | Study-specific configuration or wording |

**Folders.** The modules are grouped in three folders under `body/`, each depending only on the ones before it (#51, after the foundation extraction in PR #63; moved without behavior change):

- `body/construction/`: **shared construction mathematics**, with no anatomy and no wording: `planar-vector.logic.js`, `construction-shape.logic.js`, `construction-path.logic.js`, `resolution-cache.logic.js`, `construction-candidate.logic.js` and `construction-candidate.results.js`, with `study-parameter.contracts.js` for the inputs.
- `body/operations/`: **operations**: `transition-operation.contracts.js`, `transition-operation.logic.js`, `transition-rails.logic.js` and `transition-operations.knowledge.js`. They depend on the mathematics and hold no anatomy.
- `body/studies/`: **regional studies**: the limb, arm, leg, shoulder, hip, neck-to-shoulder and pelvis-and-hip `*-construction.logic.js` modules, with their `*-study.knowledge.js` and `*-study.results.js` owners and the shared forms' `shoulder-construction.knowledge.js` and `hip-construction.knowledge.js`.

The lesson and page files (`body.*`, `catalog.knowledge.js`, `proportions.logic.js`, `profile.logic.js`, `template.html`, `generate.mjs`, `body.test.mjs`) stay at `body/`. A new region adds its modules to `body/studies/`, and a new shared operation to `body/operations/`. The generators and test loaders address the modules by path, in dependency order. Comments inside the modules name files by their file name alone; each name is unique under `body/`.

**Operation, instance and relationship.** Each is a different responsibility:
- **Operation:** defined once in the catalog, by a stable identity, a contract and one implementation.
- **Instance:** a configured use of an operation with its own identity in its region, such as `neckJunction` in the neck study. It owns its default values, labels and parameter bindings. The binding derives each parameter key deterministically from the instance key and the input name: `neckJunction` + `extent` → `neckJunctionExtent`. That preserves every existing key (`transitionExtent`, `neckJunctionCurvature`, …).
- **Relationship:** the region decides which forms an instance connects, where its attachments are and which boundary span it may use, then interprets its result. For example, the neck relates the two junctions through the trapezius midpoint rule. That rule stays regional; it is not a property of the fillet.
- **Extent is interpreted by the region.** The contract defines extent as the share of the span the region makes available (0 keeps the corner, 1 the whole span); the fillet's mathematics reads only endpoints, directions and curvature. The neck uses two interpretations and both stay: the transition hypothesis's extent is a share of its tangent rails, from their corner back to the attachments; each combination junction's extent is a share of the neighbouring boundaries, up to the span the region allows it. Neither is imposed on the other or on a later region.

**Instances are consumed, not described.** The region resolves each instance through the catalog. Its parameter definitions, defaults, validation and panel controls all come from the instance definition and the operation contract, and the region executes the operation through the catalog reference. No hand-wired copy of an instance's inputs may exist beside its definition.

**Domain and presentation stay distinct.** An input's mathematical domain belongs to the operation contract; its slider range is presentation. Curvature is valid for any value ≥ 0, and its slider shows 0–3. Validation uses the domain, never the slider range. An instance may narrow its presentation range; it never changes the domain.

**Behavior preserved.** The foundation changes no output. The evidence goes beyond the legacy lessons:
- The lessons' 800-render snapshot stays identical to `main`.
- The foundation PR preserved the then-active studies (arm, legs, central) exactly with every study layer on, for every basis and every overlap order or hypothesis. The later arm lesson adoption intentionally changes the arm rendering.
- Their resolved constructions, selections and panel reports are identical for default inputs, non-default instance values, in-domain inputs outside the slider ranges (such as curvature 5 or a scale of 2.5) and unresolved constructions (such as shoulder attachment 1 or a trapezius half-width of 1.2). Each single invalid input is refused with the same message. Inputs the panel cannot produce are the only exception: several invalid inputs at once report the first in definition order, a non-finite trapezius half-width reads "must be a positive number", and an input a study does not define is ignored instead of validated.
- The neck study's candidates stay identical in resolution and pieces.
- The limb studies' overlap-order behavior is unchanged, including the known discrepancy below.

**Known discrepancy, recorded for later correction.** The limb studies' neutral overlap order labels both crease candidates "unresolved" whether or not they resolve. The neck study's selection-versus-validity correction (#62, R3) did not extend to the limbs. The foundation keeps this behavior unchanged, and its correction belongs to a later limb change.

**Dependency direction.**
- Contracts depend on nothing. A contract validates against definitions supplied to it; it never looks up the catalog that references it, so catalog resolution and contract validation point one way.
- Logic depends on logic and contracts.
- The catalog references contracts and implementations.
- Results depend on logic.
- `body.build.js` orchestrates.
- No study depends on another study's solver.

**Structural completion criteria.** These sit alongside each pull request's functional criteria. Behavioral and dependency tests are the evidence; source checks only supplement them.
1. Each mathematical operation has one implementation, consumed from its owning module by every study that uses it.
2. Operation identities are unique in the catalog. Instance identities are unique within their region, and parameter keys are unique within a study.
3. Every instance reference resolves to a catalog operation, and every default satisfies its input's domain.
4. Presentation ranges are distinct from validity domains. Validation accepts in-domain values outside the slider range.
5. Instances share no mutable parameter state: changing one instance's input changes no other instance's input or result beyond its declared relationships.
6. Each study input has one definition, from which its default, validation and control derive.
7. Each shared form has one definition, consumed by every renderer and study.
8. Regional relationships do not leak into reusable mathematics: shared modules hold no anatomical names or span rules.
9. Candidate validity and selection are defined once and consumed by each region with candidates.
10. `body.build.js` holds no study-specific configuration or report text.
11. Existing behavior is preserved: the 800-render snapshot, the neck study's candidates and the limb studies' behavior.

**Delivery.** Two pull requests, each with one purpose; every extraction is its own commit.
- **Foundation (no behavior change).** The existing studies are the consumers.
  1. This documentation.
  2. Vectors, shapes and the resolution cache moved out of `limb-construction`, as moves only. `ArmConstruction`'s pass-through re-exports of shape primitives are removed and their consumers repointed.
  3. Paths, consumed by the limb and neck modules.
  4. Study parameter contracts, with the arm, leg, shoulder and neck definitions.
  5. The operation contract, implementation and catalog, consumed by the neck's three instances.
  6. Candidate semantics and presentation, consumed by the neck.
  7. Study reports and regional rendering moved into their `*-study.results.js` owners, and lesson hosting into `catalog.knowledge.js`.

  The panel can show more than one study per lesson, though each lesson still hosts one.
- **Pelvis and hip (#51, slice 3).** Everything planned for that slice, consuming the foundation:
  - `HipConstruction`, owning the shared hip-joint and thigh-length definitions that both leg studies use;
  - the leg cache key's missing `detailUnit`, fixed with a test;
  - the buttock geometry moved verbatim into `BodyGeometry`;
  - the study itself.

  The pelvis may revise a shared operation only under the neck equivalence check.

**Consumer evidence for Calculogic** (AGENTS.md section 2; it does not redefine the conventions):
- The naming convention lists `registry` as an optional future role. MotionLab's operation catalog uses established roles by responsibility instead: `knowledge` for the static definition collection, `contracts` for input and output agreements, `logic` for the implementation.
- Operation, instance and relationship act here as semantic units outside UI configurations. This extends the reach the conventions currently describe mainly through configurations and shells.
- `contracts` is used for parameter-definition contracts in a non-UI construction domain.

### Slices

| Slice | Existing basis and next refinement | Completion checkpoint |
|---|---|---|
| Shared diagram interface | Head/body fit, zoom, sticky stage, grouped controls — implemented in this slice | Navigation and view state independent of geometry |
| Neck and shoulders | Shared jaw/neck/shoulder roots, slope and roundness — refine contour attachment, neck fullness and upper-arm overlap. Construction-derived neck-to-shoulder study (#51, slice 2) beside it: neck mass, the shared shoulder mass and a trapezius hypothesis (transition, mass or combination), in `body/studies/neck-shoulder-construction.logic.js` over the shared primitives and `body/studies/shoulder-construction.logic.js` | Connected head-to-shoulder silhouette; derived study tests for tangency, attachment independence, mirrored sides, every basis and body-unit extreme, and reported unresolved relationships; saved characters unchanged |
| Thorax and waist | Tangent central forms; refine positions of fullness, taper and regional transitions | Inspectable contours around unchanged masses |
| Pelvis and buttocks | Heart-shaped reference, paired masses and hip joints; refine groin and outer thigh attachment. Construction-derived pelvis-and-hip study (#51, slice 3) beside it: the pelvic ellipse as an experimental mass, the shared hip and thigh (`body/studies/hip-construction.logic.js`), the buttock mass, an outer-hip hypothesis (transition, buttock mass or combination) and a mirrored crotch junction, in `body/studies/pelvis-hip-construction.logic.js` | Smooth, connected pelvic transition; derived study tests for shared hip inputs, junction independence, crotch independence, mirrored sides, separated, touching and overlapping thighs, inspectable integration endpoints and reported unresolved relationships; the neck study's results and saved characters unchanged |
| Thighs, knees and calves | Joint-relative ovals and new regional station controls — implemented, review and refine default curves. Construction-derived leg study (#35) beside it: thigh and calf masses anchored on the hip and knee, specialized geometry in `body/studies/leg-construction.logic.js` over the shared `body/studies/limb-construction.logic.js` | Width and distribution adjustments with fixed joints; derived leg tests for straight, nearly straight, bent, mirrored and opposite bends; saved characters unchanged |
| Upper arm and forearm (first, #35) | Masses anchored on their joints (shared proximal tip); outline derived from boundary arcs, common tangents, intersections and profile support forms as the only Arm forms lesson outline; inspectable construction layers; overlap order selects inner lines; specialized geometry in `body/studies/arm-construction.logic.js`, SVG in `body/studies/limb-study.results.js`; removed from the active construction in the reset's arm joints phase (#70) | Tests for the shared tip, tangency, resizing, reported containment and crease selection; saved characters unchanged |
| Hands and feet | Current placeholders; develop their own construction lessons | Reusable regional forms |
| Combined form checkpoint | Shared head/body parameters, construction and contour layers | Character reference with save/export and region-level controls |
| Basic planar posing | Attach and rotate forms in the drawing plane; maintain lengths and identity | Combined planar posing experiment |
| Spatial refinement | Apply existing silhouette, internal XYZ, surface centerline, projection and articulated-frame research to the established forms | Combined spatial construction and posing experiments |
| Advanced relationships | Contact zones, visibility, calibration, retargeting and semantic reasoning | Isolated tests against observed tracking and unchanged baseline |

Individual facial-feature studies remain a separate refinement of the existing V4 head lesson. Base MediaPipe tracking development can continue in parallel. Artist-facing models are experimental hypotheses; only independently validated supplements should enter production tracking. No production application changes are part of this slice.

## Integration status

Integrated into `docs/diagrams/anatomical-construction-research/artist-tutorial/` as a follow-up to #18, under research issue #19. It is illustrative research: it changes no application code, dependencies or package wiring, and nothing in MotionLab's runtime imports it. The research scripts are not wired into `package.json`; run them by hand as shown under Reproduce. The generated HTML files are committed so the course works offline; edit the sources and regenerate rather than editing the HTML.

Validator results (`bee8c3a`): the authored modules are canonical; the three tests and this README are allowed special cases; the three `generate.mjs` scripts are legacy exceptions (missing role), like `../demos/generate.mjs`. HTML entry points and templates are not scanned by the naming validator. Tree reports no new findings.

## Whole-figure proportional basis update (experimental)

The initial body preset for a fresh session is now Classical artistic (8H). Naturalistic (7.5H) and Original construction (6.4H) are distinct selectable bases; masculine and feminine studies are body-only variants of the classical basis. Old body profiles without a `basis` field retain the original geometry branch. The new field is additive to the portable profile; existing head values and contour controls remain independent.

`body/proportions.logic.js` owns proposed head-unit references and converts them into dimensions. `body/body.logic.js` constructs the joint centers and tangent central masses; `body/body.results.js` consumes those dimensions. The head is not reimplemented. The Whole-figure proportions lesson progresses from ruler to references, skeleton and masses; the combined view supports optional landmark guides. Actual constructed positions are displayed in Current landmark measurements.

The 8H/7.5H tables are candidate artistic starting values agreed for this experiment, inspired by conventional head-unit systems (not exact reproductions of Loomis or Richer plates). Shoulder span and regional mass widths are construction references, not guaranteed silhouette measurements. The head's full height scales the new body bases. Width, height, limb length and contour controls may move the result away from the reference chart intentionally. The earlier 6.4H basis retains its original coordinate equations; shared renderer corrections can affect minor visual details. Hands and feet remain placeholders. The new reference bases retain central tangency but do not impose the original half-diameter rule on all central masses. No projection, posing or tracking integration is introduced.

Verification: `node --test body/body.test.mjs head/profile.test.mjs` (30 tests), `node --test demos/research.test.mjs` from parent (9 tests), generated HTML via `node generate.mjs`, `node body/generate.mjs`, `node head/generate.mjs`. Chromium checks using HTML content (file navigation blocked by environment) covered six presets, all four proportional lesson steps, live head synchronization and successful rendering. Repository Validator and full app checks still need the repository environment.

### Balanced compact study and waist measurements
The 6.4H compact preset is a new landmark-driven artistic proposal, not a historical canon. It places the waist at 2.55H, navel at 2.58H, crotch at 3.35H, and sets the waist outline-anchor span to 0.94H. The original sketch basis was selectable in that release; old profiles retain that basis. The navel offset changes its guide only, independently of the waist or joints. Waist anchor span is a frontal width, not circumference or an exact minimum contour width. Loomis's male/female ideal charts distinguish the navel from the waistline and give waist widths near one head unit; the compact values are independent research choices. Sources: https://en.wikisource.org/wiki/Page:Andrew_Loomis,_Figure_Drawing_for_All_It%27s_Worth.pdf/19 and /20. Existing shoulder and foot contours remain experimental.

### Anime stylized preset and preset retirement
The selectable original sketch archive is retired; its geometry remains available only for loading older profiles. The balanced compact 6.4H preset is unchanged. The former stylized study is replaced by a distinct `anime` proportional basis at 7H, with a shorter relative torso, waist at 2.60H, crotch at 3.50H, shoulder reference span 1.78H and narrower tapered limbs. This is one adjustable anime-inspired design, not a universal anime canon. The shared head and facial feature settings are preserved by all body presets. No head geometry or contour algorithm changes are introduced. Existing saved stylized profiles retain their saved compact basis and parameters.

Verification: 36 artist tests and 9 original research tests passed. Chromium content-loaded checks rendered all six visible presets without page errors and confirmed the anime landmark measurements. The new tests cover anime landmark ratios, central tangency, profile round-trip, legacy preset retirement and all lessons at individual slider bounds. The shoulder transition, hands and feet remain experimental; no repository validation was performed.


### Developmental and artistic-style study expansion

The six prior visible body presets are unchanged. Four artistic studies (2H super chibi, 3H chibi, 4.5H cartoon, 9H heroic) and seven developmental studies (3.5H newborn, 4H infant, 5H toddler, 6H young child, 6.75H older child, 7.25H adolescent, 7.25H upright older adult) are selectable in separate groups. The naturalistic adult study provides an adult comparison. These independent front-view landmark tables are proposals for drawing, not clinical growth references or age estimators. Newborn and infant neutral extended diagrams do not imply the ability to stand. The older-adult study is an upright option; posture and age-associated changes are not universal. Historical artistic reference: Andrew Loomis, *Figure Drawing for All It's Worth*, ideal proportions at various ages (https://en.wikisource.org/wiki/Page:Andrew_Loomis,_Figure_Drawing_for_All_It%27s_Worth.pdf/22). Chibi reference: https://tips.clip-studio.com/en-us/articles/3448. Our detailed coordinates, widths and older-adult/heroic studies are original candidate choices, not transcriptions of these charts.

The new bodies use per-basis local detail and neck-depth ratios so short bodies are not forced into adult-sized joint offsets or a fixed adult minimum leg span. The central masses remain tangent, and the limb guides and shared head are retained. For very short body bases, contour stations blend the requested offsets with the attachment envelope to avoid excessive intermediate pinching; this changes the interpretation of contour width/taper from exact direct offsets in those studies. The envelope is a provisional bounded technique, not an anatomy solver. Height slider extends from 2H to 9.5H; incompatible dimension combinations can still trigger a reported minimum-height constraint.

Four opt-in head shape studies are added (round chibi, rounded infant, child, anime). They patch existing width, height, jaw, side curvature and feature placement parameters only. Body preset changes never select a head study. Existing head geometry, equal facial thirds, source equations and exact default are unchanged; genuine developmental facial/cranium ratios and larger stylized eyes remain future work. Head and body continue to share one profile, and portable JSON remains compatible. Age and style are groups of independent candidate bases, not yet arbitrary composable transformations or a continuous growth model.

Verification for this slice: 48 artist tests and 9 original gallery tests passed. The 11 new body bases have exact landmark tests, tangency, portable profile and finite SVG checks for every lesson and individual control extremes. Compared with the previous package, the six earlier preset SVGs are byte-identical in each of the five lessons for full guides and contour-only. Chromium content-loaded tests rendered all 17 default body presets without page errors; selecting a body preserved the head; selecting an optional head shape changed the shared head and preserved the 2H/4H body ratio. The visual comparisons reveal remaining angular shoulders, simplified feet, imperfect short-limb shapes and adult-like facial feature construction. No repository validation or changes were performed. Next: develop independent cranial/facial dimensions and regional contour refinements, then explore age/style composition and interpolation only after those models are stable.

### Independent cranial and facial-region studies

This slice supersedes the shape-only head studies above. `head/head.logic.js` owns the resolved cranial-relative region coordinates: hairline-to-brow, brow-to-nose, nose-to-chin and facial half-width. All four are independent percentage adjustments to the original construction. The cranial circle, tangent diamond and original inscribed square remain exact reference geometry in the unscaled frame; the adjusted facial grid and two central guide ellipses use the resolved dimensions. The actual jaw curve and neck-root intersection use the same resolved coordinates. The overall planar width/height transform still applies to the entire head. The existing default head renderer is unchanged when all added parameters are at 100%; the alternate renderer uses explicit resolved coordinates. The exact midpoint eye option uses the actual crown-to-chin midpoint, which can sit outside the brow-to-nose interval for extreme variations; the fractional choices follow the adjusted middle region.

Eye opening, nose width and mouth width are independent feature-size controls and do not alter the outline, head height or neck roots. The optional head studies now include Original adult basis, Infant, Child, Anime and Round chibi. These are experimental shape hypotheses, not age-calibrated measurements; the infant and child labels do not imply diagnostic or anatomical fidelity. Body presets remain independent of head studies. Older JSON profiles receive 100% defaults for the seven added fields, and the full resolved head height defines the head unit of the body. No arbitrary age/style composition, continuous growth model, 3D skull, new facial anatomical details, or production tracking integration is implemented. Remaining issues include simplified eyes/nose/mouth, cheek and jaw contour refinement, angular shoulder and short-limb forms, and placeholder feet. The comparison images are individually fit, not a physical size chart.

Verification: 53 artist tests passed (including new region, feature-size independence, JSON migration, individual limits and all 85 head/body study combinations); 9 original gallery tests passed. All 17 earlier body presets produce byte-identical SVGs across five lessons at original head parameters (full guides and contour-only). Chromium content-loaded checks rendered all five head studies, synchronized the infant and 2H chibi characters, and restored the original head markup exactly without page errors. Full repository checks and pinned Validator remain unperformed; no GitHub changes.

### Independent facial contour stations

`head/face-contour.logic.js` owns the opt-in front-view station outline, named reference widths, bounded cubic segments, neck-root intersection, and eight illustrative shape patches (oval, round, square, oblong, heart, diamond, pear/trapezoid and anime V-shape). Shape patches modify only contour fields; age/style head studies, facial regions, feature size and body parameters remain independent. The original contour mode is the default for old profiles. Restore original contour resets only station fields. The primary circle/diamond remain exact guides; the new visible cranial cap is elliptical and follows the forehead width, with a tangent-matched transition. The existing overall head transform remains separate. The new jaw station is distinct from the ear attachment: ear placement translates relative to the contour near the lower attachment, and jaw coupling biases jaw station coordinates. These are candidate visible contour references, not skeletal landmarks. The legacy jaw/side-curvature settings do not drive the new outline; they remain applicable to the original contour and side guides. The zero chin-width target uses a continuous tapered shoulder toward the central tip, with separate tip roundness; positive target widths are capped at the jaw width to retain valid lower-face taper. Station widths and their ratios are measured after planar scaling; chin target is distinguished from actual chin shoulder span. Face-height to cheek width uses hairline to chin. The station layer is optional and not serialized. Head and whole-character JSON preserve the new controls, with backward-compatible defaults.

**Station guides before a station contour.** The Facial contour stations guide (step 24) can be shown while the original contour is active. It then draws *candidate* stations: the same `FaceContour` construction, from the current station settings, drawn hollow and lighter (`data-station-role="candidate"`). They do not define the outline; showing them changes neither the outline, ears, neck roots nor the profile. Once a face shape or station slider makes the station contour active, the guide draws the *defining* stations as before (`data-station-role="defining"`). `HeadGeometry.stationReferences` owns that choice; `head.results.js` only draws it.

Verification: 57 artist tests plus 9 original spatial tests passed, including all 40 shape/head-study combinations, 136 shape/body-basis combinations, individual station limits, profile round trips, and neck roots on the new contour. Chromium content-loaded checks covered all eight face shapes, station controls, shared body rendering and original default head equality. All 85 prior body lesson/preset full-guide SVGs are identical. The eight visual presets are experimental, not anthropometric averages. Extreme feature/contour combinations may overlap; eye, nose and mouth proportions remain independent and need further visual refinement. No repository integration or pinned Validator check performed.

### Detailed facial feature construction

The existing head lesson has four additional local studies (eyes, nose, mouth, ears), each with four incremental stages. `head/features.logic.js` resolves 24 new feature controls from the existing regional geometry, and `head/features.results.js` renders the resulting curves, optional guides and focused views. The head renderer consumes the same feature geometry when detailed mode is active, and the body consumes the same shared head profile. Focus and stage are view-only; selecting a local study previews detailed geometry without changing the character. Use detailed features, edit a detailed control, or apply a feature preset to activate it. The four starting studies reset detailed parameters; only explicitly specified existing feature size fields change. Restore original feature drawing restores the original renderer without rolling back existing feature size, face shape, developmental or body parameters. The default and legacy JSON profiles use the original renderer. Head and whole-character exports include all added controls. The feature measurement readout reports construction targets, not surface measurements. Eye corners use independent upper/lower lid curves, mirrored local tilt and a clipped iris/pupil. Nose tip and wing guide ellipses, bridge and nostril arcs are front-view approximations. Mouth construction retains the lower facial ellipse, thirds, seam and chin-dip reference, with independent lip curves and opening. Ear outer controls preserve attachment endpoints; the same outer path defines its overlap mask. The ear study shows a right-side crop of the front-view head, not a side-view ear. Detailed features do not move the head outline or neck roots. Extreme combinations can overlap or extend beyond the silhouette; detailed anatomy, asymmetry, expression rigging and 3D projection are not implemented. Existing shape/age presets remain independent.

Verification: 64 artist tests and 9 original gallery tests passed. 45 legacy head-study/face-shape full-guide SVGs and all 85 prior visible body preset/lesson full-guide SVGs were byte-identical to the previous source package. All 160 head-study/face-shape/feature-preset combinations rendered finite SVG; individual detailed control bounds and all 16 focused stages were exercised. Chromium content-loaded checks confirmed that focus navigation leaves the profile unchanged, all four feature presets render, a detailed slider updates the shared profile, the body displays the new facial features and ears, and restoring original parameters reproduces the baseline head. Repository validation and GitHub integration remain outstanding. No generated imagery or external dependencies are required.

## Curriculum-first organization

Open `index.html` to begin the guided course. Fourteen lesson areas follow the conceptual dependencies of the original construction: geometric foundation, cranial references, facial grid, placement/outline; four regional feature constructions and a combined head checkpoint; whole-figure proportions, central body forms, arms, pelvis/legs and a combined character workspace. Each step gives a construction explanation and a practice task. Relevant controls appear progressively. Selecting a lesson restarts its instructional step, but does not reset the shared anatomical parameters.

`course.knowledge.js` owns the curriculum order, objectives, practice tasks, and control scopes. `tutorial.build.js` routes to the two existing mounted views. No new anatomical renderer or competing character store is introduced. The previous regional feature presets are now in `head/features.logic.js`; `regionPatch` scopes resets to the selected feature (including eye opening for eye studies). The existing global original/detailed renderer mode is retained, so enabling detailed features affects their presentation throughout the head. Feature shape names describe front-view approximations; true hooding, nose projection and pointed ear tips require additional geometry. Ear study attachment markers are presentation-only. Local arm study remains a fixed reference bend using the existing arm construction, not a shared editable pose.

Build: `node generate.mjs`, `node head/generate.mjs`, `node body/generate.mjs`. Test: `node --test course.test.mjs head/profile.test.mjs body/body.test.mjs ../demos/research.test.mjs`. The original spatial research gallery and geometry are retained. Future hands, feet, planar posing and spatial lessons are not represented as empty lesson placeholders.

## Whole-body height and leg share (#43, first slice)

**Height redistributes the whole body.** On the proportional bases, Height and a leg share describe the basis frame: the length below the chin, N − 1 head units, is divided between the upper body (chin to crotch) and the legs (crotch to sole), with the leg share as the legs' fraction. The basis upper body (the chart with every regional vertical control neutral) is scaled vertically about the chin by one factor to its share, and the legs take the rest. Widths, mass dimensions, joint spacing, the foot and the head never change with height or leg share. Earlier, height moved only the foot, so a tall superChibi was 84% legs with fingertips below the crotch.

**Regional adjustments stay their own.** Height and leg share are proportional redistribution operations; the regional vertical controls (neck, thorax size, thorax, waist and pelvis height) are regional edits. A regional edit adds or removes only its own length, scaled by the same factor, and never rescales another region or the legs: a 20% taller thorax is 20% taller, the waist, pelvis, arms and hands are unchanged, and the crotch and sole move down by the thorax's increase. The actual height and leg share are therefore derived from the result, and the page reports both beside the basis (for example, classical 8H with a 120% thorax is 8.27 heads tall with a leg share of 0.55). The Height control is labelled as the height before regional adjustments; with neutral regions the two are equal.

**Leg share follows the basis until it is set.** A new or preset character stores no leg share (`legShare: null`) and uses its basis's own ratio (from 0.44 for superChibi to 0.60 for heroic), so each basis keeps its relationships at every height. Moving the Leg share control stores an explicit value, which height changes then keep. Choosing a preset returns to the basis ratio. The ranges of the Height (1.75 to 10.75) and Leg share (0.05 to 0.97) controls hold every character saved by version 1, expressed in the basis frame (measured 1.80 to 10.52 and 0.12 to 0.94 across all bases, the corners of every vertical control and the full head-height range).

**Validity is attachment order, never compensation.** `body/proportions.logic.js` owns the rule. The inner thigh contour runs from the groin, on the crotch line, to the inner side of the knee, so the groin must come before that knee point along the femur; the legs also keep version 1's floor of a 1.6 detail-unit hip–ankle span. Where the requested legs would be shorter than either minimum, the sole moves down and the page reports it with the actual height and leg share. Nothing else is adjusted. The groin and the inner-knee offset are now landmarks of the proportions module, which the renderer reads, so the rule and the drawing use one definition. This also fixes a version 1 failure: naturalistic at 4H or less, and the classical, heroic, adolescent and older-adult bases at 2H to 4H with tall central masses, drew no figure ("Contour attachment order").

**Saved characters keep their appearance.** Body profiles move to version 2 (browser key `motionlab.artist.body.v2`; character files `version: 2`). A version 1 profile, from browser storage or a file, is migrated by `BodyProfile.migrateLegacy`, separate from normalization and from new-character defaults: it resolves the character's own geometry (its basis, regional adjustments and the actual shared head), reproduces the version 1 sole, including any minimum-height substitution, and expresses it in the basis frame: an upper-body scale of exactly 1 and the version 1 leg length, with the regional adjustments kept as they were. The migrated character's landmarks equal version 1's. The exception is the characters version 1 could not draw; they now draw with the shortest valid legs. A migrated browser entry is saved under the version 2 key at once, so the migration happens once and a later head change cannot re-derive it; the version 1 entry is left untouched.

**The legacy imported construction is unchanged.** The `original` basis keeps its own coordinate equations and leg rule. Leg share is shown as not available there and is never migrated.

Verification: see the pull request for #43.

## Head scale and the head–body ratio lock (#43, second slice)

**The body has its own unit.** Before this slice, the body was measured in the actual head height, so every head change (the head-height control, a facial region, a head study) rescaled the whole body: a ratio lock that was always on. Now the proportional body is built in a body unit U and attached at the actual chin; the head is drawn at its own size. `BodyGeometry.bodyUnit` owns the rule:

| State | Body unit |
|---|---|
| Unlocked (default) | U = H₀ · bodyScale |
| Locked | U = H₀ · bodyScale · H / headRef |

H₀ is the default head height, H the resolved head height (crown to chin, so the facial regions and head studies count exactly like the height control), and headRef the resolved head height when the lock was set. Both are stored in the character, so a head changed on the head page while the body page is closed gives the same result as one changed beside it. Head scale, H/U, is derived and shown, not stored. Locking stores the current head height; unlocking stores the current U/H₀ as bodyScale, so neither moves the figure, whatever value that gives (see Controls). The lock relates only the head height to the body; internal head shape, regional body adjustments and presets are independent of it.

**Heights.** Height and leg share are in body units. With neutral regions and legs above the minimum, the crown-to-sole length is H + (N − 1)·U, so the actual height is 1 + (N − 1)/headScale heads. The page reports the actual height, leg share and head scale from the resolved crown, chin and sole, so regional adjustments and the leg minimum are included.

**Every body length follows the body unit.** An audit found 52 lengths written in detail units alone, so fixed in cranial radii while the chart around them followed the head: 3 in the proportions (the 1.6 detail-unit leg-span floor, the groin offset and the shoulder-span floor), 3 outline-anchor offsets (underarm, hip side, groin), 42 in the renderer (joint radii and the elbow, wrist, hand, foot, neck and groin shapes) and 4 joint radii in the derived arm and leg studies. Building every body at the 75% and 125% head confirmed it: of the model's outputs, only the leg-span floor and the groin offset failed to scale with the head. All 52 now use the detail unit D (`detailUnit`), which for a character made now is `scaleUnit`, the detail unit expressed in U; the same check passes for every output. `scaleUnit` keeps its own meaning for the mass dimensions that already used it. At the default head nothing moves. The `detailScale < 0.75` tests that select the compact contour blend stay as they are; they are a property of the basis, not a length. Changing the body unit now scales the whole construction about the chin.

**Saved characters.** Profiles become version 3 (`motionlab.artist.body.v3`; files `version: 3`). Version 2 profiles migrate once, unlocked, with bodyScale = H/H₀ from their own resolved head, so their chart landmarks are unchanged. Version 1 profiles go through the version 2 migration first. Migrated browser entries are saved at once; older entries are kept.

**Saved detail lengths are kept: the detail reference.** Version 1 and 2 characters drew the 52 detail lengths at a fixed size, whatever the head. Migration keeps them: it stores the body unit at that moment, U_m/H₀ (equal to the migrated bodyScale), as `detailReference`, and the detail unit is D = d · U/U_m = `scaleUnit` / `detailReference` (`BodyProportions.detailUnit`). At migration D is the saved detail size exactly; from then on it scales with U like every other length, whether U changes through the body unit or through the lock. A new character, a preset, a reset or a version 2 character with the default head has no reference (`null`), so D = `scaleUnit`. The reference is compatibility data, not a control: it has no slider, no artist-facing meaning and no other use, and the legacy construction ignores it. It is retired with the legacy contours and forms: `detailUnit` becomes `scaleUnit` and a profile version drops the field.

Checked against main: 1,200 version 2 and 399 version 1 characters (eight bases including the legacy construction; 75%, 125%, mixed-facial-region and default heads; heights 1.75, 3, 6, 8 and 10.75; three leg shares; with and without regional adjustments) rendered in every lesson, step and layer (35,178 drawings) give the same elements as on main, to 1e-4, with the two rounding fixes below applied to both. The tests freeze the detail-length dimensions and combined/leg rendering digests from main for 135 version 2 characters, and record new derived-arm digests for those same characters after the Arm forms adoption. The version 1 and 2 landmark fixtures again require the legs to match exactly.

**Rounding in two drawing decisions.** The ruler drew marks up to `Math.floor(effectiveHeight)`, so a height that the arithmetic left at 2.9999999999999996 lost its last mark (a super chibi at 3 heads with the default head did, on main), and a region was drawn as a circle only when its width and height were exactly equal, so last-bit differences switched it to an ellipse with a slightly heavier stroke. Both now allow 1e-8.

**The legacy imported construction** keeps the head height as its unit and ignores the body unit; the lock and the body unit control are shown as not available there. A stored body unit is kept as it is, so it applies again if the character changes to a proportional basis.

**Controls.** Body unit (× default head height) joins Height and Leg share in the Overall group; Lock body size to head sits under the basis status. Its slider runs from 0.40 to 1.80, which holds every version 2 head (H/H₀ ranges from 0.44 to 1.74 across the head-height and facial-region controls). That is the everyday adjustment range, not the valid domain, following the distinction in #47: the construction scales as a whole, so any positive, finite body unit is valid and is saved as it is. Values beyond the slider are reached through the lock: locking at the smallest resolved head and enlarging it to the largest gives about 3.9, the reverse about 0.25, and repeated locking and unlocking can go further. Unlocking always keeps the figure and stores that value; the slider then sits at its end, its readout shows the stored value and says it lies beyond the slider, and moving the slider sets a value in range. No general parameter-domain framework is added here.

**Extreme scales.** Four concerns are kept apart, each with its owner:

| Concern | Owner | Behavior |
|---|---|---|
| Parameter value | `BodyProfile` | Any positive, finite body unit is valid and saved as it is, inside or beyond the slider. |
| Geometric validity | `BodyGeometry.build` | The construction resolves precisely for a body unit, and a migrated detail reference, from 0.01 to 10,000,000 default head heights (`BodyGeometry.unitDomain`). Measured, the derived leg and arm studies are unchanged from 1e-3 to 1e8 and lose their creases and turns beyond, where their absolute tolerances no longer fit the figure; further out they stop returning, so the domain keeps a tenfold margin. Outside it, or if any resolved value is not finite, `build` throws an error marked `unresolvable` and nothing is drawn. |
| Adjustment | `body.build.js` | A control edit, a head edit from the body page (a head slider, Load saved head, Import head profile or Reset head, all through one checked operation), locking, unlocking, a preset, a reset and an import are applied only if the construction resolves them; otherwise the last valid character stays, nothing is saved, and the reason is shown. A head changed on the head page cannot be refused from the body page: under the lock, a result outside the domain is reported and the body keeps its saved values. A saved entry that does not resolve is reported and kept; the page starts from the default body. |
| Presentation | `BodyFigures` | The ruler marks every head up to 60 heads, as before (every character within the slider ranges stays below that), and every 2, 5, 10, 20, 50 … heads beyond, so it never draws more than 60 marks. Before, a body unit of 100,000 drew about a million marks (188 MB of SVG). |

Repeated locking and unlocking multiply the body unit by up to about 3.9 each time; each step keeps its figure until the next would leave the domain, which is reported. No general parameter or validation framework is added; #47 owns the wider treatment of extended values.

Not in this slice: the body-unit and lock controls in the guided proportions lesson, and the planar posing and contour work tracked in #51.

