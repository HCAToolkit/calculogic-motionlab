/* Construction-derived leg contour, an experiment for #35. Planar, in the coordinates of the standing figure's own legs.
 * The leg owns its meaning: the hip, knee and ankle joints, the thigh and calf masses, their dimensions and the study's
 * research inputs. The geometry is the shared two-segment limb construction in limb-construction.logic.js, the same one
 * the arm study uses; nothing here is inherited from the arm's dimensions or anatomy.
 * Construction principle (#37): each mass is anchored by its proximal tip to its joint's proximal boundary, on the segment
 * axis, and extends distally; width and length never move the tip, and containment of the joint is reported, not enforced.
 * The leg is studied on its own. The hip joint's arc joins the thigh outline only where the boundary relationships put it
 * there; how the thigh attaches to the pelvis, buttocks and crotch belongs to a later pelvis study. A standing leg is
 * nearly straight, so the knee often has no crease: the exterior is still the resolved contour, and no inner line is made up.
 * The foot stays the existing placeholder. No artistic adjustment is applied. */
const LegConstruction=(()=>{
 const L=LimbConstruction;
 const overlapOrders=['thigh','calf','neutral'];
 // Research inputs for the study only; they are not character parameters and are not saved.
 const studyDefaults={hipJoint:1,kneeJoint:1,thighLength:1,calfLength:1};
 // The leg's parts, as the shared construction names them.
 const chain={joints:['hip','knee','ankle'],regions:[{name:'thigh',massId:'thigh mass',title:'thigh'},{name:'calf',massId:'calf mass',title:'calf'}]};

 // 1. Construction: the leg's dimensions. `l` is one side of BodyGeometry.build (hip, knee, ankle, femur, shin) and `m` that
 // build, whose joint radii and mass half-widths are the existing leg's. Default lengths reach the distal ends of the existing
 // thigh and calf ovals (1.10 of the femur and .57 of the shin from their joint centres), as the arm's do for its ovals.
 function construct(l,m,{study={}}={}){
  const s={...studyDefaults,...study},p=m.p;
  for(const [k,v] of Object.entries(s))if(!(Number.isFinite(v)&&v>0))throw Error(`Study input ${k} must be a positive number.`);
  const r={hip:.23*m.detailUnit*s.hipJoint,knee:m.kneeRadius*s.kneeJoint,ankle:m.ankleRadius};
  const k=L.construct({segments:[l.femur,l.shin],joints:[{id:'hip',c:l.hip,r:r.hip},{id:'knee',c:l.knee,r:r.knee},{id:'ankle',c:l.ankle,r:r.ankle}],
   regions:[{name:'thigh',massId:'thigh mass',length:(1.10*l.femur.length+r.hip)*s.thighLength,halfWidth:m.thighRadius*p.thigh},{name:'calf',massId:'calf mass',length:(.57*l.shin.length+r.knee)*s.calfLength,halfWidth:m.calfRadius*p.calf}]});
  return {study:s,...k};
 }
 const relate=k=>L.relate(k,chain);
 // 3. Visibility, for the leg's overlap orders at the knee.
 const select=(r,order)=>L.select(r,order,overlapOrders);
 // Both legs are drawn together, so the two most recent constructions are kept.
 const cached=ResolutionCache.cache(2);
 function resolve(l,m,opts={}){const o={study:{...studyDefaults,...opts.study}},key=JSON.stringify([l.hip,l.knee,l.ankle,m.detailScale,m.kneeRadius,m.ankleRadius,m.thighRadius,m.calfRadius,m.p.thigh,m.p.calf,o]);return cached(key,()=>{const construction=construct(l,m,o);return {construction,relations:relate(construction)};});}
 function derive(l,m,opts={}){const r=resolve(l,m,opts);return {...r,selection:r.relations.problems.length?null:select(r.relations,opts.overlap||'neutral')};}
 return {overlapOrders,studyDefaults,chain,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=LegConstruction;
