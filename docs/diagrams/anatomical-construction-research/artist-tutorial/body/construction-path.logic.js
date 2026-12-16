/* Construction paths shared by the regional construction modules (#35, #51). Planar.
 * A piece is a line (from, to), an arc on a shape (t0 and a signed sweep of the shape's parameter) or a conic (a rational
 * quadratic from, control, to with weight w). Every piece is evaluated at s in [0, 1] from its start to its end, has an exact
 * direction there, can be cut, reversed and measured. A path is an ordered list of pieces; lengths are measured along the
 * curve, so a position at a given length on an ellipse arc is found on the arc, not by its parameter.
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
 const conicAt=(q,s)=>{const a=(1-s)*(1-s),b=2*q.w*s*(1-s),c=s*s,d=a+b+c;return P((a*q.from.x+b*q.control.x+c*q.to.x)/d,(a*q.from.y+b*q.control.y+c*q.to.y)/d);};
 const pieceAt=(q,s)=>q.kind==='conic'?conicAt(q,s):q.kind==='line'?add(q.from,mul(sub(q.to,q.from),s)):point(q.shape,q.t0+s*q.sweep);
 // A conic's exact direction: the derivative of N/D, (N′D − N D′)/D², whose sign and direction are those of N′D − N D′.
 const conicDir=(q,s)=>{const a=(1-s)*(1-s),b=2*q.w*s*(1-s),c=s*s,d=a+b+c,da=-2*(1-s),db=2*q.w*(1-2*s),dc=2*s,dd=da+db+dc,n=k=>a*q.from[k]+b*q.control[k]+c*q.to[k],dn=k=>da*q.from[k]+db*q.control[k]+dc*q.to[k];return unit(P(dn('x')*d-n('x')*dd,dn('y')*d-n('y')*dd));};
 const pieceDir=(q,s)=>q.kind==='conic'?conicDir(q,s):q.kind==='line'?unit(sub(q.to,q.from)):unit(mul(velocity(q.shape,q.t0+s*q.sweep),Math.sign(q.sweep)));
 // The part of a line or arc from s0 to s1.
 const subPiece=(q,s0,s1)=>q.kind==='line'?{...q,from:pieceAt(q,s0),to:pieceAt(q,s1)}:{...q,t0:q.t0+s0*q.sweep,sweep:(s1-s0)*q.sweep,from:pieceAt(q,s0),to:pieceAt(q,s1)};
 const reversed=q=>q.kind==='line'?{...q,from:q.to,to:q.from}:{...q,t0:q.t0+q.sweep,sweep:-q.sweep,from:q.to,to:q.from};

 // Lengths.
 const pieceLength=q=>{let n=0;for(let k=0;k<64;k++)n+=norm(sub(pieceAt(q,(k+1)/64),pieceAt(q,k/64)));return n;};
 const pathLength=ps=>ps.reduce((n,q)=>n+pieceLength(q),0);
 // The position s on a piece at length d from its start, by bisection on the measured length.
 const atLength=(q,d)=>{const total=pieceLength(q);if(d<=0)return 0;if(d>=total)return 1;let lo=0,hi=1;for(let it=0;it<40;it++){const mid=(lo+hi)/2;if(pieceLength(subPiece(q,0,mid))<d)lo=mid;else hi=mid;}return (lo+hi)/2;};
 // A path without its last (or first) d of length.
 const trimEnd=(ps,d)=>{const out=[...ps];while(out.length&&d>1e-12){const q=out.pop(),n=pieceLength(q);if(d<n-1e-12){out.push(subPiece(q,0,atLength(q,n-d)));d=0;}else d-=n;}return out;};
 const trimStart=(ps,d)=>{const out=[...ps];while(out.length&&d>1e-12){const q=out.shift(),n=pieceLength(q);if(d<n-1e-12){out.unshift(subPiece(q,atLength(q,d),1));d=0;}else d-=n;}return out;};
 // The pieces of a path that have extent: an arc with a sweep, a line or conic whose ends differ.
 const real=ps=>ps.filter(q=>q.kind==='arc'?Math.abs(q.sweep)>1e-12:norm(sub(q.to,q.from))>1e-12);

 // Joins and turns.
 // The signed turn, in degrees, from direction a to direction b.
 const turn=(a,b)=>Math.atan2(cross(a,b),dot(a,b))*180/Math.PI;
 const joinTurn=(q,next)=>({at:q.to,between:[q.id,next.id],turn:turn(pieceDir(q,1),pieceDir(next,0))});
 const openPathTurns=pieces=>pieces.slice(0,-1).map((q,i)=>joinTurn(q,pieces[i+1]));
 const closedContourTurns=pieces=>pieces.map((q,i)=>joinTurn(q,pieces[(i+1)%pieces.length]));
 // Consecutive pieces of an open path whose ends do not meet, in words.
 const gaps=pieces=>{const out=[];for(let i=1;i<pieces.length;i++)if(norm(sub(pieces[i-1].to,pieces[i].from))>1e-6)out.push(`${pieces[i-1].id} and ${pieces[i].id} do not meet.`);return out;};

 return {line,arc,arcBetween,pieceAt,pieceDir,subPiece,reversed,pieceLength,pathLength,atLength,trimEnd,trimStart,real,turn,openPathTurns,closedContourTurns,gaps};
})();
if(typeof module!=='undefined')module.exports=ConstructionPath;
