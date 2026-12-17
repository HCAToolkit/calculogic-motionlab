/* Construction paths shared by the regional construction modules (#35, #51). Planar.
 * A piece is a line (from, to), an arc on a shape (t0 and a signed sweep of the shape's parameter) or a conic (a rational
 * quadratic from, control, to with weight w ≥ 0, in standard form: its end weights are 1). Every piece is evaluated at s in
 * [0, 1] from its start to its end, has an exact direction there, can be cut and reversed exactly, and has a length; each kind
 * implements evaluation, direction, cutting and reversal. A path is an ordered list of pieces. Every operation here that takes
 * pieces, including the ones that read only their ends (gaps, real, trimming by nothing), accepts only these three kinds and
 * refuses any other, never treating it as one of these; only `turn`, which takes two directions, reads no piece.
 * Lengths are numerical approximations along the curve, not exact: a piece's length is that of a 64-segment polyline through
 * its points, and a position at a given length is found by bisection on that approximation. They follow the curve, so a
 * position at a given length on an ellipse arc is found on the arc, not by its parameter.
 * Cutting keeps the curve exactly. The part of a piece between s0 and s1 starts at pieceAt(s0) and ends at pieceAt(s1); a line's
 * or an arc's own s is a linear rescaling of the original's, but a cut conic is put back in standard form, which reparametrizes
 * it, so its own s is not (its points, directions and length are those of the original between s0 and s1).
 * Turns between consecutive pieces are kept as two operations: an open path (a candidate contour from one end to another)
 * has a turn at each interior join, and a closed contour (a traced exterior) also turns from its last piece back to its first.
 * What a piece means (which form it lies on, which relationship it draws) is the caller's; nothing here knows a body part. */
