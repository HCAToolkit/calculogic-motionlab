/* The shoulder's own parameter definitions (#51), in the study parameter contract's shape (study-parameter.contracts.js). They
 * belong to the shared shoulder form, not to one study: the arm study exposes them; the neck-to-shoulder study uses their
 * defaults. Scales are relative to the shoulder's default dimensions. */
const ShoulderParameters=StudyParameterContract.define([
 {key:'shoulderJoint',default:1,domain:{kind:'positive'},control:{label:'Shoulder joint radius scale',min:.6,max:1.4,step:.05}},
 {key:'upperLength',default:1,domain:{kind:'positive'},control:{label:'Shoulder mass length scale',min:.6,max:1.4,step:.05}}]);
