/* The hip's own parameter definitions (#51), in the study parameter contract's shape (study-parameter.contracts.js). They belong
 * to the shared hip form, not to one study: the leg study and the pelvis-and-hip study both list these same definitions, so a
 * lesson hosting both keeps one value for each. Scales are relative to the hip's default dimensions. */
const HipParameters=StudyParameterContract.define([
 {key:'hipJoint',default:1,domain:{kind:'positive'},control:{label:'Hip joint radius scale',min:.6,max:1.4,step:.05}},
 {key:'thighLength',default:1,domain:{kind:'positive'},control:{label:'Thigh mass length scale',min:.6,max:1.4,step:.05}}]);
