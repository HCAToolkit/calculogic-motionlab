/* Construction-derived leg contour, an experiment for #35. Planar, in the coordinates of the standing figure's own legs.
 * The leg owns its meaning: the knee and ankle joints, the calf mass, their dimensions and the study's research inputs. The
 * hip joint and the thigh mass are the shared hip definition (hip-construction.logic.js), which the pelvis-and-hip study also
 * uses. The geometry is the shared two-segment limb construction in limb-construction.logic.js, the same one
 * the arm study uses; nothing here is inherited from the arm's dimensions or anatomy.
 * Construction principle (#37): each mass is anchored by its proximal tip to its joint's proximal boundary, on the segment
 * axis, and extends distally; width and length never move the tip, and containment of the joint is reported, not enforced.
 * The leg is studied on its own. The hip joint's arc joins the thigh outline only where the boundary relationships put it
 * there; how the thigh attaches to the pelvis, buttocks and crotch belongs to a later pelvis study. A standing leg is
 * nearly straight, so the knee often has no crease: the exterior is still the resolved contour, and no inner line is made up.
 * The foot stays the existing placeholder. No artistic adjustment is applied. */
const LegConstruction=(()=>{
 const L=LimbConstruction,H=HipConstruction;
 const overlapOrders=['thigh','calf','neutral'];
 // Research inputs for the study only (leg-study.knowledge.js); they are not character parameters and are not saved.
 const C=StudyParameterContract,studyDefaults=C.defaults(LegStudyParameters);
 // The leg's parts, as the shared construction names them.
 const chain={joints:['hip','knee','ankle'],regions:[{name:'thigh',massId:'thigh mass',title:'thigh'},{name:'calf',massId:'calf mass',title:'calf'}]};

 // 1. Construction: the leg's dimensions. `l` is one side of BodyGeometry.build (hip, knee, ankle, femur, shin) and `m` that
 // build, whose joint radii and mass half-widths are the existing leg's. The hip joint and the thigh mass are the shared hip
 // definition (hip-construction.logic.js). The calf's default length reaches the distal end of the existing calf oval (.57 of
 // the shin from the knee centre), as the thigh's does for its oval.
 function construct(l,m,{study={}}={}){
  const s=C.resolve(LegStudyParameters,study),p=m.p;
  const hip=H.joint(l,{detailUnit:m.detailUnit,hipJoint:s.hipJoint}),r={hip:hip.r,knee:m.kneeRadius*s.kneeJoint,ankle:m.ankleRadius};
  const k=L.construct({segments:[l.femur,l.shin],joints:[hip,{id:'knee',c:l.knee,r:r.knee},{id:'ankle',c:l.ankle,r:r.ankle}],
   regions:[H.region(l,m,hip,{thighLength:s.thighLength}),{name:'calf',massId:'calf mass',length:(.57*l.shin.length+r.knee)*s.calfLength,halfWidth:m.calfRadius*p.calf}]});
  return {study:s,...k};
 }
 const relate=k=>L.relate(k,chain);
 // 3. Visibility, for the leg's overlap orders at the knee.
 const select=(r,order)=>L.select(r,order,overlapOrders);
 // Both legs are drawn together, so the two most recent constructions are kept. The key holds every input the construction reads,
 // including the detail unit that sizes the hip joint (it differs from the detail scale for a migrated character).
 const cached=ResolutionCache.cache(2);
 function resolve(l,m,opts={}){const o={study:C.resolve(LegStudyParameters,opts.study)},key=JSON.stringify([l.hip,l.knee,l.ankle,m.detailScale,m.detailUnit,m.kneeRadius,m.ankleRadius,m.thighRadius,m.calfRadius,m.p.thigh,m.p.calf,o]);return cached(key,()=>{const construction=construct(l,m,o);return {construction,relations:relate(construction)};});}
 function derive(l,m,opts={}){const r=resolve(l,m,opts);return {...r,selection:r.relations.problems.length?null:select(r.relations,opts.overlap||'neutral')};}
 return {overlapOrders,studyDefaults,chain,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=LegConstruction;
