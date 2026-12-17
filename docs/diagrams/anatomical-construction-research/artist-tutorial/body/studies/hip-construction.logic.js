/* The hip joint and the thigh mass: one definition shared by the leg study and the pelvis-and-hip study (#35, #51). Planar, in the
 * coordinates of the standing figure's own legs (BodyGeometry.build).
 * This module owns the hip joint's radius and the thigh mass's dimensions. The mass is anchored by its proximal tip on the joint's
 * proximal boundary, on the thigh segment (the shared anchoring rule in construction-shape.logic.js); its containment of the joint
 * is reported, not enforced. Its study inputs, hipJoint and thighLength, are defined once in hip-construction.knowledge.js.
 * Each study computes the hip here, and neither depends on the other study's solver. */
const HipConstruction=(()=>{
 const Sh=ConstructionShape,D=StudyParameterContract.defaults(HipParameters);
 // The joint: the hip centre and its radius, in the detail unit.
 const joint=(l,{detailUnit=1,hipJoint=D.hipJoint}={})=>({id:'hip',c:l.hip,r:.23*detailUnit*hipJoint});
 // The thigh mass, as a region of the shared construction. Its default length reaches the distal end of the existing thigh oval
 // (1.10 of the femur from the joint centre); its half-width is the existing thigh's, from Thigh mass scale.
 const region=(l,m,j,{thighLength=D.thighLength}={})=>({name:'thigh',massId:'thigh mass',length:(1.10*l.femur.length+j.r)*thighLength,halfWidth:m.thighRadius*m.p.thigh});
 // Both shapes and how the mass sits on the joint, for a study that is not a two-segment chain.
 function construct(l,m,opts={}){const j=joint(l,{detailUnit:m.detailUnit,...opts}),g=region(l,m,j,opts),shape=Sh.jointShape(j.c,j.r,l.femur),mass=Sh.anchored(l.femur,shape,g.length,g.halfWidth);return {joint:shape,mass,seating:{mass:'thigh',joint:'hip',...Sh.seat(mass,shape)}};}
 return {joint,region,construct};
})();
if(typeof module!=='undefined')module.exports=HipConstruction;
