/* The neck-to-shoulder study's research inputs (#51, slice 2), in the study parameter contract's shape
 * (study-parameter.contracts.js). Their order is the panel's order.
 *   neckAttachment: the transition hypothesis's anchor on the neck side, from the neck mass's widest point (0) up to the neck
 *     root (1), measured along the side. Below the widest point the neck boundary already turns inward, and the conic used there
 *     could not leave from there tangentially, so the domain stops at the widest point.
 *   shoulderAttachment: its anchor on the shoulder mass, from the mass's proximal tip (0) to its medial side (1).
 *   transitionExtent, transitionCurvature; neckJunctionExtent, neckJunctionCurvature; shoulderJunctionExtent,
 *     shoulderJunctionCurvature: the inputs of the study's three tangent-fillet instances (NeckShoulderTransitions below). Their
 *     keys, domains and default ranges come from the operation's contract; each instance owns its defaults and labels.
 *   trapeziusWidth: the trapezius mass's half-width, in neck half-widths.
 * Curvature is valid for any value ≥ 0 and the trapezius half-width for any positive value; the sliders show a narrower range. */

// The study's transition instances: each a configured use of the catalog's tangent fillet (transition-operations.knowledge.js).
//   transition: the transition hypothesis's connection between the neck side and the shoulder mass. Its extent is a share of the
//     tangent rails, from their corner back to the attachments.
//   neckJunction, shoulderJunction: the combination hypothesis's junctions at the trapezius mass's crossings. Each extent is a
//     share of the neighbouring boundaries up to the span the region allows each junction. Each junction owns its own inputs;
//     their defaults equal the transition's.
const NeckShoulderTransitions=[
 {key:'transition',operation:'tangentFillet',defaults:{extent:.6,curvature:1},labels:{extent:'Transition: extent (0 keeps the corner, 1 spans to the attachments)',curvature:'Transition: curvature (conic weight; 0 is straight)'}},
 {key:'neckJunction',operation:'tangentFillet',defaults:{extent:.6,curvature:1},labels:{extent:'Combination neck junction: extent (0 keeps the crossing\'s corner)',curvature:'Combination neck junction: curvature'}},
 {key:'shoulderJunction',operation:'tangentFillet',defaults:{extent:.6,curvature:1},labels:{extent:'Combination shoulder junction: extent (0 keeps the crossing\'s corner)',curvature:'Combination shoulder junction: curvature'}}];
const NeckShoulderStudyParameters=StudyParameterContract.define([
 {key:'neckAttachment',default:.25,domain:{kind:'unitInterval'},control:{label:'Neck attachment (widest point → neck root)',min:0,max:1,step:.05}},
 {key:'shoulderAttachment',default:0,domain:{kind:'unitInterval'},control:{label:'Shoulder attachment (mass tip → medial side)',min:0,max:1,step:.05}},
 ...NeckShoulderTransitions.flatMap(i=>TransitionOperationContract.parameters(i,TransitionOperationCatalog.resolve(i.operation))),
 {key:'trapeziusWidth',default:.5,domain:{kind:'positive'},control:{label:'Trapezius mass half-width (× neck half-width)',min:.2,max:1.2,step:.05}}]);
// What the neck-to-shoulder study's panel says: the lesson controls it does not read (they shape only the existing neck and
// shoulder curves), the label of its view choice and of each hypothesis, and the names its report uses.
const NeckShoulderStudyText={legacy:['trapezius','shoulderCurve'],choiceLabel:'Trapezius hypothesis',choices:{neutral:'Neutral · compare candidates, none selected',transition:'Trapezius as a transition',mass:'Trapezius as a mass',combination:'Trapezius mass joined by transitions'},sides:["Viewer's left","Viewer's right"],widths:'Neck mass scale and neck width set the neck mass; the shoulder mass is the arm study\'s, from Shoulder mass scale (Arm forms lesson); the shoulder span moves the shoulder joints. The transition controls (attachments, extent and curvature) shape only the transition hypothesis. Each combination junction, neck and shoulder, owns its own extent and curvature: adjusting one never changes the other junction or a mass, and its attachment is a crossing of the masses, so it follows them. The trapezius half-width shapes the mass and combination hypotheses.'};
