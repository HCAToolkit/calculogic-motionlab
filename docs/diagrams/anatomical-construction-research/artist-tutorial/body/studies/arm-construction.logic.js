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
 * The arm lesson profile forms are geometry inputs to the same belt, never an independently drawn curve. */
const ArmConstruction=(()=>{
 const L=LimbConstruction,S=ShoulderConstruction,{P,dot,sub,mul,norm,unit}=PlanarVector;
 const inputKeys=['arm','forearm','shoulderCurve','jointSoftness','upperFullness','upperContour','upperTaper','foreFullness','foreContour','foreTaper'];
 const overlapOrders=['upper','forearm','neutral'];
 // Research inputs for the study only (arm-study.knowledge.js); they are not character parameters and are not saved.
 const C=StudyParameterContract,studyDefaults=C.defaults(ArmStudyParameters);
 // The arm's parts, as the shared construction names them.
 const chain={joints:['shoulder','elbow','wrist'],regions:[{name:'upper',massId:'shoulder mass',title:'upper-arm'},{name:'forearm',massId:'forearm mass',title:'forearm'}]};

 // The arm consumes only these character parameters; omitted values follow the single body default definition.
 const inputs=p=>Object.fromEntries(inputKeys.map(key=>[key,p?.[key]??BodyGeometry.defaults[key]]));
 const options=opts=>({detailScale:opts.detailScale??1,scaleUnit:opts.scaleUnit??1,detailUnit:opts.detailUnit??opts.scaleUnit??1,study:C.resolve(ArmStudyParameters,opts.study)});
 // 1. Construction: the arm's dimensions.
 const construct=(l,p,opts={})=>build(l,inputs(p),options(opts));
 function build(l,p,{scaleUnit,detailUnit,study:s}){
  // The shoulder joint and mass are the shared shoulder definition (shoulder-construction.logic.js), applied to this pose.
  const shoulder=S.joint(l,{detailUnit,shoulderJoint:s.shoulderJoint}),r={elbow:.20*detailUnit*s.elbowJoint,wrist:.11*detailUnit};
  // The forearm's default length reaches the distal end of the original oval (.55 of the segment from the elbow centre).
  const k=L.construct({segments:[l.upper,l.fore],joints:[shoulder,{id:'elbow',c:l.elbow,r:r.elbow},{id:'wrist',c:l.wrist,r:r.wrist}],
   regions:[S.region(l,p,shoulder,{scaleUnit,upperLength:s.upperLength}),{name:'forearm',massId:'forearm mass',length:(.55*l.fore.length+r.elbow)*s.foreLength,halfWidth:.32*p.forearm*scaleUnit}]});
  // Fullness and taper are supporting forms in the same hull as the anchored mass, in the segment frame.
  const profiles=Object.fromEntries([['upper',l.upper,'upper'],['forearm',l.fore,'fore']].map(([name,seg,key])=>{
   // The anchored mass supplies one reference width; fullness and taper have independent width factors.
   const width=k.masses[name].b,taper=ArmProfileGeometry.taper[name];
   return [name,[['fullness',p[key+'Fullness'],ArmProfileGeometry.fullnessSemiAxis,width*p[key+'Contour']],['taper',taper.station,taper.semiAxis,width*p[key+'Taper']]].map(([role,t,a,b])=>({
    id:name+' '+role,role,shape:{c:seg.at(t),u:seg.u,n:seg.n,a:a*seg.length,b}
   }))];
  }));
  // Rounding changes a contour relationship, never the joint/mass or their seating. The elbow support is shared by
  // identity by the two hulls so the common outer arc is one boundary, not a second joint or an overlap.
  const d=ArmProfileGeometry,shoulderCap={id:'shoulder cap',role:'cap',shape:{c:k.joints.shoulder.c,u:l.upper.u,n:l.upper.n,a:shoulder.r*(1+d.shoulderCapExtent*p.shoulderCurve),b:shoulder.r*d.shoulderCapWidth}};
  const bend=sub(l.fore.u,l.upper.u),u=norm(bend)>1e-12?unit(bend):l.fore.u;
  const elbowTransition={id:'elbow transition',role:'transition',shape:{c:sub(k.joints.elbow.c,mul(u,r.elbow*d.elbowTransitionExtent*p.jointSoftness)),u,n:P(u.y,-u.x),a:r.elbow*d.elbowTransitionWidth,b:r.elbow*d.elbowTransitionWidth}};
  return {study:s,...k,profiles,transitions:{upper:[shoulderCap,elbowTransition],forearm:[elbowTransition]}};
 }
 // The markers are transverse intersections on the traced exterior, not independent contour handles.
 function relate(k){
  const r=L.relate(k,chain);
  if(r.problems.length)return r;
  const stations=[];
  for(const [region,forms] of Object.entries(k.profiles))for(const f of forms){
   const {c,u,n}=f.shape,points=[];
   for(const q of r.exterior.filter(q=>q.hull===region)){
    const at=t=>ConstructionPath.pieceAt(q,t),value=t=>dot(sub(at(t),c),u);
    for(let i=0;i<32;i++){
     let lo=i/32,hi=(i+1)/32,v=value(lo),w=value(hi);
     if(Math.abs(v)<1e-10)points.push(at(lo));
     if(v*w<0){for(let j=0;j<45;j++){const mid=(lo+hi)/2;if(v*value(mid)>0)lo=mid;else hi=mid;}points.push(at((lo+hi)/2));}
    }
    if(Math.abs(value(1))<1e-10)points.push(at(1));
   }
   for(const side of [-1,1]){
    const onSide=points.filter(pt=>side*dot(sub(pt,c),n)>0).sort((a,b)=>side*dot(sub(b,a),n));
    if(onSide.length)stations.push({id:f.id+' '+side,at:onSide[0]});
   }
  }
  return {...r,stations};
 }
 // 3. Visibility, for the arm's overlap orders.
 const select=(r,order)=>L.select(r,order,overlapOrders);
 // The last resolved construction is kept, so a visibility change (overlap order, layers) reuses it instead of rebuilding.
 const cached=ResolutionCache.cache(1);
 function resolve(l,p,opts={}){const x=inputs(p),o=options(opts),key=JSON.stringify([l.shoulder,l.elbow,l.wrist,x,o]);return cached(key,()=>{const construction=build(l,x,o);return {construction,relations:relate(construction)};});}
 function derive(l,p,opts={}){const r=resolve(l,p,opts);return {...r,selection:r.relations.problems.length?null:select(r.relations,opts.overlap||'neutral')};}
 return {overlapOrders,studyDefaults,chain,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=ArmConstruction;
