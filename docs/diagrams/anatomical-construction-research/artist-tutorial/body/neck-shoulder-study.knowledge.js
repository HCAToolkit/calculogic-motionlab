/* The neck-to-shoulder study's research inputs (#51, slice 2), in the study parameter contract's shape
 * (study-parameter.contracts.js). Their order is the panel's order.
 *   neckAttachment: the transition hypothesis's anchor on the neck side, from the neck mass's widest point (0) up to the neck
 *     root (1), measured along the side. Below the widest point the neck boundary already turns inward, and the conic used there
 *     could not leave from there tangentially, so the domain stops at the widest point.
 *   shoulderAttachment: its anchor on the shoulder mass, from the mass's proximal tip (0) to its medial side (1).
 *   transitionExtent, transitionCurvature: how much of the neighbouring boundaries and the space between them the transition
 *     hypothesis's transition takes over (0 to 1), and its conic weight.
 *   neckJunctionExtent, neckJunctionCurvature and shoulderJunctionExtent, shoulderJunctionCurvature: the same two quantities for
 *     the combination's neck–trapezius and trapezius–shoulder junctions. Each junction owns its own pair; the defaults equal the
 *     transition's.
 *   trapeziusWidth: the trapezius mass's half-width, in neck half-widths.
 * Curvature is valid for any value ≥ 0 and the trapezius half-width for any positive value; the sliders show a narrower range. */
const NeckShoulderStudyParameters=[
 {key:'neckAttachment',default:.25,domain:{kind:'unitInterval'},control:{label:'Neck attachment (widest point → neck root)',min:0,max:1,step:.05}},
 {key:'shoulderAttachment',default:0,domain:{kind:'unitInterval'},control:{label:'Shoulder attachment (mass tip → medial side)',min:0,max:1,step:.05}},
 {key:'transitionExtent',default:.6,domain:{kind:'unitInterval'},control:{label:'Transition: extent (0 keeps the corner, 1 spans to the attachments)',min:0,max:1,step:.05}},
 {key:'transitionCurvature',default:1,domain:{kind:'nonNegative'},control:{label:'Transition: curvature (conic weight; 0 is straight)',min:0,max:3,step:.05}},
 {key:'neckJunctionExtent',default:.6,domain:{kind:'unitInterval'},control:{label:'Combination neck junction: extent (0 keeps the crossing\'s corner)',min:0,max:1,step:.05}},
 {key:'neckJunctionCurvature',default:1,domain:{kind:'nonNegative'},control:{label:'Combination neck junction: curvature',min:0,max:3,step:.05}},
 {key:'shoulderJunctionExtent',default:.6,domain:{kind:'unitInterval'},control:{label:'Combination shoulder junction: extent (0 keeps the crossing\'s corner)',min:0,max:1,step:.05}},
 {key:'shoulderJunctionCurvature',default:1,domain:{kind:'nonNegative'},control:{label:'Combination shoulder junction: curvature',min:0,max:3,step:.05}},
 {key:'trapeziusWidth',default:.5,domain:{kind:'positive'},control:{label:'Trapezius mass half-width (× neck half-width)',min:.2,max:1.2,step:.05}}];
