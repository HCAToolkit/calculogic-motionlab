/* Arm joints (reset phase 2, #70): draw the rebuilt joints (ArmJoints, studies/arm-joints.logic.js) over the owner's drawing, and
 * on the arm's recorded checkpoint set, beside the joints the lesson drew before phase 2, as two self-contained SVG files next to this
 * script. It reads the body geometry and the joint modules only; it changes nothing.
 * Usage, from the repository root: node docs/diagrams/anatomical-construction-research/artist-tutorial/body/audits/arm-joints-audit.build.mjs
 * The overlay uses the transform recorded in arm-reference.knowledge.mjs, unchanged from phase 1. */
import { readFileSync, writeFileSync } from 'node:fs';
import { armReferenceDrawing as D, armReferenceTransform as T } from './arm-reference.knowledge.mjs';
import { loadBody, poseOf, paramsOf, checkpointCases, f, pt, dist, colours, skeleton, text } from './arm-audit.logic.mjs';

const here = new URL('./', import.meta.url);
const body = loadBody({ ArmJointProportions: 'studies/arm-joints.knowledge.js', ArmJoints: 'studies/arm-joints.logic.js' });
const { G, ArmJoints, ArmJointProportions: R } = body, pose = poseOf(body);
const { ink, orange, grey, blue } = colours;

// The joints the lesson drew before phase 2 (the removed derived arm study at its default inputs): fixed multiples of the detail unit.
const before = { shoulder: .32, elbow: .20, wrist: .11 };
const earlier = (l, p) => { const D = G.build(p).detailUnit; return ArmJoints.ids.map(id => ({ id, c: l[id], r: before[id] * D })); };
const rebuilt = l => ArmJoints.construct(l);
const circles = (joints, colour, w, extra = '') =>
  joints.map(j => `<circle data-joint="${j.id}" cx="${f(j.c.x)}" cy="${f(j.c.y)}" r="${f(j.r)}" fill="none" stroke="${colour}" stroke-width="${w}" ${extra}/>`).join('');

// 1. The reference overlay, for the lesson's opening character (the Classical artistic preset), with the phase 1 transform.
const classical = paramsOf(body)(), ref = pose(), J = D.joints;
const drawingUpper = dist(J.shoulder, J.elbow), s = ref.upper.length / drawingUpper;
if (T.rotation !== 0 || T.anchor !== 'shoulder') throw Error('The overlay supports the recorded transform only.');
const toLesson = q => ({ x: ref.shoulder.x + s * (q.x - J.shoulder.x), y: ref.shoulder.y + s * (q.y - J.shoulder.y) });
const drawn = Object.fromEntries(Object.entries(J).map(([k, j]) => [k, { ...toLesson(j), r: j.r * s }]));
const png = readFileSync(new URL(D.file, here)).toString('base64');
const origin = toLesson({ x: 0, y: 0 }), stage = D.stage.map(toLesson);
const box = { x: Math.min(...stage.map(q => q.x)), y: Math.min(...stage.map(q => q.y)) };
box.w = Math.max(...stage.map(q => q.x)) - box.x; box.h = Math.max(...stage.map(q => q.y)) - box.y;
const now = earlier(ref, classical), next = rebuilt(ref);
const ratio = (j, l) => (j.r / l.upper.length).toFixed(3);
const overlay = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(box.x - .2)} ${f(box.y - 1)} ${f(box.w + 4.8)} ${f(box.h + 1.2)}" width="1000">
<title>Arm joints (phase 2): rebuilt joints over the owner's drawing</title>
<rect x="${f(box.x - .2)}" y="${f(box.y - 1)}" width="${f(box.w + 4.8)}" height="${f(box.h + 1.2)}" fill="#fff"/>
<clipPath id="stage"><polygon points="${stage.map(pt).join(' ')}"/></clipPath>
<image clip-path="url(#stage)" x="${f(origin.x)}" y="${f(origin.y)}" width="${f(D.size.width * s)}" height="${f(D.size.height * s)}" opacity=".55" href="data:image/png;base64,${png}"/>
${Object.values(drawn).map(j => `<circle cx="${f(j.x)}" cy="${f(j.y)}" r="${f(j.r)}" fill="none" stroke="${orange}" stroke-width=".03" stroke-dasharray=".08 .05"/>`).join('')}
${circles(now, grey, .03, 'stroke-dasharray=".05 .04"')}
${skeleton(ref, ink, .03)}
${circles(next, blue, .035)}
${[`Faded: first stage of arm-stages.png. Orange dashed: fitted joint circles.`, `Blue: rebuilt joints. Grey dashed: the joints the lesson drew before phase 2.`,
  `Dark: lesson reference pose (Classical artistic preset). Phase 1 transform: rotation ${T.rotation}°,`, `shoulder centres together, scale ${f(s)} lesson units per pixel (from the upper-arm length).`]
  .map((t, i) => text(box.x, box.y - .76 + .2 * i, t, .15)).join('')}
