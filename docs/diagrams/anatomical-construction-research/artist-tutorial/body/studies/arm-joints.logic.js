/* The rebuilt arm's joints (#70, construction reset phase 2): the shoulder, elbow and wrist circles, centred on the joint centres
 * of the arm's reference pose (BodyGeometry.armStudy), each sized by ArmJointProportions (arm-joints.knowledge.js) from the
 * segment it follows. Planar. This module owns the joints only: no mass, support form or contour reads or extends it yet.
 * It reads no character parameter and no study input, so the arm's length controls and the presets change a joint only through
 * the segment lengths. The shared ShoulderConstruction is not used: the neck-to-shoulder study keeps it unchanged, as research. */
const ArmJoints=(()=>{
 const R=ArmJointProportions,ids=['shoulder','elbow','wrist'];
 // The joints of an arm pose {shoulder, elbow, wrist, upper, fore}: {id, c, r} for each, in chain order.
 const construct=l=>ids.map(id=>({id,c:l[id],r:R[id].ratio*l[R[id].of].length}));
 return {ids,construct};
})();
if(typeof module!=='undefined')module.exports=ArmJoints;
