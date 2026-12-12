/* Construction-derived arm contour, an experiment for #35. Planar, in the coordinates of BodyGeometry.armStudy.
 * Three stages, kept apart so that changing visibility never rebuilds the construction:
 *   1. construct  – joint circles, and masses seated on their joints;
 *   2. relate     – contacts, intersections and containment, and the candidate contour segments derived from them;
 *   3. select     – which candidates are drawn, for a manually chosen planar overlap order at the elbow.
 * Nothing here applies artistic adjustment: the result is the unmodified derived baseline.
 * This is deliberately specific to the arm study, not a general contour engine. */
const ArmConstruction=(()=>{
 const P=(x,y)=>({x,y}),sub=(p,q)=>P(p.x-q.x,p.y-q.y),add=(p,q)=>P(p.x+q.x,p.y+q.y),mul=(p,s)=>P(p.x*s,p.y*s),dot=(p,q)=>p.x*q.x+p.y*q.y,cross=(p,q)=>p.x*q.y-p.y*q.x;
 const TAU=2*Math.PI,wrap=t=>((t%TAU)+TAU)%TAU;
 const overlapOrders=['upper','forearm','neutral'];

 // An ellipse has semi-axis a along unit axis u and b along unit normal n: point(t) = c + u·a·cos t + n·b·sin t.
 // A circle is the same shape with a = b = r, so arcs on joints and masses share one representation.
 const point=(e,t)=>add(e.c,add(mul(e.u,e.a*Math.cos(t)),mul(e.n,e.b*Math.sin(t))));
 const param=(e,p)=>{const d=sub(p,e.c);return wrap(Math.atan2(dot(d,e.n)/e.b,dot(d,e.u)/e.a));};
 const level=(e,p)=>{const d=sub(p,e.c),x=dot(d,e.u)/e.a,y=dot(d,e.n)/e.b;return x*x+y*y;}; // <1 inside, 1 on the boundary
 // Support point of the shape in unit direction m, and its distance along m.
 const support=(e,m)=>{const mu=dot(m,e.u),mn=dot(m,e.n),k=Math.hypot(e.a*mu,e.b*mn);return {h:dot(e.c,m)+k,at:add(e.c,add(mul(e.u,e.a*e.a*mu/k),mul(e.n,e.b*e.b*mn/k)))};};

 // Common external tangent of two convex shapes on one side: the line with outward unit normal m that touches both.
 // `side` is a unit vector naming the side; of the roots, the normal pointing furthest that way is taken.
 // Null when none exists, which is the case when one shape contains the other.
 function externalTangent(from,to,side){
  const g=phi=>{const m=P(Math.cos(phi),Math.sin(phi));return support(from,m).h-support(to,m).h;},roots=[],N=720;
  for(let i=0;i<N;i++){let lo=i/N*TAU,hi=(i+1)/N*TAU,glo=g(lo);const ghi=g(hi);if(glo===0){roots.push(lo);continue;}if(glo*ghi>0)continue;for(let k=0;k<60;k++){const mid=(lo+hi)/2,gm=g(mid);if(glo*gm<=0)hi=mid;else{lo=mid;glo=gm;}}roots.push((lo+hi)/2);}
  const best=roots.map(phi=>P(Math.cos(phi),Math.sin(phi))).filter(m=>dot(m,side)>0).sort((p,q)=>dot(q,side)-dot(p,side))[0];
  return best?{normal:best,from:support(from,best).at,to:support(to,best).at}:null;
 }
 // First crossing of segment p→q with an ellipse boundary; null if the segment does not cross it.
 function firstCrossing(p,q,e){const lp=d=>P(dot(d,e.u)/e.a,dot(d,e.n)/e.b),a=lp(sub(p,e.c)),b=lp(sub(q,e.c)),d=sub(b,a),A=dot(d,d),B=2*dot(a,d),C=dot(a,a)-1,disc=B*B-4*A*C;if(A===0||disc<0)return null;const s=[(-B-Math.sqrt(disc))/(2*A),(-B+Math.sqrt(disc))/(2*A)].find(s=>s>=0&&s<=1);return s===undefined?null:add(p,mul(sub(q,p),s));}
 // Does the closed shape `inner` lie inside `outer`? Sampled on the inner boundary, with a small tolerance for shared tangent points.
 const contains=(outer,inner,tol=1e-6)=>Array.from({length:96},(_,i)=>point(inner,i/96*TAU)).every(p=>level(outer,p)<=1+tol);

 // Distance from a point on an ellipse's u-axis (local coordinate x0, inside the ellipse) to its boundary, and where it touches.
 function axisClearance(a,b,x0){const cusp=a>b?(a*a-b*b)/a:0;if(Math.abs(x0)<cusp){const x=x0*a*a/(a*a-b*b),y=b*Math.sqrt(Math.max(0,1-x*x/(a*a)));return {d:b*Math.sqrt(Math.max(0,1-x0*x0/(a*a-b*b))),touches:[[x,y],[x,-y]]};}return {d:a-Math.abs(x0),touches:[[Math.sign(x0||-1)*a,0]]};}

 // 1. Construction. Joint radii are the joint references drawn in the lesson.
 // A mass is seated on its joint: the joint circle is inscribed in the mass's proximal end, tangent to the mass boundary
 // from inside, with its centre on the segment axis. The mass keeps the original oval's width and distal end, and its
 // length is solved so the seat holds. Where the mass's end is at least as round as the joint, the two share the proximal
 // vertex; where it is narrower, as at the default widths, the mass hugs the joint at two side points and its vertex lies
 // a small, reported gap beyond the joint. A mass narrower than its joint cannot be seated, and that is reported.
 function seat(seg,joint,end,b){
  const D=end*seg.length,r=joint.r;
  if(!(b>=r&&D>r))return {problem:true,b,r};
  const clearance=a=>axisClearance(a,b,a-D);
  let lo=(D+r)/2,hi=D;
  if(clearance(lo).d<r-1e-12)for(let k=0;k<80;k++){const mid=(lo+hi)/2;if(clearance(mid).d<r)lo=mid;else hi=mid;}
  const a=clearance(lo).d>=r-1e-12?lo:hi,x0=a-D,c=seg.at((D-a)/seg.length),{touches}=axisClearance(a,b,x0);
  return {c,u:seg.u,n:seg.n,a,b,vertex:seg.at((D-2*a)/seg.length),start:(D-2*a)/seg.length,end,gap:a-Math.abs(x0)-r,touches:touches.map(([x,y])=>add(c,add(mul(seg.u,x),mul(seg.n,y))))};
 }
 function construct(l,p,detailScale=1,scaleUnit=1){
  const circle=(c,r,seg)=>({c,u:seg.u,n:seg.n,a:r,b:r,r});
  const joints={shoulder:circle(l.shoulder,.32*detailScale,l.upper),elbow:circle(l.elbow,.20*detailScale,l.fore),wrist:circle(l.wrist,.11*detailScale,l.fore)};
  const masses={upper:seat(l.upper,joints.shoulder,.38,.42*p.arm*scaleUnit),forearm:seat(l.fore,joints.elbow,.55,.32*p.forearm*scaleUnit)};
  // The inner side of the bend is the rotational side the forearm turns toward; `inner` is that side as a unit normal per segment.
  const turn=Math.sign(cross(l.upper.u,l.fore.u))||1,toward=u=>mul(P(-u.y,u.x),turn);
  return {joints,masses,inner:{upper:toward(l.upper.u),forearm:toward(l.fore.u)}};
 }

 // 2. Relationships and candidate segments, derived only from the construction.
 function relate(k){
  const {joints,masses:{upper,forearm},inner}=k,problems=[],side=(which,seg)=>which==='inner'?inner[seg]:mul(inner[seg],-1);
  for(const [name,mass,joint] of [['shoulder',upper,'shoulder'],['forearm',forearm,'elbow']])if(mass.problem)problems.push(`The ${name} mass is narrower than the ${joint} joint, so it cannot be seated on it.`);
  if(problems.length)return {containment:[],tangents:{},contacts:[],intersections:[],segments:[],problems};
  const containment=[['shoulder joint in shoulder mass',upper,joints.shoulder],['elbow joint in forearm mass',forearm,joints.elbow]].map(([id,outer,innerShape])=>({id,holds:contains(outer,innerShape)}));
  const tangents={};
  for(const which of ['inner','outer']){
   tangents[which]={upper:externalTangent(upper,joints.elbow,side(which,'upper')),forearm:externalTangent(forearm,joints.wrist,side(which,'forearm'))};
   if(!tangents[which].upper)problems.push(`No ${which} tangent from the shoulder mass to the elbow joint.`);
   if(!tangents[which].forearm)problems.push(`No ${which} tangent from the forearm mass to the wrist joint.`);
  }
  const empty={containment,tangents,contacts:[],intersections:[],segments:[],problems};
  if(problems.length)return empty;
  // An upper-arm tangent meets the forearm mass before it reaches the elbow joint wherever that joint sits inside the forearm mass.
  const X=firstCrossing(tangents.inner.upper.from,tangents.inner.upper.to,forearm),Y=firstCrossing(tangents.outer.upper.from,tangents.outer.upper.to,forearm);
  if(!X)problems.push('The inner upper-arm tangent does not meet the forearm mass.');
  if(!Y)problems.push('The outer upper-arm tangent does not meet the forearm mass.');
  if(problems.length)return empty;
  const contacts=[...upper.touches.map((at,i)=>({id:`shoulder-seat-${i+1}`,at,of:['shoulder mass','shoulder joint']})),...forearm.touches.map((at,i)=>({id:`elbow-seat-${i+1}`,at,of:['forearm mass','elbow joint']}))];
  for(const which of ['inner','outer'])contacts.push({id:`${which}-shoulder-mass`,at:tangents[which].upper.from,of:[`${which} upper-arm tangent`,'shoulder mass']},{id:`${which}-elbow-joint`,at:tangents[which].upper.to,of:[`${which} upper-arm tangent`,'elbow joint']},{id:`${which}-forearm-mass`,at:tangents[which].forearm.from,of:[`${which} forearm tangent`,'forearm mass']},{id:`${which}-wrist-joint`,at:tangents[which].forearm.to,of:[`${which} forearm tangent`,'wrist joint']});
  const intersections=[{id:'inner-crease',at:X,of:['inner upper-arm tangent','forearm mass']},{id:'outer-elbow',at:Y,of:['outer upper-arm tangent','forearm mass']}];
  const segments=[],line=(id,from,to,role,relationship)=>segments.push({id,kind:'line',from,to,role,relationship});
  // An arc on shape e from `from` to `to`, taking whichever of the two ways includes (or excludes) the point at parameter `mark`.
  const arc=(id,e,from,to,mark,includeMark,role,relationship)=>{const t0=param(e,from),t1=param(e,to),fwd=wrap(t1-t0),markOnFwd=wrap(mark-t0)<fwd,dir=markOnFwd===includeMark?1:-1;segments.push({id,kind:'arc',shape:e,from,to,t0,sweep:dir>0?fwd:fwd-TAU,role,relationship});};
  // Parameters of each shape's landmarks in its own frame: vertices along the segment axis, and the middle of each side.
  const proximal=Math.PI,distal=0,sideMiddle=(e,which)=>dot(side(which,e===upper?'upper':'forearm'),e.n)>0?Math.PI/2:3*Math.PI/2;
  // Exterior candidates, in order round one closed outline: shoulder cap, outer side, wrist, inner side.
  arc('shoulder-cap',upper,tangents.inner.upper.from,tangents.outer.upper.from,proximal,true,'exterior','boundary arc');
  line('outer-upper-arm',tangents.outer.upper.from,Y,'exterior','common tangent');
  // The outer forearm boundary runs from Y round the outer side, never across the inner side; at a sharp bend that takes it over the proximal end.
  arc('outer-forearm',forearm,Y,tangents.outer.forearm.from,sideMiddle(forearm,'inner'),false,'exterior','boundary arc');
  line('outer-forearm-taper',tangents.outer.forearm.from,tangents.outer.forearm.to,'exterior','common tangent');
  arc('wrist-end',joints.wrist,tangents.outer.forearm.to,tangents.inner.forearm.to,distal,true,'exterior','boundary arc');
  line('inner-forearm-taper',tangents.inner.forearm.to,tangents.inner.forearm.from,'exterior','common tangent');
  arc('inner-forearm',forearm,tangents.inner.forearm.from,X,sideMiddle(forearm,'outer'),false,'exterior','boundary arc');
  line('inner-upper-arm',X,tangents.inner.upper.from,'exterior','common tangent');
  // Elbow crease candidates. Both run from the crease intersection to the elbow joint:
  // the upper arm's tangent continues to its elbow contact; the forearm boundary continues to where it is seated on the
  // elbow joint on the inner side (its proximal vertex, when the two share it).
  const innerSeat=forearm.touches.slice().sort((p,q)=>dot(sub(q,forearm.c),inner.forearm)-dot(sub(p,forearm.c),inner.forearm))[0];
  line('crease-upper',X,tangents.inner.upper.to,'upper','crease');
  arc('crease-forearm',forearm,X,innerSeat,distal,false,'forearm','crease');
  return {containment,tangents,contacts,intersections,segments,problems};
 }

 // 3. Visibility. The form nearer the viewer keeps its boundary through the crease; the farther form's line stops at it.
 // 'neutral' is an unresolved study: both crease candidates are returned as unresolved, not as a contour.
 function select(r,order){
  if(!overlapOrders.includes(order))throw Error(`Overlap order must be one of: ${overlapOrders.join(', ')}.`);
  const exterior=r.segments.filter(s=>s.role==='exterior'),crease=r.segments.filter(s=>s.role!=='exterior');
  return order==='neutral'?{order,exterior,interior:[],unresolved:crease}:{order,exterior,interior:crease.filter(s=>s.role===order),unresolved:[]};
 }
 function derive(l,p,{detailScale=1,scaleUnit=1,overlap='forearm'}={}){const construction=construct(l,p,detailScale,scaleUnit),relations=relate(construction);return {construction,...relations,selection:relations.problems.length?null:select(relations,overlap)};}
 return {overlapOrders,axisClearance,seat,point,param,level,support,externalTangent,firstCrossing,contains,construct,relate,select,derive};
})();
if(typeof module!=='undefined')module.exports=ArmConstruction;
