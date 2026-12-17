/* The shoulder joint and the shoulder mass: one definition shared by the arm study and the neck-to-shoulder study (#35, #51). Planar.
 * This module owns the shoulder joint's radius and the shoulder mass's dimensions. The mass is anchored by its proximal tip on
 * the joint's proximal boundary, on the upper-arm segment (the shared anchoring rule in construction-shape.logic.js). Its
 * study inputs, shoulderJoint and upperLength, are defined once in shoulder-construction.knowledge.js.
 * Each study supplies its own references: the arm study its bent reference pose, the neck-to-shoulder study the standing side of
 * BodyGeometry.build. Either computes the shoulder once, here, and neither depends on the other study's solver. */
const ShoulderConstruction=(()=>{
 const Sh=ConstructionShape,D=StudyParameterContract.defaults(ShoulderParameters);
 // The joint: the shoulder centre and its radius. shoulderJoint is a study input of the arm study; other studies use the default.
 const joint=(l,{detailUnit=1,shoulderJoint=D.shoulderJoint}={})=>({id:'shoulder',c:l.shoulder,r:.32*detailUnit*shoulderJoint});
 // The mass, as a region of the shared construction. Its default length reaches the distal end of the original shoulder oval
 // (.38 of the upper segment from the joint centre); its half-width is the Shoulder mass scale in the scale unit.
 const region=(l,p,j,{scaleUnit=1,upperLength=D.upperLength}={})=>({name:'upper',massId:'shoulder mass',length:(.38*l.upper.length+j.r)*upperLength,halfWidth:.42*p.arm*scaleUnit});
 // Both shapes and how the mass sits on the joint, for a study that is not a two-segment chain.
 function construct(l,p,opts={}){const j=joint(l,opts),g=region(l,p,j,opts),shape=Sh.jointShape(j.c,j.r,l.upper),mass=Sh.anchored(l.upper,shape,g.length,g.halfWidth);return {joint:shape,mass,seating:{mass:'upper',joint:'shoulder',...Sh.seat(mass,shape)}};}
 return {joint,region,construct};
})();
if(typeof module!=='undefined')module.exports=ShoulderConstruction;
