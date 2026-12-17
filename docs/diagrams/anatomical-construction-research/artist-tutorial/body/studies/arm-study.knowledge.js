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
// Derived contour support proportions: these describe the relationship envelopes, never the anatomical masses or joints.
const ArmProfileGeometry=Object.freeze({fullnessSemiAxis:.08,taper:Object.freeze({upper:Object.freeze({station:.82,semiAxis:.08}),forearm:Object.freeze({station:.74,semiAxis:.16})}),shoulderCapExtent:.25,shoulderCapWidth:1.05,elbowTransitionExtent:.25,elbowTransitionWidth:1.08});
// What the arm study's panel says: all arm lesson proportion inputs are active; the view choice and report labels are its own.
const ArmStudyText={legacy:[],choiceLabel:'Elbow overlap order',choices:{neutral:'Neutral · unresolved study',upper:'Upper arm nearer the viewer',forearm:'Forearm nearer the viewer'},masses:{upper:'Shoulder mass',forearm:'Forearm mass'},limbs:['Arm'],widths:'Mass scales and study radii define the anatomy. Contour width sizes the fullness support; fullness position moves it; taper sizes its own support independently. The upper taper is at 82% of its segment, the forearm transition taper at 74%. The contour follows the combined forms, so a neighbouring form can still influence the selected boundary. Rounding shapes the cap and elbow transition without changing the joints or masses; arm lengths move the joints.'};