const ConstructionPath=(()=>{
 const {P,sub,add,mul,dot,cross,norm,unit,TAU,wrap}=PlanarVector;
 const {point,velocity,param}=ConstructionShape;

 // Pieces.
 const line=(id,from,to,relationship)=>({kind:'line',id,from,to,relationship});
 // The arc on a shape from parameter t0 to t1, turning in the shape's parameter direction (dir > 0) or against it.
 const arc=(id,on,shape,t0,t1,dir)=>{const sweep=dir>0?wrap(t1-t0):-wrap(t0-t1);return {kind:'arc',id,on,shape,t0,sweep,from:point(shape,t0),to:point(shape,t0+sweep),relationship:`${on} boundary arc`};};
 // The counter-clockwise arc (in the plane's own orientation) between two points on a shape's boundary; a full turn is no arc.
 const arcBetween=(shape,from,to)=>{const t0=param(shape,from),t1=param(shape,to),ccw=cross(shape.u,shape.n)>0;let d=ccw?wrap(t1-t0):-wrap(t0-t1);if(Math.abs(d)>TAU-1e-9)d=0;return {t0,sweep:d};};
 // A conic of weight w ≥ 0 from `from` to `to`, its tangents meeting at `control` (0 is the straight chord).
 const conic=(id,from,control,to,w,relationship)=>{if(!(Number.isFinite(w)&&w>=0))throw Error(`Conic ${id} needs a finite weight of at least 0.`);return {kind:'conic',id,from,to,control,w,relationship};};
 const conicAt=(q,s)=>{const a=(1-s)*(1-s),b=2*q.w*s*(1-s),c=s*s,d=a+b+c;return P((a*q.from.x+b*q.control.x+c*q.to.x)/d,(a*q.from.y+b*q.control.y+c*q.to.y)/d);};
 // A conic's exact direction: the derivative of N/D, (N′D − N D′)/D², whose sign and direction are those of N′D − N D′. The
 // derivative vanishes only where the conic is straight there (weight 0, or a control point on that end, as a cut can leave it);
 // the direction is then the chord's.
 const conicDir=(q,s)=>{const a=(1-s)*(1-s),b=2*q.w*s*(1-s),c=s*s,d=a+b+c,da=-2*(1-s),db=2*q.w*(1-2*s),dc=2*s,dd=da+db+dc,n=k=>a*q.from[k]+b*q.control[k]+c*q.to[k],dn=k=>da*q.from[k]+db*q.control[k]+dc*q.to[k],v=P(dn('x')*d-n('x')*dd,dn('y')*d-n('y')*dd);return norm(v)>1e-14*(1+norm(sub(q.to,q.from)))?unit(v):unit(sub(q.to,q.from));};
 // The part of a conic from s0 to s1, exactly: the blossom of its homogeneous control points (from, 1), (w·control, w), (to, 1)
 // at (s0, s0), (s0, s1) and (s1, s1) gives the part's control points and weights, then rescaled to standard form. With weight 0
 // the middle weight can vanish (the whole chord); the control point then plays no part and is kept.
 const subConic=(q,s0,s1)=>{const blossom=(u,v)=>{const a=(1-u)*(1-v),b=((1-u)*v+u*(1-v))*q.w,c=u*v;return {x:a*q.from.x+b*q.control.x+c*q.to.x,y:a*q.from.y+b*q.control.y+c*q.to.y,h:a+b+c};};
  const h0=blossom(s0,s0),h1=blossom(s0,s1),h2=blossom(s1,s1),flat=Math.abs(h1.h)<=1e-15;
  return {...q,from:P(h0.x/h0.h,h0.y/h0.h),to:P(h2.x/h2.h,h2.y/h2.h),control:flat?q.control:P(h1.x/h1.h,h1.y/h1.h),w:flat?0:h1.h/Math.sqrt(h0.h*h2.h)};};

 // What each kind of piece does: its position and exact direction at s, its part from s0 to s1, and its reversal.
 const kinds={
  line:{at:(q,s)=>add(q.from,mul(sub(q.to,q.from),s)),dir:q=>unit(sub(q.to,q.from)),
   cut:(q,s0,s1)=>({...q,from:kinds.line.at(q,s0),to:kinds.line.at(q,s1)}),reverse:q=>({...q,from:q.to,to:q.from})},
  arc:{at:(q,s)=>point(q.shape,q.t0+s*q.sweep),dir:(q,s)=>unit(mul(velocity(q.shape,q.t0+s*q.sweep),Math.sign(q.sweep))),
   cut:(q,s0,s1)=>({...q,t0:q.t0+s0*q.sweep,sweep:(s1-s0)*q.sweep,from:kinds.arc.at(q,s0),to:kinds.arc.at(q,s1)}),reverse:q=>({...q,t0:q.t0+q.sweep,sweep:-q.sweep,from:q.to,to:q.from})},
  conic:{at:conicAt,dir:conicDir,cut:subConic,reverse:q=>({...q,from:q.to,to:q.from})}};
 const kindOf=q=>{const k=Object.hasOwn(kinds,q?.kind)?kinds[q.kind]:null;if(!k)throw Error(`Piece ${q?.id} is of kind ${q?.kind}, not a line, an arc or a conic.`);return k;};
 // Every piece of a path is of a known kind, or the path is refused.
 const known=ps=>{for(const q of ps)kindOf(q);return ps;};
 const pieceAt=(q,s)=>kindOf(q).at(q,s);
 const pieceDir=(q,s)=>kindOf(q).dir(q,s);
 // The part of a piece from s0 to s1.
 const subPiece=(q,s0,s1)=>kindOf(q).cut(q,s0,s1);
 const reversed=q=>kindOf(q).reverse(q);

 // Lengths: numerical approximations (a 64-segment polyline), not exact measurements.
 const pieceLength=q=>{let n=0;for(let k=0;k<64;k++)n+=norm(sub(pieceAt(q,(k+1)/64),pieceAt(q,k/64)));return n;};
 const pathLength=ps=>known(ps).reduce((n,q)=>n+pieceLength(q),0);
 // The position s on a piece at length d from its start, by bisection on the approximated length.
 const atLength=(q,d)=>{const total=pieceLength(q);if(d<=0)return 0;if(d>=total)return 1;let lo=0,hi=1;for(let it=0;it<40;it++){const mid=(lo+hi)/2;if(pieceLength(subPiece(q,0,mid))<d)lo=mid;else hi=mid;}return (lo+hi)/2;};
 // A path without its last (or first) d of length.
 const trimEnd=(ps,d)=>{const out=[...known(ps)];while(out.length&&d>1e-12){const q=out.pop(),n=pieceLength(q);if(d<n-1e-12){out.push(subPiece(q,0,atLength(q,n-d)));d=0;}else d-=n;}return out;};
 const trimStart=(ps,d)=>{const out=[...known(ps)];while(out.length&&d>1e-12){const q=out.shift(),n=pieceLength(q);if(d<n-1e-12){out.unshift(subPiece(q,atLength(q,d),1));d=0;}else d-=n;}return out;};
 // The pieces of a path that have extent: an arc with a sweep, a line or conic whose ends differ.
 const real=ps=>known(ps).filter(q=>q.kind==='arc'?Math.abs(q.sweep)>1e-12:norm(sub(q.to,q.from))>1e-12);

 // Joins and turns.
 // The signed turn, in degrees, from direction a to direction b.
 const turn=(a,b)=>Math.atan2(cross(a,b),dot(a,b))*180/Math.PI;
 const joinTurn=(q,next)=>({at:q.to,between:[q.id,next.id],turn:turn(pieceDir(q,1),pieceDir(next,0))});
 const openPathTurns=pieces=>known(pieces).slice(0,-1).map((q,i)=>joinTurn(q,pieces[i+1]));
 const closedContourTurns=pieces=>known(pieces).map((q,i)=>joinTurn(q,pieces[(i+1)%pieces.length]));
 // Consecutive pieces of an open path whose ends do not meet, in words.
 const gaps=pieces=>{known(pieces);const out=[];for(let i=1;i<pieces.length;i++)if(norm(sub(pieces[i-1].to,pieces[i].from))>1e-6)out.push(`${pieces[i-1].id} and ${pieces[i].id} do not meet.`);return out;};

 return {pieceKinds:Object.keys(kinds),line,arc,conic,arcBetween,pieceAt,pieceDir,subPiece,reversed,pieceLength,pathLength,atLength,trimEnd,trimStart,real,turn,openPathTurns,closedContourTurns,gaps};
})();
if(typeof module!=='undefined')module.exports=ConstructionPath;
