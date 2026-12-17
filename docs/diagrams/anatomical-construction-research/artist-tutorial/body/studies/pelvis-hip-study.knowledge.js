/* The pelvis-and-hip study's research inputs (#51, slice 3), in the study parameter contract's shape (study-parameter.contracts.js).
 * Their order is the panel's order.
 *   hipJoint, thighLength: the shared hip definitions (hip-construction.knowledge.js), the same objects the leg study lists, so a
 *     lesson hosting both studies keeps one value for each and the two studies build one hip and one thigh.
 *   pelvicAttachment: the outer hip's upper endpoint on the pelvic ellipse, measured along its boundary from its widest point (0)
 *     up to its top (1).
 *   thighAttachment: the transition hypothesis's anchor on the thigh mass's lateral side, measured along its boundary from its
 *     widest point (0) up to its proximal tip (1).
 *   transitionExtent, transitionCurvature; pelvisJunctionExtent, pelvisJunctionCurvature; thighJunctionExtent,
 *     thighJunctionCurvature: the outer hip's three tangent-fillet instances (PelvisHipTransitions below).
 *   crotchAttachment: the crotch junction's anchor on the thigh mass's medial side, measured along its boundary from its widest
 *     point (0) up to its proximal tip (1).
 *   crotchExtent, crotchCurvature: the crotch junction's tangent-fillet instance.
 * Keys, domains and default ranges of the instances' inputs come from the operation's contract; each instance owns its defaults
 * and labels. Curvature is valid for any value ≥ 0; the sliders show a narrower range.
 * Defaults come from a sweep of every basis, both sides and body units from 0.01 to 1e7: the outer hip's extents are 0.3, the
 * largest tested share at which as many configurations resolve as at any smaller one (at 0.6 the transition crosses the thigh's
 * proximal end, and the junctions' tangents stop meeting, in many more); the crotch attachment is 0.1, low on the medial side,
 * because higher attachments rise above the crotch height in the compact bases. The crotch extent changes no resolution there. */

// The study's transition instances: each a configured use of the catalog's tangent fillet (transition-operations.knowledge.js).
//   transition: the transition hypothesis's connection between the pelvic boundary and the thigh mass. Its extent is a share of
//     the tangent rails, from their corner back to the attachments.
//   pelvisJunction, thighJunction: the combination hypothesis's junctions at the buttock mass's crossings with the pelvic
//     ellipse and the thigh mass. Each extent is a share of the neighbouring boundaries up to the span the region allows each
//     junction. Each junction owns its own inputs.
//   crotch: the junction from the central crotch reference to the thigh's medial side. Its extent is a share of its tangent
//     rails, as the transition's is.
const PelvisHipTransitions=[
 {key:'transition',operation:'tangentFillet',defaults:{extent:.3,curvature:1},labels:{extent:'Transition: extent (0 keeps the corner, 1 spans to the attachments)',curvature:'Transition: curvature (conic weight; 0 is straight)'}},
 {key:'pelvisJunction',operation:'tangentFillet',defaults:{extent:.3,curvature:1},labels:{extent:'Combination pelvis junction: extent (0 keeps the crossing\'s corner)',curvature:'Combination pelvis junction: curvature'}},
 {key:'thighJunction',operation:'tangentFillet',defaults:{extent:.3,curvature:1},labels:{extent:'Combination thigh junction: extent (0 keeps the crossing\'s corner)',curvature:'Combination thigh junction: curvature'}},
 {key:'crotch',operation:'tangentFillet',defaults:{extent:.6,curvature:1},labels:{extent:'Crotch: extent (0 keeps the corner, 1 spans to the attachments)',curvature:'Crotch: curvature'}}];
const PelvisHipStudyParameters=(()=>{
 const hip=Object.fromEntries(HipParameters.map(d=>[d.key,d])),inputs=key=>{const i=PelvisHipTransitions.find(x=>x.key===key);return TransitionOperationContract.parameters(i,TransitionOperationCatalog.resolve(i.operation));};
 return StudyParameterContract.define([hip.hipJoint,hip.thighLength,
  {key:'pelvicAttachment',default:.75,domain:{kind:'unitInterval'},control:{label:'Pelvic attachment (widest point → top of the pelvic mass)',min:0,max:1,step:.05}},
  {key:'thighAttachment',default:0,domain:{kind:'unitInterval'},control:{label:'Thigh attachment (widest point → proximal tip, lateral side)',min:0,max:1,step:.05}},
  ...inputs('transition'),...inputs('pelvisJunction'),...inputs('thighJunction'),
  {key:'crotchAttachment',default:.1,domain:{kind:'unitInterval'},control:{label:'Crotch attachment (widest point → proximal tip, medial side)',min:0,max:1,step:.05}},
  ...inputs('crotch')]);
})();
// What the pelvis-and-hip study's panel says: the lesson controls it does not read (they shape only the existing contours), the
// label of its view choice and of each hypothesis, and the names its report uses.
const PelvisHipStudyText={legacy:['hipCurve','thighContour'],choiceLabel:'Outer hip hypothesis',choices:{neutral:'Neutral · compare candidates, none selected',transition:'Outer hip as a transition',mass:'Buttock mass defines the outer hip',combination:'Buttock mass joined by transitions'},sides:["Viewer's left","Viewer's right"],widths:'The pelvic reference sets the experimental pelvic mass; Buttock mass sets the buttock mass; Thigh mass scale sets the thigh, whose hip joint radius and length scales are shared with the leg study. The transition controls shape only the transition hypothesis. Each combination junction, pelvis and thigh, owns its own extent and curvature. The crotch has its own attachment, extent and curvature, and no outer hip control changes it.'};
