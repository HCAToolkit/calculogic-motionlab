/* The leg study's research inputs (#35, #51), in the study parameter contract's shape (study-parameter.contracts.js). Their order
 * is the panel's order. */
const LegStudyParameters=[
 {key:'hipJoint',default:1,domain:{kind:'positive'},control:{label:'Hip joint radius scale',min:.6,max:1.4,step:.05}},
 {key:'kneeJoint',default:1,domain:{kind:'positive'},control:{label:'Knee joint radius scale',min:.6,max:1.4,step:.05}},
 {key:'thighLength',default:1,domain:{kind:'positive'},control:{label:'Thigh mass length scale',min:.6,max:1.4,step:.05}},
 {key:'calfLength',default:1,domain:{kind:'positive'},control:{label:'Calf mass length scale',min:.6,max:1.4,step:.05}}];
