/* Arm reference audit (reset phase 1, #70): draw the lesson's reference arm pose over the owner's drawing, and the phase's fixed
 * checkpoint set, as two self-contained SVG files next to this script. It reads the body geometry only; it changes nothing.
 * Usage, from the repository root: node docs/diagrams/anatomical-construction-research/artist-tutorial/body/audits/arm-reference-audit.build.mjs
 * The measurements and the overlay transform are in arm-reference.knowledge.mjs; the README's "Arm reference audit" reads the results. */
import { readFileSync, writeFileSync } from 'node:fs';
import { armReferenceDrawing as D, armReferenceTransform as T } from './arm-reference.knowledge.mjs';
import { loadBody, poseOf, checkpointCases, f, pt, sub, dist, deg, fromVertical, colours, cross, skeleton, text } from './arm-audit.logic.mjs';

const here = new URL('./', import.meta.url);
const body = loadBody(), pose = poseOf(body);
const { orange, red, grey } = colours;

// 1. The reference overlay, for the lesson's opening character (the Classical artistic preset).
const ref = pose(), J = D.joints;
const drawingUpper = dist(J.shoulder, J.elbow), s = ref.upper.length / drawingUpper; // lesson units per drawing pixel
if (T.rotation !== 0 || T.anchor !== 'shoulder') throw Error('The overlay supports the recorded transform only.');
const toLesson = q => ({ x: ref.shoulder.x + s * (q.x - J.shoulder.x), y: ref.shoulder.y + s * (q.y - J.shoulder.y) });
const drawn = Object.fromEntries(Object.entries(J).map(([k, j]) => [k, { ...toLesson(j), r: j.r * s }]));
const residual = k => dist(drawn[k], ref[k]);
const png = readFileSync(new URL(D.file, here)).toString('base64');
const origin = toLesson({ x: 0, y: 0 }), stage = D.stage.map(toLesson);
const box = { x: Math.min(...stage.map(q => q.x)), y: Math.min(...stage.map(q => q.y)) };
box.w = Math.max(...stage.map(q => q.x)) - box.x; box.h = Math.max(...stage.map(q => q.y)) - box.y;
const overlay = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(box.x - .2)} ${f(box.y - 1)} ${f(box.w + 4.4)} ${f(box.h + 1.2)}" width="1000">
<title>Arm reference audit: lesson reference pose over the owner's drawing</title>
<rect x="${f(box.x - .2)}" y="${f(box.y - 1)}" width="${f(box.w + 4.4)}" height="${f(box.h + 1.2)}" fill="#fff"/>
<clipPath id="stage"><polygon points="${stage.map(pt).join(' ')}"/></clipPath>
<image clip-path="url(#stage)" x="${f(origin.x)}" y="${f(origin.y)}" width="${f(D.size.width * s)}" height="${f(D.size.height * s)}" opacity=".55" href="data:image/png;base64,${png}"/>
${Object.values(drawn).map(j => `<circle cx="${f(j.x)}" cy="${f(j.y)}" r="${f(j.r)}" fill="none" stroke="${orange}" stroke-width=".03" stroke-dasharray=".08 .05"/>` + cross(j, orange, .03)).join('')}
${skeleton(ref)}
${['elbow', 'wrist'].map(k => `<line x1="${f(drawn[k].x)}" y1="${f(drawn[k].y)}" x2="${f(ref[k].x)}" y2="${f(ref[k].y)}" stroke="${red}" stroke-width=".03"/>`).join('')}
${[`Faded: first stage of arm-stages.png. Orange: fitted joint circles and centres.`, `Dark: lesson reference pose (Classical artistic preset). Red: joint-centre differences.`,
  `One transform for the whole drawing: rotation ${T.rotation}°, shoulder centres together,`, `scale ${f(s)} lesson units per pixel (from the upper-arm length).`]
  .map((t, i) => text(box.x, box.y - .76 + .2 * i, t, .15)).join('')}
${text(box.x + box.w + .2, box.y + .4, 'Joint-centre difference', .17)}
${['shoulder', 'elbow', 'wrist'].map((k, i) => text(box.x + box.w + .2, box.y + .7 + .3 * i, `${k}: ${residual(k).toFixed(3)} (${(100 * residual(k) / ref.upper.length).toFixed(1)}% of upper arm)`, .15)).join('')}
${text(box.x + box.w + .2, box.y + 1.8, `Forearm / upper arm: drawing ${(dist(J.elbow, J.wrist) / drawingUpper).toFixed(3)}, lesson ${(ref.fore.length / ref.upper.length).toFixed(3)}`, .15)}
${text(box.x + box.w + .2, box.y + 2.1, `Upper arm from vertical: drawing ${fromVertical(sub(J.elbow, J.shoulder)).toFixed(1)}°, lesson ${fromVertical(ref.upper.u).toFixed(1)}°`, .15)}
${text(box.x + box.w + .2, box.y + 2.4, `Forearm below horizontal: drawing ${deg(sub(J.wrist, J.elbow)).toFixed(1)}°, lesson ${deg(ref.fore.u).toFixed(1)}°`, .15)}
</svg>
`;

// 2. The checkpoint set: each case drawn beside the reference pose (grey), with the shoulder centres together.
const cases = checkpointCases(body);
const cols = 4, cell = { w: 5.2, h: 7.2 };
const grid = cases.map(([label, l], i) => {
  const x = (i % cols) * cell.w - l.shoulder.x + 1.6, y = Math.floor(i / cols) * cell.h + .6;
  return `<g transform="translate(${f(x)} ${f(y)})">${skeleton(ref, grey, .03)}${skeleton(l)}${text(l.shoulder.x - 1.4, -.25, label, .26)}` +
    text(l.shoulder.x - 1.4, 6.35, `upper ${l.upper.length.toFixed(2)} · forearm ${l.fore.length.toFixed(2)} · ratio ${(l.fore.length / l.upper.length).toFixed(3)}`, .2) + '</g>';
}).join('\n');
const rows = Math.ceil(cases.length / cols);
const checkpoints = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * cell.w} ${rows * cell.h}" width="1000">
<title>Arm reference audit: phase 1 checkpoint set (grey: reference pose)</title>
<rect width="${cols * cell.w}" height="${rows * cell.h}" fill="#fff"/>
${grid}
</svg>
`;

writeFileSync(new URL('arm-reference-overlay.svg', here), overlay);
writeFileSync(new URL('arm-reference-checkpoints.svg', here), checkpoints);
console.log(JSON.stringify({ scale: f(s), residuals: Object.fromEntries(['shoulder', 'elbow', 'wrist'].map(k => [k, f(residual(k))])),
  ratio: { drawing: f(dist(J.elbow, J.wrist) / drawingUpper), lesson: f(ref.fore.length / ref.upper.length) } }));
