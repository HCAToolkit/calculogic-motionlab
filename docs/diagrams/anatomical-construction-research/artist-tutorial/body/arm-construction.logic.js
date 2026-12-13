/* Construction-derived arm contour, an experiment for #35. Planar, in the coordinates of BodyGeometry.armStudy.
 * Construction principle: a mass built over a joint is anchored by its proximal tip to the joint's proximal boundary,
 * on the segment axis, and extends distally along that axis. Width and length never move the tip. Containment of the
 * joint is reported, not enforced: the mass contains the joint, their boundaries intersect, or (when the mass is shorter and
 * narrower than the joint) the mass lies within the joint, touching it only at the tip.
 * Three stages, kept apart so that changing visibility never rebuilds the construction:
 *   1. construct – joints and anchored masses;
 *   2. relate    – the belt outline of each region (common tangents and retained boundary arcs), where the two regions
 *                  cross, contacts, intersections, corners, and the candidate contour segments;
 *   3. select    – which candidates are drawn, for a manually chosen planar overlap order at the elbow.
 * No artistic adjustment is applied. This is specific to the arm study, not a general contour engine. */
const ArmConstruction=(()=>{
 const P=(x,y)=>({x,y}),sub=(p,q)=>P(p.x-q.x,p.y-q.y),add=(p,q)=>P(p.x+q.x,p.y+q.y),mul=(p,s)=>P(p.x*s,p.y*s),dot=(p,q)=>p.x*q.x+p.y*q.y,cross=(p,q)=>p.x*q.y-p.y*q.x,norm=p=>Math.hypot(p.x,p.y),unit=p=>mul(p,1/norm(p));
 const TAU=2*Math.PI,wrap=t=>((t%TAU)+TAU)%TAU,dir=phi=>P(Math.cos(phi),Math.sin(phi));
 const overlapOrders=['upper','forearm','neutral'];
 // Research inputs for the study only; they are not character parameters and are not saved.
 const studyDefaults={shoulderJoint:1,elbowJoint:1,upperLength:1,foreLength:1};

 // A shape has semi-axis a along unit axis u and b along unit normal n: point(t) = c + u·a·cos t + n·b·sin t.
 // A joint circle is the same shape with a = b = r.
 const point=(e,t)=>add(e.c,add(mul(e.u,e.a*Math.cos(t)),mul(e.n,e.b*Math.sin(t))));
 const velocity=(e,t)=>add(mul(e.u,-e.a*Math.sin(t)),mul(e.n,e.b*Math.cos(t)));
 const param=(e,p)=>{const d=sub(p,e.c);return wrap(Math.atan2(dot(d,e.n)/e.b,dot(d,e.u)/e.a));};
 const level=(e,p)=>{const d=sub(p,e.c),x=dot(d,e.u)/e.a,y=dot(d,e.n)/e.b;return x*x+y*y;}; // <1 inside, 1 on the boundary
 const support=(e,m)=>{const mu=dot(m,e.u),mn=dot(m,e.n),k=Math.hypot(e.a*mu,e.b*mn);return {h:dot(e.c,m)+k,at:add(e.c,add(mul(e.u,e.a*e.a*mu/k),mul(e.n,e.b*e.b*mn/k)))};};
 const contains=(outer,inner,tol=1e-9)=>Array.from({length:180},(_,i)=>point(inner,i/180*TAU)).every(p=>level(outer,p)<=1+tol);
 // Points where a circle's boundary crosses an ellipse's boundary.
 function boundaryCrossings(circle,e){const out=[],N=720,f=t=>level(e,point(circle,t))-1;for(let i=0;i<N;i++){let lo=i/N*TAU,hi=(i+1)/N*TAU,flo=f(lo);if(!(flo*f(hi)<0))continue;for(let k=0;k<60;k++){const mid=(lo+hi)/2,fm=f(mid);if(flo*fm<=0)hi=mid;else{lo=mid;flo=fm;}}const at=point(circle,(lo+hi)/2);if(!out.some(q=>norm(sub(q,at))<1e-7))out.push(at);}return out;}

 // 1. Construction.
 function anchored(seg,joint,length,b){const tip=sub(joint.c,mul(seg.u,joint.r)),a=length/2;return {c:add(tip,mul(seg.u,a)),u:seg.u,n:seg.n,a,b,tip,length};}
 // Smallest half-width at which an anchored mass contains its joint. With the tip shared, the joint fits exactly when
 // a ≥ r and b² ≥ a·r (the mass's tip is at least as round as the joint); null when no width can, because the mass is too short.
 const containmentHalfWidth=(mass,joint)=>mass.a>=joint.r?Math.sqrt(mass.a*joint.r):null;
 function construct(l,p,{detailScale=1,scaleUnit=1,study={}}={}){
  const s={...studyDefaults,...study};
  for(const [k,v] of Object.entries(s))if(!(Number.isFinite(v)&&v>0))throw Error(`Study input ${k} must be a positive number.`);
  const circle=(c,r,seg)=>({c,u:seg.u,n:seg.n,a:r,b:r,r});
  const joints={shoulder:circle(l.shoulder,.32*detailScale*s.shoulderJoint,l.upper),elbow:circle(l.elbow,.20*detailScale*s.elbowJoint,l.fore),wrist:circle(l.wrist,.11*detailScale,l.fore)};
  // Default lengths reach the distal ends of the original ovals (.38 and .55 of each segment from its joint centre).
  const masses={upper:anchored(l.upper,joints.shoulder,(.38*l.upper.length+joints.shoulder.r)*s.upperLength,.42*p.arm*scaleUnit),forearm:anchored(l.fore,joints.elbow,(.55*l.fore.length+joints.elbow.r)*s.foreLength,.32*p.forearm*scaleUnit)};
  const seating=[['upper','shoulder'],['forearm','elbow']].map(([mass,joint])=>{const m=masses[mass],j=joints[joint],min=containmentHalfWidth(m,j);const contained=min!==null&&m.b>=min,within=!contained&&contains(j,m);return {mass,joint,halfWidth:m.b,containmentHalfWidth:min,contains:contained,relationship:contained?'mass contains joint':within?'mass within joint':'boundaries intersect',crossings:boundaryCrossings(j,m).filter(at=>norm(sub(at,m.tip))>1e-6)};});
  // The inner side of the bend is the rotational side the forearm turns toward; `inner` is that side as a unit normal per segment.
  const turn=Math.sign(cross(l.upper.u,l.fore.u))||1,toward=u=>mul(P(-u.y,u.x),turn);
  return {study:s,joints,masses,seating,inner:{upper:toward(l.upper.u),forearm:toward(l.fore.u)}};
 }

 // Pieces are lines or arcs on a shape (t0 and signed sweep). Each can be evaluated, split and reversed.
 const pieceAt=(q,s)=>q.kind==='line'?add(q.from,mul(sub(q.to,q.from),s)):point(q.shape,q.t0+s*q.sweep);
 const pieceDir=(q,s)=>q.kind==='line'?unit(sub(q.to,q.from)):unit(mul(velocity(q.shape,q.t0+s*q.sweep),Math.sign(q.sweep)));
 const subPiece=(q,s0,s1)=>q.kind==='line'?{...q,from:pieceAt(q,s0),to:pieceAt(q,s1)}:{...q,t0:q.t0+s0*q.sweep,sweep:(s1-s0)*q.sweep,from:pieceAt(q,s0),to:pieceAt(q,s1)};
 const reversed=q=>q.kind==='line'?{...q,from:q.to,to:q.from}:{...q,t0:q.t0+q.sweep,sweep:-q.sweep,from:q.to,to:q.from};
 const arcBetween=(shape,from,to)=>{const t0=param(shape,from),t1=param(shape,to),ccw=cross(shape.u,shape.n)>0;let d=ccw?wrap(t1-t0):-wrap(t0-t1);if(Math.abs(d)>TAU-1e-9)d=0;return {t0,sweep:d};};

 // The belt outline of a region: the boundary of the convex hull of its shapes, as retained boundary arcs joined by
 // common tangents ("a belt around pulleys"), traversed counter-clockwise in the plane's own orientation.
 function beltHull(name,shapes){
  const hs=phi=>shapes.map(s=>support(s.shape,dir(phi)).h),active=phi=>{const h=hs(phi);return h.indexOf(Math.max(...h));};
  const N=1440,act=Array.from({length:N},(_,k)=>active(k/N*TAU)),switches=[];
  for(let k=0;k<N;k++){const i=act[k],j=act[(k+1)%N];if(i===j)continue;let lo=k/N*TAU,hi=(k+1)/N*TAU;const g=phi=>{const m=dir(phi);return support(shapes[i].shape,m).h-support(shapes[j].shape,m).h;};for(let it=0;it<60;it++){const mid=(lo+hi)/2;if(g(mid)>=0)lo=mid;else hi=mid;}switches.push({phi:(lo+hi)/2,from:i,to:j});}
  if(switches.length<2)return {name,pieces:[],problem:`The ${name} region outline has no common tangents: one form contains the others.`};
  const pieces=[],count={};
  switches.forEach((w,k)=>{const m=dir(w.phi),a=shapes[w.from],b=shapes[w.to],next=switches[(k+1)%switches.length];
   pieces.push({kind:'line',id:`${name}:${a.id}→${b.id}`,from:support(a.shape,m).at,to:support(b.shape,m).at,normal:m,phi:w.phi,between:[a.id,b.id],relationship:'common tangent'});
   const from=support(b.shape,m).at,to=support(b.shape,dir(next.phi)).at,{t0,sweep}=arcBetween(b.shape,from,to),key=`${name}:${b.id}`;count[key]=(count[key]||0)+1;
   if(Math.abs(sweep)>1e-12)pieces.push({kind:'arc',id:count[key]>1?`${key}#${count[key]}`:key,on:b.id,shape:b.shape,from,to,t0,sweep,phi:w.phi,span:wrap(next.phi-w.phi),relationship:b.joint?'joint boundary arc':'mass boundary arc'});});
  return {name,shapes,pieces};
 }
 const hullSupport=(H,m)=>Math.max(...H.shapes.map(s=>support(s.shape,m).h));
 // Signed distance from a point to a belt hull: positive outside, negative inside (exact for convex sets, up to the angular search).
 function signedDistance(H,p){const f=phi=>{const m=dir(phi);return dot(p,m)-hullSupport(H,m);};let best=0,bv=-Infinity;const N=72;for(let k=0;k<N;k++){const v=f(k/N*TAU);if(v>bv){bv=v;best=k/N*TAU;}}let lo=best-TAU/N,hi=best+TAU/N;for(let it=0;it<40;it++){const m1=lo+(hi-lo)/3,m2=hi-(hi-lo)/3;if(f(m1)<f(m2))lo=m1;else hi=m2;}return Math.max(bv,f((lo+hi)/2));}
 // Arcs on the same shape that both outlines retain over a common range of normal directions are one shared boundary.
 // Split both outlines there, so a shared arc is a whole piece in each and is never mistaken for a crossing.
 function splitShared(A,B){
  const splitAt=(q,cuts)=>{const bounds=[0,...cuts.sort((x,y)=>x-y),1];return bounds.slice(1).map((e,k)=>({...subPiece(q,bounds[k],e),phi:q.phi+bounds[k]*q.span,span:(e-bounds[k])*q.span}));};
  for(const [H,O] of [[A,B],[B,A]])H.pieces=H.pieces.flatMap(q=>{if(q.kind!=='arc')return [q];const cuts=O.pieces.filter(r=>r.kind==='arc'&&r.shape===q.shape).flatMap(r=>[r.phi,r.phi+r.span]).map(f=>wrap(f-q.phi)/q.span).filter(t=>t>1e-9&&t<1-1e-9);return splitAt(q,[...new Set(cuts)]);});
  for(const [H,O] of [[A,B],[B,A]])for(const q of H.pieces)if(q.kind==='arc'){const mid=q.phi+q.span/2;q.shared=O.pieces.some(r=>r.kind==='arc'&&r.shape===q.shape&&wrap(mid-r.phi)<r.span);}
 }
 // Trace the outline of the union of two belt hulls, counter-clockwise, starting outside B on A. Along a piece the trace
 // switches outline where it crosses into the other region; at the end of a shared arc it continues on whichever outline
 // stays outside. Returns the exterior pieces and each switch.
 function traceUnion(A,B,tol=1e-7){
  const other=H=>H===A?B:A,sd=(H,q,s)=>signedDistance(other(H),pieceAt(q,s)),out=[],switches=[];
  const startIndex=A.pieces.map((q,i)=>[i,q.shared?-1:sd(A,q,0)]).sort((x,y)=>y[1]-x[1])[0][0];
  let H=A,i=startIndex,s0=0;
  for(let step=0;step<64;step++){
   const q=H.pieces[i],O=other(H);
   if(q.shared){out.push({...subPiece(q,s0,1),hull:H.name});
    const j=O.pieces.findIndex(r=>r.shared&&norm(sub(r.to,q.to))<1e-7),nextH=H.pieces[(i+1)%H.pieces.length];
    if(j>=0&&!(sd(H,nextH,.5)>tol)){switches.push({at:q.to,from:H.name,to:O.name,kind:'shared boundary'});H=O;i=(j+1)%O.pieces.length;}else i=(i+1)%H.pieces.length;s0=0;}
   else{const S=16;let found=null,prev=sd(H,q,s0);for(let k=1;k<=S&&!found;k++){const s=s0+(1-s0)*k/S,cur=sd(H,q,s);if(prev>tol&&cur<-tol){let lo=s0+(1-s0)*(k-1)/S,hi=s;for(let it=0;it<50;it++){const mid=(lo+hi)/2;if(sd(H,q,mid)>0)lo=mid;else hi=mid;}found=(lo+hi)/2;}prev=cur;}
    if(found===null){if(1-s0>1e-12)out.push({...subPiece(q,s0,1),hull:H.name});i=(i+1)%H.pieces.length;s0=0;}
    else{const at=pieceAt(q,found);out.push({...subPiece(q,s0,found),hull:H.name});
     // Locate the crossing on the other outline.
     let best=null;O.pieces.forEach((r,j)=>{if(r.shared)return;let lo=0,hi=1;for(let it=0;it<60;it++){const m1=lo+(hi-lo)/3,m2=hi-(hi-lo)/3;if(norm(sub(pieceAt(r,m1),at))<norm(sub(pieceAt(r,m2),at)))hi=m2;else lo=m1;}const sj=(lo+hi)/2,d=norm(sub(pieceAt(r,sj),at));if(!best||d<best.d)best={j,s:sj,d};});
     switches.push({at,from:H.name,to:O.name,kind:'crossing',fromPiece:{hull:H,index:i,s:found},toPiece:{hull:O,index:best.j,s:best.s}});H=O;i=best.j;s0=best.s;}}
   if(H===A&&i===startIndex&&s0===0)return {exterior:out,switches};
  }
  return {exterior:out,switches,problem:'The outline trace did not close.'};
 }

 // 2. Relationships and candidate segments, derived only from the construction.
 function relate(k){
  const {joints,masses,inner}=k,problems=[];
  const upperHull=beltHull('upper',[{id:'shoulder joint',shape:joints.shoulder,joint:true},{id:'shoulder mass',shape:masses.upper},{id:'elbow joint',shape:joints.elbow,joint:true}]);
  const foreHull=beltHull('forearm',[{id:'elbow joint',shape:joints.elbow,joint:true},{id:'forearm mass',shape:masses.forearm},{id:'wrist joint',shape:joints.wrist,joint:true}]);
  for(const H of [upperHull,foreHull])if(H.problem)problems.push(H.problem);
  const intersections=k.seating.flatMap(s=>s.crossings.map((at,i)=>({id:`${s.joint}-joint×${s.mass==='upper'?'shoulder':'forearm'}-mass-${i+1}`,at,of:[`${s.joint} joint`,`${s.mass==='upper'?'shoulder':'forearm'} mass`]})));
  const contacts=[{id:'shoulder-tip',at:masses.upper.tip,of:['shoulder mass','shoulder joint']},{id:'elbow-tip',at:masses.forearm.tip,of:['forearm mass','elbow joint']}];
  const base={hulls:{upper:upperHull,forearm:foreHull},contacts,intersections,exterior:[],segments:[],corners:[],problems};
  if(problems.length)return base;
  for(const H of [upperHull,foreHull])for(const q of H.pieces)if(q.kind==='line')contacts.push({id:`${q.id} (from)`,at:q.from,of:[q.id,q.between[0]]},{id:`${q.id} (to)`,at:q.to,of:[q.id,q.between[1]]});
  splitShared(upperHull,foreHull);
  const trace=traceUnion(upperHull,foreHull);
  if(trace.problem){problems.push(trace.problem);return base;}
  const crossings=trace.switches.filter(w=>w.kind==='crossing');
  if(!crossings.length){problems.push('The upper-arm and forearm outlines do not cross, so there is no crease to derive.');return base;}
  // The inner crossing is the crease at the inside of the bend.
  const bend=add(inner.upper,inner.forearm),X=crossings.slice().sort((p,q)=>dot(sub(q.at,joints.elbow.c),bend)-dot(sub(p.at,joints.elbow.c),bend))[0];
  for(const w of trace.switches)intersections.push({id:w===X?'inner-crease':w.kind==='crossing'?'outer-elbow':`shared-${w.from}-${w.to}`,at:w.at,of:['upper-arm outline','forearm outline'],kind:w.kind});
  const ids={},exterior=trace.exterior.map(q=>{ids[q.id]=(ids[q.id]||0)+1;return {...q,id:ids[q.id]>1?`${q.id}#${ids[q.id]}`:q.id,source:q.id,role:'exterior',shared:!!q.shared};});
  // Crease candidates continue each outline past the inner crossing, inside the other region, to the end of the piece it was on.
  // The trace arrives on one outline and leaves on the other: the arriving outline continues forward, the leaving one backward.
  // A candidate stops where it leaves the other region again, if that happens before its piece ends.
  const inside=(q,O)=>{const g=s=>signedDistance(O,pieceAt(q,s)),S=16;for(let k=1;k<=S;k++)if(g(k/S)>1e-7){let lo=(k-1)/S,hi=k/S;for(let it=0;it<50;it++){const mid=(lo+hi)/2;if(g(mid)>0)hi=mid;else lo=mid;}return subPiece(q,0,lo);}return q;};
  const arriving=X.fromPiece,leaving=X.toPiece,ahead=inside(subPiece(arriving.hull.pieces[arriving.index],arriving.s,1),leaving.hull),behind=inside(reversed(subPiece(leaving.hull.pieces[leaving.index],0,leaving.s)),arriving.hull);
  const continuation={[arriving.hull.name]:ahead,[leaving.hull.name]:behind};
  const creases=[{...continuation.upper,source:continuation.upper.id,id:'crease-upper',role:'upper',relationship:'crease'},{...continuation.forearm,source:continuation.forearm.id,id:'crease-forearm',role:'forearm',relationship:'crease'}];
  // Corners: the turn between consecutive exterior pieces. Belt joins and shared arcs are smooth; a crossing turns sharply.
  const corners=exterior.map((q,i)=>{const next=exterior[(i+1)%exterior.length],a=pieceDir(q,1),b=pieceDir(next,0);return {at:q.to,between:[q.id,next.id],turn:Math.atan2(cross(a,b),dot(a,b))*180/Math.PI};});
  return {...base,innerCrease:X.at,exterior,segments:[...exterior,...creases],corners};
 }

 // 3. Visibility. The form nearer the viewer keeps its boundary through the crease; the farther form's line stops at it.
 // 'neutral' is an unresolved study: both crease candidates are returned as unresolved, not as a contour.
 function select(r,order){
  if(!overlapOrders.includes(order))throw Error(`Overlap order must be one of: ${overlapOrders.join(', ')}.`);
  const exterior=r.segments.filter(s=>s.role==='exterior'),crease=r.segments.filter(s=>s.role!=='exterior');
  return order==='neutral'?{order,exterior,interior:[],unresolved:crease}:{order,exterior,interior:crease.filter(s=>s.role===order),unresolved:[]};
 }
 // The last resolved construction is kept, so a visibility change (overlap order, layers) reuses it instead of rebuilding.
 let last={key:null,value:null};
 function resolve(l,p,opts={}){const o={detailScale:opts.detailScale??1,scaleUnit:opts.scaleUnit??1,study:{...studyDefaults,...opts.study}},key=JSON.stringify([l.shoulder,l.elbow,l.wrist,p.arm,p.forearm,o]);if(last.key!==key){const construction=construct(l,p,o);last={key,value:{construction,relations:relate(construction)}};}return last.value;}
 function derive(l,p,opts={}){const r=resolve(l,p,opts);return {...r,selection:r.relations.problems.length?null:select(r.relations,opts.overlap||'neutral')};}
 return {overlapOrders,studyDefaults,point,param,level,support,contains,containmentHalfWidth,beltHull,signedDistance,pieceAt,pieceDir,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=ArmConstruction;
