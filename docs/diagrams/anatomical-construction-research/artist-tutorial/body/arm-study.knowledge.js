/* The arm study's research inputs (#35, #51), in the study parameter contract's shape (study-parameter.contracts.js). The shoulder's
 * inputs are the shared shoulder definitions (shoulder-construction.knowledge.js); the elbow and forearm inputs are the arm's own.
 * Their order is the panel's order. */
const ArmStudyParameters=(()=>{
 const shoulder=Object.fromEntries(ShoulderParameters.map(d=>[d.key,d]));
 return [shoulder.shoulderJoint,
  {key:'elbowJoint',default:1,domain:{kind:'positive'},control:{label:'Elbow joint radius scale',min:.6,max:1.4,step:.05}},
  shoulder.upperLength,
  {key:'foreLength',default:1,domain:{kind:'positive'},control:{label:'Forearm mass length scale',min:.6,max:1.4,step:.05}}];
})();
