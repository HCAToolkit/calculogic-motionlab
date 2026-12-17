/* Single-form construction primitives shared by the regional construction modules (#35, #51). Planar.
 * A shape is an ellipse (a joint circle is the same shape with equal semi-axes); this module evaluates it, finds where its
 * boundary is, supports it in a direction, and tests containment and boundary crossings. It also owns the anchoring rule every
 * region applies: a mass built over a joint is anchored by its proximal tip to the joint's proximal boundary, on the segment
 * axis, and extends distally along that axis; width and length never move the tip, and containment of the joint is reported,
 * not enforced. It knows no body part, chain or study. Paths, outlines and transitions belong to their own modules. */
const ConstructionShape=(()=>{
 const {P,sub,add,mul,dot,norm,TAU,wrap}=PlanarVector;
 // A shape has semi-axis a along unit axis u and b along unit normal n: point(t) = c + u·a·cos t + n·b·sin t.
 // A joint circle is the same shape with a = b = r.
 const point=(e,t)=>add(e.c,add(mul(e.u,e.a*Math.cos(t)),mul(e.n,e.b*Math.sin(t))));
 const velocity=(e,t)=>add(mul(e.u,-e.a*Math.sin(t)),mul(e.n,e.b*Math.cos(t)));
 const param=(e,p)=>{const d=sub(p,e.c);return wrap(Math.atan2(dot(d,e.n)/e.b,dot(d,e.u)/e.a));};
 const level=(e,p)=>{const d=sub(p,e.c),x=dot(d,e.u)/e.a,y=dot(d,e.n)/e.b;return x*x+y*y;}; // <1 inside, 1 on the boundary
 const projectedRadius=(e,mu,mn)=>Math.hypot(e.a*mu,e.b*mn);
 // Scalar support uses the same projection as support(), without evaluating or allocating the boundary point.
 const supportHeight=(e,m)=>dot(e.c,m)+projectedRadius(e,dot(m,e.u),dot(m,e.n));
 const support=(e,m)=>{const mu=dot(m,e.u),mn=dot(m,e.n),k=projectedRadius(e,mu,mn);return {h:dot(e.c,m)+k,at:add(e.c,add(mul(e.u,e.a*e.a*mu/k),mul(e.n,e.b*e.b*mn/k)))};};
 const contains=(outer,inner,tol=1e-9)=>Array.from({length:180},(_,i)=>point(inner,i/180*TAU)).every(p=>level(outer,p)<=1+tol);
 // Points where the boundary of the first shape (a joint circle or any other shape) crosses the second shape's boundary.
 function boundaryCrossings(circle,e){const out=[],N=720,f=t=>level(e,point(circle,t))-1;for(let i=0;i<N;i++){let lo=i/N*TAU,hi=(i+1)/N*TAU,flo=f(lo);if(!(flo*f(hi)<0))continue;for(let k=0;k<60;k++){const mid=(lo+hi)/2,fm=f(mid);if(flo*fm<=0)hi=mid;else{lo=mid;flo=fm;}}const at=point(circle,(lo+hi)/2);if(!out.some(q=>norm(sub(q,at))<1e-7))out.push(at);}return out;}

 // Anchoring and containment.
 // A joint is a circle of radius r at c, given the segment's frame so its parameters run like the masses'.
 const jointShape=(c,r,seg)=>({c,u:seg.u,n:seg.n,a:r,b:r,r});
 function anchored(seg,joint,length,b){const tip=sub(joint.c,mul(seg.u,joint.r)),a=length/2;return {c:add(tip,mul(seg.u,a)),u:seg.u,n:seg.n,a,b,tip,length};}
 // Smallest half-width at which an anchored mass contains its joint. With the tip shared, the joint fits exactly when
 // a ≥ r and b² ≥ a·r (the mass's tip is at least as round as the joint); null when no width can, because the mass is too short.
 const containmentHalfWidth=(mass,joint)=>mass.a>=joint.r?Math.sqrt(mass.a*joint.r):null;
 // How an anchored mass sits on its joint: its half-width against the minimum containing one, which of the three relationships holds,
 // and where the boundaries cross away from the shared tip.
 function seat(m,j){const min=containmentHalfWidth(m,j),contained=min!==null&&m.b>=min,within=!contained&&contains(j,m);return {halfWidth:m.b,containmentHalfWidth:min,contains:contained,relationship:contained?'mass contains joint':within?'mass within joint':'boundaries intersect',crossings:boundaryCrossings(j,m).filter(at=>norm(sub(at,m.tip))>1e-6)};}
 return {point,velocity,param,level,support,supportHeight,contains,boundaryCrossings,jointShape,anchored,containmentHalfWidth,seat};
})();
if(typeof module!=='undefined')module.exports=ConstructionShape;
