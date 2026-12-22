/* Shared by the arm's audit scripts (#70, construction reset): loading the body modules, the arm poses, the recorded checkpoint set
 * and the SVG helpers. Every arm phase renders the same checkpoint set, so it is defined once, here. Reads the body geometry only. */
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const body = new URL('../', import.meta.url);
// The modules G.armStudy and the body presets need, in the body page's order (generate.mjs).
const bodyModules = ['../head/features.logic.js', '../head/features.results.js', '../head/face-contour.logic.js', '../head/head.logic.js',
  '../head/head.results.js', '../head/parameters.knowledge.js', '../head/profile.logic.js', 'proportions.logic.js', 'body.logic.js', 'catalog.knowledge.js'];

// The body geometry and presets, plus the named globals of any further modules (paths relative to body/), loaded after them.
export function loadBody(extra = {}) {
  const ctx = vm.createContext({});
  const exports = Object.keys(extra).map(name => `globalThis.${name}=${name};`).join('');
  vm.runInContext([...bodyModules, ...Object.values(extra)].map(f => readFileSync(new URL(f, body), 'utf8')).join('\n;\n') +
    ';globalThis.G=BodyGeometry;globalThis.Presets=BodyPresets;' + exports, ctx);
  return ctx;
}

// The lesson's reference pose for a body preset (its basis, height and other values, as choosing it in the lesson sets them),
// optionally with further values.
export const paramsOf = ({ G, Presets }) => (preset = 'classical', p = {}) => ({ ...G.defaults, ...Presets[preset].values, ...p });
export const poseOf = body => (preset, p) => body.G.armStudy(paramsOf(body)(preset, p));
// The same pose with the forearm turned about the elbow.
export function bent(G, l, degrees) {
  const a = degrees * Math.PI / 180, d = sub(l.wrist, l.elbow);
  const wrist = { x: l.elbow.x + d.x * Math.cos(a) - d.y * Math.sin(a), y: l.elbow.y + d.x * Math.sin(a) + d.y * Math.cos(a) };
  return { ...l, wrist, fore: G.segment(l.elbow, wrist) };
}
// The arm's checkpoint set, recorded in the README ("Arm reference audit (phase 1)"): [label, pose, character parameters] for each
// case. The two elbow cases keep the reference pose's parameters; only their drawn bend differs.
export function checkpointCases(body) {
  const params = paramsOf(body), ref = body.G.armStudy(params());
  const cases = [
    ['Reference (Classical artistic 8H)', 'classical'], ['Arm length 0.85', 'classical', { armLength: .85 }], ['Arm length 1.15', 'classical', { armLength: 1.15 }],
    ['Upper-arm length 0.8', 'classical', { upperArmLength: .8 }], ['Upper-arm length 1.2', 'classical', { upperArmLength: 1.2 }],
    ['Forearm length 0.8', 'classical', { forearmLength: .8 }], ['Forearm length 1.2', 'classical', { forearmLength: 1.2 }],
    ['Balanced compact (6.4H) preset', 'compact'], ['Chibi (3H) preset', 'chibi'],
  ].map(([label, preset, p]) => [label, body.G.armStudy(params(preset, p)), params(preset, p)]);
  // Screen y points down, so a positive turn opens the elbow (forearm lowered) and a negative one bends it further.
  cases.push(['Elbow 30° more bent', bent(body.G, ref, -30), params()], ['Elbow 30° straighter', bent(body.G, ref, 30), params()]);
  return cases;
}

export const f = v => +v.toFixed(4), pt = p => `${f(p.x)},${f(p.y)}`;
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y }), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const deg = u => Math.atan2(u.y, u.x) * 180 / Math.PI;
export const fromVertical = u => Math.atan2(-u.x, u.y) * 180 / Math.PI;
export const colours = { ink: '#1d2b3a', teal: '#1f7a7a', orange: '#d9731a', red: '#c62828', grey: '#b8c0c8', blue: '#2f6db5' };
export const cross = (c, colour, w, s = .09) =>
  `<path d="M${f(c.x - s)} ${f(c.y)}H${f(c.x + s)}M${f(c.x)} ${f(c.y - s)}V${f(c.y + s)}" stroke="${colour}" stroke-width="${w}"/>`;
export const skeleton = (l, colour = colours.ink, w = .035, extra = '') =>
  `<polyline points="${pt(l.shoulder)} ${pt(l.elbow)} ${pt(l.wrist)}" fill="none" stroke="${colour}" stroke-width="${w}" ${extra}/>` +
  ['shoulder', 'elbow', 'wrist'].map(k => cross(l[k], colour, w)).join('');
export const text = (x, y, t, size = .17, colour = colours.ink, anchor = 'start') =>
  `<text x="${f(x)}" y="${f(y)}" font-size="${size}" font-family="sans-serif" fill="${colour}" text-anchor="${anchor}">${t}</text>`;
