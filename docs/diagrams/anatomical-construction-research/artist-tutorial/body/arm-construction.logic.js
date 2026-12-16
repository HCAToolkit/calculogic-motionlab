/* Construction-derived arm contour, an experiment for #35. Planar, in the coordinates of BodyGeometry.armStudy.
 * The arm owns its meaning: the shoulder, elbow and wrist joints, the shoulder and forearm masses, their dimensions and
 * the study's research inputs. The shoulder joint and mass are the shared definition in shoulder-construction.logic.js.
 * The geometry (anchoring, containment, tangents, intersections, the exterior and the
 * crease candidates) is the shared two-segment limb construction in limb-construction.logic.js.
 * Construction principle: a mass built over a joint is anchored by its proximal tip to the joint's proximal boundary,
 * on the segment axis, and extends distally along that axis. Width and length never move the tip. Containment of the
 * joint is reported, not enforced: the mass contains the joint, their boundaries intersect, or (when the mass is shorter and
 * narrower than the joint) the mass lies within the joint, touching it only at the tip.
 * Three stages, kept apart so that changing visibility never rebuilds the construction:
 *   1. construct – joints and anchored masses;
 *   2. relate    – the belt outline of each region (common tangents and retained boundary arcs), where the two regions
 *                  cross, contacts, intersections, corners, and the candidate contour segments;
 *   3. select    – which candidates are drawn, for a manually chosen planar overlap order at the elbow.
 * No artistic adjustment is applied. */
const ArmConstruction=(()=>{
 const L=LimbConstruction,S=ShoulderConstruction;
 const overlapOrders=['upper','forearm','neutral'];
 // Research inputs for the study only; they are not character parameters and are not saved.
 const studyDefaults={shoulderJoint:1,elbowJoint:1,upperLength:1,foreLength:1};
 // The arm's parts, as the shared construction names them.
 const chain={joints:['shoulder','elbow','wrist'],regions:[{name:'upper',massId:'shoulder mass',title:'upper-arm'},{name:'forearm',massId:'forearm mass',title:'forearm'}]};

 // 1. Construction: the arm's dimensions.
 function construct(l,p,{detailScale=1,scaleUnit=1,detailUnit=scaleUnit,study={}}={}){
  const s={...studyDefaults,...study};
  for(const [k,v] of Object.entries(s))if(!(Number.isFinite(v)&&v>0))throw Error(`Study input ${k} must be a positive number.`);
  // The shoulder joint and mass are the shared shoulder definition (shoulder-construction.logic.js), applied to this pose.
  const shoulder=S.joint(l,{detailUnit,shoulderJoint:s.shoulderJoint}),r={elbow:.20*detailUnit*s.elbowJoint,wrist:.11*detailUnit};
  // The forearm's default length reaches the distal end of the original oval (.55 of the segment from the elbow centre).
  const k=L.construct({segments:[l.upper,l.fore],joints:[shoulder,{id:'elbow',c:l.elbow,r:r.elbow},{id:'wrist',c:l.wrist,r:r.wrist}],
   regions:[S.region(l,p,shoulder,{scaleUnit,upperLength:s.upperLength}),{name:'forearm',massId:'forearm mass',length:(.55*l.fore.length+r.elbow)*s.foreLength,halfWidth:.32*p.forearm*scaleUnit}]});
  return {study:s,...k};
 }
 const relate=k=>L.relate(k,chain);
 // 3. Visibility, for the arm's overlap orders.
 const select=(r,order)=>L.select(r,order,overlapOrders);
 // The last resolved construction is kept, so a visibility change (overlap order, layers) reuses it instead of rebuilding.
 const cached=L.cache(1);
 function resolve(l,p,opts={}){const o={detailScale:opts.detailScale??1,scaleUnit:opts.scaleUnit??1,detailUnit:opts.detailUnit??opts.scaleUnit??1,study:{...studyDefaults,...opts.study}},key=JSON.stringify([l.shoulder,l.elbow,l.wrist,p.arm,p.forearm,o]);return cached(key,()=>{const construction=construct(l,p,o);return {construction,relations:relate(construction)};});}
 function derive(l,p,opts={}){const r=resolve(l,p,opts);return {...r,selection:r.relations.problems.length?null:select(r.relations,opts.overlap||'neutral')};}
 const {point,param,level,support,contains,containmentHalfWidth,beltHull,signedDistance,pieceAt,pieceDir}=L;
 return {overlapOrders,studyDefaults,chain,point,param,level,support,contains,containmentHalfWidth,beltHull,signedDistance,pieceAt,pieceDir,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=ArmConstruction;
