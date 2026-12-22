/* The rebuilt arm's joints (#70, construction reset phase 2): the shoulder, elbow and wrist circles, centred on the joint centres
 * of the arm's reference pose (BodyGeometry.armStudy), each sized by ArmJointProportions (arm-joints.knowledge.js) from the
 * segment it follows. Planar. This module owns the joints only: no mass, support form or contour reads or extends it yet.
 * It reads no character parameter and no study input, so the arm's length controls and the presets change a joint only through
 * the segment lengths. The shared ShoulderConstruction is not used: the neck-to-shoulder study keeps it unchanged, as research.
 *
 * The arm's length controls form a hierarchy (pose): the overall arm scale (armLength) multiplies both segments, the upper-arm
 * and forearm scales each multiply their own segment only. Each segment is its preset length (the reference pose with every
 * length control at 1) times those scales, exactly, so the overall scale keeps the two segments' ratio and neither segment
 * control moves the other segment. BodyGeometry.armStudy is not exact here (its segment lengths come from the standing figure,
 * whose joints have a fixed sideways offset), so the rebuilt arm uses pose instead; armStudy is unchanged for its other users. */
const ArmJoints=(()=>{
 const R=ArmJointProportions,ids=['shoulder','elbow','wrist'];
 // The joints of an arm pose {shoulder, elbow, wrist, upper, fore}: {id, c, r} for each, in chain order.
 const construct=l=>ids.map(id=>({id,c:l[id],r:R[id].ratio*l[R[id].of].length}));
 // The rebuilt arm's reference pose for parameters p, from BodyGeometry G: the preset pose's shoulder and segment directions,
 // with the segment lengths set by the length-control hierarchy. Returns {shoulder, elbow, wrist, upper, fore}.
 const scales=Object.freeze({upper:['armLength','upperArmLength'],fore:['armLength','forearmLength']});
 const unitScales={armLength:1,upperArmLength:1,forearmLength:1};
 function pose(G,p){const unit=G.armStudy({...p,...unitScales}),len=k=>scales[k].reduce((v,key)=>v*p[key],unit[k].length);
  const shoulder=unit.shoulder,elbow=unit.upper.at(len('upper')/unit.upper.length),wrist=G.P(elbow.x+unit.fore.u.x*len('fore'),elbow.y+unit.fore.u.y*len('fore'));
  return {shoulder,elbow,wrist,upper:G.segment(shoulder,elbow),fore:G.segment(elbow,wrist)};}
 return {ids,construct,pose,scales};
})();
if(typeof module!=='undefined')module.exports=ArmJoints;
