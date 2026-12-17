/* The arm study's research inputs (#35, #51), in the study parameter contract's shape (study-parameter.contracts.js). The shoulder's
 * inputs are the shared shoulder definitions (shoulder-construction.knowledge.js); the elbow and forearm inputs are the arm's own.
 * Their order is the panel's order. */
const ArmStudyParameters=(()=>{
 const shoulder=Object.fromEntries(ShoulderParameters.map(d=>[d.key,d]));
 return StudyParameterContract.define([shoulder.shoulderJoint,
  {key:'elbowJoint',default:1,domain:{kind:'positive'},control:{label:'Elbow joint radius scale',min:.6,max:1.4,step:.05}},
  shoulder.upperLength,
  {key:'foreLength',default:1,domain:{kind:'positive'},control:{label:'Forearm mass length scale',min:.6,max:1.4,step:.05}}]);
})();
// What the arm study's panel says: the lesson controls it does not read (they shape only the existing connecting contours), the
// label of its view choice and of each overlap order, and the names its report uses.
const ArmStudyText={legacy:['shoulderCurve','jointSoftness','upperFullness','upperContour','upperTaper','foreFullness','foreContour','foreTaper'],choiceLabel:'Elbow overlap order',choices:{neutral:'Neutral · unresolved study',upper:'Upper arm nearer the viewer',forearm:'Forearm nearer the viewer'},masses:{upper:'Shoulder mass',forearm:'Forearm mass'},limbs:['Arm'],widths:'Shoulder and Forearm mass scale set the widths, and the arm length controls move the joints.'};
