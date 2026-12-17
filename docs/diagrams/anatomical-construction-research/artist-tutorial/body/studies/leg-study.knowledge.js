/* The leg study's research inputs (#35, #51), in the study parameter contract's shape (study-parameter.contracts.js). The hip's
 * inputs are the shared hip definitions (hip-construction.knowledge.js); the knee and calf inputs are the leg's own. Their order
 * is the panel's order. */
const LegStudyParameters=(()=>{
 const hip=Object.fromEntries(HipParameters.map(d=>[d.key,d]));
 return StudyParameterContract.define([hip.hipJoint,
  {key:'kneeJoint',default:1,domain:{kind:'positive'},control:{label:'Knee joint radius scale',min:.6,max:1.4,step:.05}},
  hip.thighLength,
  {key:'calfLength',default:1,domain:{kind:'positive'},control:{label:'Calf mass length scale',min:.6,max:1.4,step:.05}}]);
})();
// What the leg study's panel says: the lesson controls it does not read (they shape only the existing connecting contours), the
// label of its view choice and of each overlap order, and the names its report uses.
const LegStudyText={legacy:['hipCurve','jointSoftness','thighFullness','thighContour','thighTaper','calfFullness','calfContour','calfTaper'],choiceLabel:'Knee overlap order',choices:{neutral:'Neutral · unresolved study',thigh:'Thigh nearer the viewer',calf:'Calf nearer the viewer'},masses:{thigh:'Thigh mass',calf:'Calf mass'},limbs:["Viewer's left leg","Viewer's right leg"],widths:'Thigh and Calf mass scale set the widths, and the leg proportions move the joints. The hip joint joins the thigh outline only where the boundaries put it; the pelvis, buttocks and crotch are not part of this study.'};