${text(box.x + box.w + .2, box.y + .4, 'Joint radius ÷ upper-arm length', .17)}
${text(box.x + box.w + .2, box.y + .7, 'joint: drawing · rebuilt · before', .15)}
${ArmJoints.ids.map((k, i) => text(box.x + box.w + .2, box.y + 1 + .3 * i, `${k}: ${(J[k].r / drawingUpper).toFixed(3)} · ${ratio(next[i], ref)} · ${ratio(now[i], ref)}`, .15)).join('')}
${text(box.x + box.w + .2, box.y + 2.1, 'The rebuilt wrist follows the forearm, which is shorter', .15)}
${text(box.x + box.w + .2, box.y + 2.3, 'in this preset than in the drawing (0.629 against 0.710).', .15)}
</svg>
`;

// 2. The checkpoint set: each case's rebuilt joints (blue) over the earlier ones (grey dashed). Every cell has the same size, found from
// the extents of all cases' joints about their shoulder centres, so no case is clipped and the reference sits at the same place.
const cols = 4, margin = .35, title = .65, caption = .75;
// The rebuilt arm sets its segment lengths by the length-control hierarchy (ArmJoints.pose); the joints before phase 2 stood on
// BodyGeometry.armStudy. The two elbow cases turn the reference pose, which is the same in both (every length control at 1).
const cases = checkpointCases(body).map(([label, l, p]) => {
  const own = label.startsWith('Elbow') ? l : ArmJoints.pose(G, p);
  return { label, l: own, now: earlier(l, p), next: rebuilt(own) };
});
const extent = cases.flatMap(({ l, now, next }) => [...now, ...next].map(j => ({ x0: j.c.x - j.r - l.shoulder.x, x1: j.c.x + j.r - l.shoulder.x, y0: j.c.y - j.r - l.shoulder.y, y1: j.c.y + j.r - l.shoulder.y })));
const span = k => Math[k.endsWith('0') ? 'min' : 'max'](...extent.map(e => e[k]));
const left = span('x0'), top = span('y0'), cell = { w: Math.max(span('x1') - left + 2 * margin, 5.6), h: span('y1') - top + title + caption + 2 * margin };
const grid = cases.map(({ label, l, now, next }, i) => {
  const cx = (i % cols) * cell.w + margin, cy = Math.floor(i / cols) * cell.h + margin;
  const x = cx - left - l.shoulder.x, y = cy + title - top - l.shoulder.y, bottom = cy + title + span('y1') - top;
  return `<g transform="translate(${f(x)} ${f(y)})">${circles(now, grey, .025, 'stroke-dasharray=".05 .04"')}${skeleton(l, ink, .025)}${circles(next, blue, .03)}</g>` +
    text(cx, cy + .3, label, .26) +
    text(cx, bottom + .3, 'radius ÷ upper arm:', .2) +
    text(cx, bottom + .56, next.map(q => q.id + ' ' + ratio(q, l)).join(' · '), .2);
}).join('\n');
const rows = Math.ceil(cases.length / cols);
const checkpoints = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * cell.w} ${rows * cell.h}" width="1000">
<title>Arm joints (phase 2): checkpoint set (blue: rebuilt joints; grey dashed: the joints before phase 2)</title>
<rect width="${cols * cell.w}" height="${rows * cell.h}" fill="#fff"/>
${grid}
</svg>
`;

writeFileSync(new URL('arm-joints-overlay.svg', here), overlay);
writeFileSync(new URL('arm-joints-checkpoints.svg', here), checkpoints);
console.log(JSON.stringify({ proportions: R, overlay: Object.fromEntries(ArmJoints.ids.map((k, i) => [k, { drawing: f(J[k].r / drawingUpper), rebuilt: f(next[i].r / ref.upper.length), before: f(now[i].r / ref.upper.length) }])) }));
