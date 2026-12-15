/* Two-segment limb construction: the geometry shared by the arm and leg studies (#35). Planar.
 * A chain is three joints on two segments, with one mass anchored on each of the first two joints. The regional modules
 * (arm-construction.logic.js, leg-construction.logic.js) own what the chain means: joint and mass identities, dimensions,
 * study inputs and labels. This module knows none of them and holds no anatomical assumption.
 * Construction principle: a mass built over a joint is anchored by its proximal tip to the joint's proximal boundary,
 * on the segment axis, and extends distally along that axis. Width and length never move the tip. Containment of the
 * joint is reported, not enforced.
 * Stages: construct (joints and anchored masses), relate (belt outlines, crossings, contacts, intersections, corners and
 * candidate segments) and select (which candidates are drawn for an explicit planar overlap order at the middle joint).
 * A resolved exterior with no crease (outlines that do not cross, or a straight chain) is a valid result; `problems` holds
 * only genuine failures, such as an exterior trace that does not close. A region whose one form contains the others has
 * that form's whole boundary as its outline. */
const LimbConstruction=(()=>{
 const P=(x,y)=>({x,y}),sub=(p,q)=>P(p.x-q.x,p.y-q.y),add=(p,q)=>P(p.x+q.x,p.y+q.y),mul=(p,s)=>P(p.x*s,p.y*s),dot=(p,q)=>p.x*q.x+p.y*q.y,cross=(p,q)=>p.x*q.y-p.y*q.x,norm=p=>Math.hypot(p.x,p.y),unit=p=>mul(p,1/norm(p));
 const TAU=2*Math.PI,wrap=t=>((t%TAU)+TAU)%TAU,dir=phi=>P(Math.cos(phi),Math.sin(phi));

 // A shape has semi-axis a along unit axis u and b along unit normal n: point(t) = c + u·a·cos t + n·b·sin t.
 // A joint circle is the same shape with a = b = r.
 const point=(e,t)=>add(e.c,add(mul(e.u,e.a*Math.cos(t)),mul(e.n,e.b*Math.sin(t))));
 const velocity=(e,t)=>add(mul(e.u,-e.a*Math.sin(t)),mul(e.n,e.b*Math.cos(t)));
 const param=(e,p)=>{const d=sub(p,e.c);return wrap(Math.atan2(dot(d,e.n)/e.b,dot(d,e.u)/e.a));};
 const level=(e,p)=>{const d=sub(p,e.c),x=dot(d,e.u)/e.a,y=dot(d,e.n)/e.b;return x*x+y*y;}; // <1 inside, 1 on the boundary
 const support=(e,m)=>{const mu=dot(m,e.u),mn=dot(m,e.n),k=Math.hypot(e.a*mu,e.b*mn);return {h:dot(e.c,m)+k,at:add(e.c,add(mul(e.u,e.a*e.a*mu/k),mul(e.n,e.b*e.b*mn/k)))};};
 const contains=(outer,inner,tol=1e-9)=>Array.from({length:180},(_,i)=>point(inner,i/180*TAU)).every(p=>level(outer,p)<=1+tol);
 // Points where the boundary of the first shape (a joint circle or any other shape) crosses the second shape's boundary.
 function boundaryCrossings(circle,e){const out=[],N=720,f=t=>level(e,point(circle,t))-1;for(let i=0;i<N;i++){let lo=i/N*TAU,hi=(i+1)/N*TAU,flo=f(lo);if(!(flo*f(hi)<0))continue;for(let k=0;k<60;k++){const mid=(lo+hi)/2,fm=f(mid);if(flo*fm<=0)hi=mid;else{lo=mid;flo=fm;}}const at=point(circle,(lo+hi)/2);if(!out.some(q=>norm(sub(q,at))<1e-7))out.push(at);}return out;}

 // 1. Construction.
 // A joint is a circle of radius r at c, given the segment's frame so its parameters run like the masses'.
 const jointShape=(c,r,seg)=>({c,u:seg.u,n:seg.n,a:r,b:r,r});
 function anchored(seg,joint,length,b){const tip=sub(joint.c,mul(seg.u,joint.r)),a=length/2;return {c:add(tip,mul(seg.u,a)),u:seg.u,n:seg.n,a,b,tip,length};}
 // Smallest half-width at which an anchored mass contains its joint. With the tip shared, the joint fits exactly when
 // a ≥ r and b² ≥ a·r (the mass's tip is at least as round as the joint); null when no width can, because the mass is too short.
 const containmentHalfWidth=(mass,joint)=>mass.a>=joint.r?Math.sqrt(mass.a*joint.r):null;
 // How an anchored mass sits on its joint: its half-width against the minimum containing one, which of the three relationships holds,
 // and where the boundaries cross away from the shared tip.
 function seat(m,j){const min=containmentHalfWidth(m,j),contained=min!==null&&m.b>=min,within=!contained&&contains(j,m);return {halfWidth:m.b,containmentHalfWidth:min,contains:contained,relationship:contained?'mass contains joint':within?'mass within joint':'boundaries intersect',crossings:boundaryCrossings(j,m).filter(at=>norm(sub(at,m.tip))>1e-6)};}
 // spec: {segments:[proximal, distal], joints:[{id,c,r}×3], regions:[{name,massId,length,halfWidth}×2]}. Joint 0 lies on the
 // proximal segment, joints 1 and 2 on the distal one; region i's mass is anchored on joint i along segment i.
 function construct(spec){
  const [s0,s1]=spec.segments;
  const joints=Object.fromEntries(spec.joints.map((j,i)=>[j.id,jointShape(j.c,j.r,i===0?s0:s1)]));
  const masses=Object.fromEntries(spec.regions.map((g,i)=>[g.name,anchored(i===0?s0:s1,joints[spec.joints[i].id],g.length,g.halfWidth)]));
  const seating=spec.regions.map((g,i)=>[g.name,spec.joints[i].id]).map(([mass,joint])=>({mass,joint,...seat(masses[mass],joints[joint])}));
  // The inner side of the bend is the rotational side the distal segment turns toward; `inner` is that side as a unit normal per segment.
  // A straight chain (the segments collinear, up to floating-point rounding of computed joint positions) has no inner
  // side: `inner` is null and no crease is derived. The tolerance is numerical only; it is not a judgement of how straight
  // a limb looks.
  const c=cross(s0.u,s1.u),turn=Math.abs(c)<1e-12?0:Math.sign(c),bend=turn?Math.atan2(c,dot(s0.u,s1.u))*180/Math.PI:dot(s0.u,s1.u)<0?180:0,toward=u=>mul(P(-u.y,u.x),turn);
  return {joints,masses,seating,bend,inner:turn?{[spec.regions[0].name]:toward(s0.u),[spec.regions[1].name]:toward(s1.u)}:null};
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
  // Where the active form changes from i to j within a grid step, the common tangent is where their supports tie. A form
  // active for less than one grid step (a short retained arc) is found by checking the tie: if a third form k reaches
  // further there, the step holds two switches, i to k and k to j.
  const tie=(i,j,lo,hi)=>{const g=phi=>{const m=dir(phi);return support(shapes[i].shape,m).h-support(shapes[j].shape,m).h;};for(let it=0;it<60;it++){const mid=(lo+hi)/2;if(g(mid)>=0)lo=mid;else hi=mid;}return (lo+hi)/2;};
  const resolve=(i,j,lo,hi,depth)=>{const phi=tie(i,j,lo,hi),h=hs(phi),k=h.indexOf(Math.max(...h));if(depth<shapes.length&&k!==i&&k!==j&&h[k]-Math.max(h[i],h[j])>1e-12){resolve(i,k,lo,phi,depth+1);resolve(k,j,phi,hi,depth+1);}else switches.push({phi,from:i,to:j});};
  for(let k=0;k<N;k++){const i=act[k],j=act[(k+1)%N];if(i!==j)resolve(i,j,k/N*TAU,(k+1)/N*TAU,0);}
  const pieces=[],count={};
  // One form contains the others: the region's outline is that form's whole boundary, with no common tangents. It is kept
  // as four quarter arcs, split by normal direction like any retained arc, so every piece spans less than half the form.
  if(!switches.length){const b=shapes[act[0]],key=`${name}:${b.id}`;for(let k=0;k<4;k++){const phi=k*TAU/4,from=support(b.shape,dir(phi)).at,to=support(b.shape,dir(phi+TAU/4)).at,{t0,sweep}=arcBetween(b.shape,from,to);pieces.push({kind:'arc',id:k?`${key}#${k+1}`:key,on:b.id,shape:b.shape,from,to,t0,sweep,phi,span:TAU/4,relationship:b.joint?'joint boundary arc':'mass boundary arc'});}return {name,shapes,pieces,containedBy:b.id};}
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
   // A crossing is where the piece passes from outside the other region to inside it. Where the trace continues (the
   // start of a piece, or the point it arrived at on this outline) a point on the other outline (within tol) counts as
   // outside: the outlines can meet exactly at a piece boundary, and after a crossing this outline leaves the other
   // region, possibly only briefly. A piece that goes inward from there crosses in its first sample interval.
   else{const S=16;let found=null,prev=sd(H,q,s0);for(let k=1;k<=S&&!found;k++){const s=s0+(1-s0)*k/S,cur=sd(H,q,s);if(prev>(k===1?-tol:tol)&&cur<-tol){let lo=s0+(1-s0)*(k-1)/S,hi=s;for(let it=0;it<50;it++){const mid=(lo+hi)/2;if(sd(H,q,mid)>0)lo=mid;else hi=mid;}found=(lo+hi)/2;}prev=cur;}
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
 // chain: {joints:[id×3], regions:[{name,massId,title}×2]} names the parts; it adds no geometry.
 function relate(k,chain){
  const {joints,masses,inner}=k,problems=[],[j0,j1,j2]=chain.joints,[g0,g1]=chain.regions,jid=id=>`${id} joint`;
  const upperHull=beltHull(g0.name,[{id:jid(j0),shape:joints[j0],joint:true},{id:g0.massId,shape:masses[g0.name]},{id:jid(j1),shape:joints[j1],joint:true}]);
  const foreHull=beltHull(g1.name,[{id:jid(j1),shape:joints[j1],joint:true},{id:g1.massId,shape:masses[g1.name]},{id:jid(j2),shape:joints[j2],joint:true}]);
  const massOf=Object.fromEntries(chain.regions.map(g=>[g.name,g.massId]));
  const intersections=k.seating.flatMap(s=>s.crossings.map((at,i)=>({id:`${s.joint}-joint×${massOf[s.mass].replace(/ /g,'-')}-${i+1}`,at,of:[jid(s.joint),massOf[s.mass]]})));
  const contacts=[{id:`${j0}-tip`,at:masses[g0.name].tip,of:[g0.massId,jid(j0)]},{id:`${j1}-tip`,at:masses[g1.name].tip,of:[g1.massId,jid(j1)]}];
  const base={hulls:{[g0.name]:upperHull,[g1.name]:foreHull},contacts,intersections,exterior:[],segments:[],corners:[],problems};
  for(const H of [upperHull,foreHull])for(const q of H.pieces)if(q.kind==='line')contacts.push({id:`${q.id} (from)`,at:q.from,of:[q.id,q.between[0]]},{id:`${q.id} (to)`,at:q.to,of:[q.id,q.between[1]]});
  splitShared(upperHull,foreHull);
  const trace=traceUnion(upperHull,foreHull);
  if(trace.problem){problems.push(trace.problem);return base;}
  const crossings=trace.switches.filter(w=>w.kind==='crossing');
  const ids={},exterior=trace.exterior.map(q=>{ids[q.id]=(ids[q.id]||0)+1;return {...q,id:ids[q.id]>1?`${q.id}#${ids[q.id]}`:q.id,source:q.id,role:'exterior',shared:!!q.shared};});
  // Corners: the turn between consecutive exterior pieces. Belt joins and shared arcs are smooth; a crossing turns sharply.
  const corners=exterior.map((q,i)=>{const next=exterior[(i+1)%exterior.length],a=pieceDir(q,1),b=pieceDir(next,0);return {at:q.to,between:[q.id,next.id],turn:Math.atan2(cross(a,b),dot(a,b))*180/Math.PI};});
  const outlines=[`${g0.title} outline`,`${g1.title} outline`];
  // A resolved exterior without a crease is a valid construction, not a failure: the outlines may not cross at all (for
  // example, both retain the middle joint's arc on each side), or the chain may be straight, with no inner side to crease.
  const none=reason=>{trace.switches.forEach((w,i)=>intersections.push({id:w.kind==='crossing'?`${j1}-crossing-${i+1}`:`shared-${w.from}-${w.to}`,at:w.at,of:outlines,kind:w.kind}));return {...base,innerCrease:null,crease:{derived:false,reason},exterior,segments:exterior,corners};};
  if(!crossings.length)return none(`The ${g0.title} and ${g1.title} outlines do not cross, so there is no crease.`);
  if(!inner)return none(`The ${g0.title} and ${g1.title} segments are collinear, so there is no inner side to crease.`);
  // The inner crossing is the crease at the inside of the bend.
  const bend=add(inner[g0.name],inner[g1.name]),X=crossings.slice().sort((p,q)=>dot(sub(q.at,joints[j1].c),bend)-dot(sub(p.at,joints[j1].c),bend))[0];
  // A short excursion of one outline outside the other adds a pair of outer crossings; repeated names are numbered as the
  // exterior pieces are.
  const seen={};for(const w of trace.switches){const name=w===X?'inner-crease':w.kind==='crossing'?`outer-${j1}`:`shared-${w.from}-${w.to}`;seen[name]=(seen[name]||0)+1;intersections.push({id:seen[name]>1?`${name}#${seen[name]}`:name,at:w.at,of:outlines,kind:w.kind});}
  // Crease candidates continue each outline past the inner crossing, inside the other region, to the end of the piece it was on.
  // The trace arrives on one outline and leaves on the other: the arriving outline continues forward, the leaving one backward.
  // A candidate stops where it leaves the other region again, if that happens before its piece ends.
  const inside=(q,O)=>{const g=s=>signedDistance(O,pieceAt(q,s)),S=16;for(let k=1;k<=S;k++)if(g(k/S)>1e-7){let lo=(k-1)/S,hi=k/S;for(let it=0;it<50;it++){const mid=(lo+hi)/2;if(g(mid)>0)hi=mid;else lo=mid;}return subPiece(q,0,lo);}return q;};
  const arriving=X.fromPiece,leaving=X.toPiece,ahead=inside(subPiece(arriving.hull.pieces[arriving.index],arriving.s,1),leaving.hull),behind=inside(reversed(subPiece(leaving.hull.pieces[leaving.index],0,leaving.s)),arriving.hull);
  const continuation={[arriving.hull.name]:ahead,[leaving.hull.name]:behind};
  const creases=chain.regions.map(g=>({...continuation[g.name],source:continuation[g.name].id,id:`crease-${g.name}`,role:g.name,relationship:'crease'}));
  return {...base,innerCrease:X.at,crease:{derived:true,reason:null},exterior,segments:[...exterior,...creases],corners};
 }

 // 3. Visibility. The form nearer the viewer keeps its boundary through the crease; the farther form's line stops at it.
 // 'neutral' is an unresolved study: both crease candidates are returned as unresolved, not as a contour.
 function select(r,order,orders){
  if(!orders.includes(order))throw Error(`Overlap order must be one of: ${orders.join(', ')}.`);
  const exterior=r.segments.filter(s=>s.role==='exterior'),crease=r.segments.filter(s=>s.role!=='exterior');
  return order==='neutral'?{order,exterior,interior:[],unresolved:crease}:{order,exterior,interior:crease.filter(s=>s.role===order),unresolved:[]};
 }
 // A small cache of resolved constructions, so a visibility change (overlap order, layers) reuses one instead of rebuilding.
 function cache(size){const entries=[];return (key,make)=>{const hit=entries.find(e=>e.key===key);if(hit)return hit.value;const value=make();entries.unshift({key,value});entries.length=Math.min(entries.length,size);return value;};}
 // The single-form primitives are exported for regional studies that are not a two-segment chain (the neck-to-shoulder study).
 return {point,param,level,support,contains,containmentHalfWidth,jointShape,anchored,seat,boundaryCrossings,beltHull,signedDistance,pieceAt,pieceDir,construct,relate,select,cache};
})();
if(typeof module!=='undefined')module.exports=LimbConstruction;
