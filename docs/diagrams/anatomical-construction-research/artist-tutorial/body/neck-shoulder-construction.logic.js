/* Construction-derived neck-to-shoulder contour, an experiment for #51 (slice 2). Frontal and planar, one side at a time, in the
 * coordinates of BodyGeometry.build (the standing figure).
 * References (layer 1) come from the body construction: the head's neck root on the jaw, the neck reference (centre, half-width and
 * half-height), the neck base on the midline, the shoulder joint and the upper-arm segment. Nothing here moves them.
 * Masses (layer 2): the neck mass is the existing neck reference ellipse; the shoulder mass is the shared shoulder definition
 * (shoulder-construction.logic.js) on the standing side; the trapezius mass, used only by the mass hypothesis, spans from the neck
 * base to the shoulder joint centre, with a study-local half-width.
 * The trapezius is studied as a hypothesis, not assumed:
 * The neck side is the head–neck attachment: the tangent from the neck root on the jaw to the neck mass, then the neck mass's
 * boundary down from that tangency. Where the neck is no wider than the jaw, the tangency is the neck's widest point.
 *   - transition: no trapezius mass; the contour leaves the neck side at an attachment point and joins the shoulder mass at
 *     another, along a conic (a rational quadratic) tangent to both masses. Its weight is the transition's curvature: 0 is the
 *     straight chord, with a corner at each attachment; larger weights bend it more tightly toward the corner where the two
 *     tangents meet. The transition's length is a result of the two attachments and is reported, not set.
 *   - mass: the contour follows the neck, trapezius and shoulder mass boundaries, turning where they cross.
 *   - a combination of the two (transitions joining a trapezius mass) is not constructed in this slice.
 * Stages, kept apart as in the limb studies: construct (references and masses), relate (each hypothesis's candidate contour, its
 * attachments, tangents, crossings and corners, and every relationship that does not resolve) and select (which candidate is the
 * contour; neutral leaves both unresolved). A relationship that does not resolve is reported; no input is corrected and no other
 * form is reshaped to make it resolve. The transition inputs never change a mass, and the trapezius half-width never changes the
 * transition. */
const NeckShoulderConstruction=(()=>{
 const L=LimbConstruction,S=ShoulderConstruction;
 const P=(x,y)=>({x,y}),sub=(p,q)=>P(p.x-q.x,p.y-q.y),add=(p,q)=>P(p.x+q.x,p.y+q.y),mul=(p,s)=>P(p.x*s,p.y*s),dot=(p,q)=>p.x*q.x+p.y*q.y,cross=(p,q)=>p.x*q.y-p.y*q.x,norm=p=>Math.hypot(p.x,p.y),unit=p=>mul(p,1/norm(p));
 const TAU=2*Math.PI,wrap=t=>((t%TAU)+TAU)%TAU,HALF=Math.PI/2;
 const hypotheses=['transition','mass','neutral'];
 // Research inputs for the study only; they are not character parameters and are not saved.
 //   neckAttachment: where the transition leaves the neck side, from the neck mass's widest point (0) up to the neck root (1),
//     measured along the side. Below the widest point the neck boundary already turns inward, so no curve tangent to both masses
//     could leave from there and the attachment range stops at the widest point.
 //   shoulderAttachment: where it joins the shoulder mass, from the mass's proximal tip (0) to its medial side (1).
 //   transitionCurvature: the conic weight of the transition.
 //   trapeziusWidth: the trapezius mass's half-width, in neck half-widths.
 const studyDefaults={neckAttachment:.25,shoulderAttachment:0,transitionCurvature:1,trapeziusWidth:.5};
 const sides={'-1':"Viewer's left",'1':"Viewer's right"};

 // Pieces: lines, arcs on a shape (t0 and signed sweep, as in the limb construction) and conics. Each is evaluated by pieceAt.
 const arc=(id,on,shape,t0,t1,dir)=>{const sweep=dir>0?wrap(t1-t0):-wrap(t0-t1);return {kind:'arc',id,on,shape,t0,sweep,from:L.point(shape,t0),to:L.point(shape,t0+sweep),relationship:`${on} boundary arc`};};
 const line=(id,from,to,relationship)=>({kind:'line',id,from,to,relationship});
 const conicAt=(q,s)=>{const a=(1-s)*(1-s),b=2*q.w*s*(1-s),c=s*s,d=a+b+c;return P((a*q.from.x+b*q.control.x+c*q.to.x)/d,(a*q.from.y+b*q.control.y+c*q.to.y)/d);};
 const pieceAt=(q,s)=>q.kind==='conic'?conicAt(q,s):L.pieceAt(q,s);
 // The conic's exact direction: the derivative of N/D, (N′D − N D′)/D², whose sign and direction are those of N′D − N D′.
 const pieceDir=(q,s)=>{if(q.kind!=='conic')return L.pieceDir(q,s);const a=(1-s)*(1-s),b=2*q.w*s*(1-s),c=s*s,d=a+b+c,da=-2*(1-s),db=2*q.w*(1-2*s),dc=2*s,dd=da+db+dc,n=k=>a*q.from[k]+b*q.control[k]+c*q.to[k],dn=k=>da*q.from[k]+db*q.control[k]+dc*q.to[k];return unit(P(dn('x')*d-n('x')*dd,dn('y')*d-n('y')*dd));};
 const subPiece=(q,a,b)=>q.kind==='line'?{...q,from:pieceAt(q,a),to:pieceAt(q,b)}:{...q,t0:q.t0+a*q.sweep,sweep:(b-a)*q.sweep,from:pieceAt(q,a),to:pieceAt(q,b)};
 const pieceLength=q=>{let n=0;for(let k=0;k<64;k++)n+=norm(sub(pieceAt(q,(k+1)/64),pieceAt(q,k/64)));return n;};

 // 1. Construction: references and masses for one side (s = -1 or 1) of the standing figure.
 function construct(m,l,{study={}}={}){
  const st={...studyDefaults,...study};
  for(const [k,v] of Object.entries(st))if(!Number.isFinite(v))throw Error(`Study input ${k} must be a finite number.`);
  if(!(st.trapeziusWidth>0))throw Error('Study input trapeziusWidth must be a positive number.');
  for(const k of ['neckAttachment','shoulderAttachment'])if(st[k]<0||st[k]>1)throw Error(`Study input ${k} must be between 0 and 1.`);
  if(st.transitionCurvature<0)throw Error('Study input transitionCurvature must not be negative.');
  const s=l.s,R=m.head.R,root=m.head.neckRoot(m.neckHalfWidth*R);
  const references={neckRoot:P(s*root.x/R,root.y/R),neckCentre:P(0,m.neckY),neckBase:P(0,m.neckY+m.neckR),shoulder:l.shoulder};
  const neck={c:references.neckCentre,u:P(1,0),n:P(0,1),a:m.neckHalfWidth,b:m.neckR};
  const shoulder=S.construct(l,m.p,{detailUnit:m.detailUnit,scaleUnit:m.scaleUnit});
  const d=sub(l.shoulder,references.neckBase),u=unit(d),trapezius={c:add(references.neckBase,mul(d,.5)),u,n:P(u.y,-u.x),a:norm(d)/2,b:st.trapeziusWidth*m.neckHalfWidth};
  return {s,study:st,references,joints:{shoulder:shoulder.joint},masses:{neck,shoulder:shoulder.mass,trapezius},seating:shoulder.seating};
 }

 // Parameters on each form, by side. The neck's widest point is t = 0 (right) or π (left); t grows toward its base on the right.
 // The shoulder mass's tip is t = π; its lateral side is s·n. The trapezius mass's upper side is s·n.
 const neckT=(s,f)=>s>0?f*HALF:Math.PI-f*HALF;
 const shoulderT=(s,f)=>Math.PI+s*f*HALF;

 // Points where any candidate piece passes inside one of the forms it is not drawn on.
 function passesInside(pieces,forms){const out=[];for(const q of pieces)for(const [name,shape] of Object.entries(forms)){if(q.on===name)continue;let worst=1;for(let k=1;k<48;k++)worst=Math.min(worst,L.level(shape,pieceAt(q,k/48)));if(worst<1-1e-6)out.push({piece:q.id,form:name,depth:1-worst});}return out;}
 const corners=pieces=>pieces.slice(0,-1).map((q,i)=>{const a=pieceDir(q,1),b=pieceDir(pieces[i+1],0);return {at:q.to,between:[q.id,pieces[i+1].id],turn:Math.atan2(cross(a,b),dot(a,b))*180/Math.PI};});
 const ends=(pieces,problems)=>{for(let i=1;i<pieces.length;i++)if(norm(sub(pieces[i-1].to,pieces[i].from))>1e-6)problems.push(`${pieces[i-1].id} and ${pieces[i].id} do not meet.`);};

 // 2. Relationships: each hypothesis's candidate contour, from the neck root to the shoulder mass's lateral side.
 function relate(k){
  const {s,study:st,references:ref,masses:{neck,shoulder,trapezius}}=k,dirNeck=s,dirOut=-s;
  const widest=L.point(neck,neckT(s,0)),endT=Math.PI-s*HALF,end=L.point(shoulder,endT),headProblems=[];
  // The head–neck tangent: from the neck root to the outer side of the neck mass. In the neck's own frame the mass is a unit
  // circle; of the two tangency points the outer one is taken.
  const q=P((ref.neckRoot.x-neck.c.x)/neck.a,(ref.neckRoot.y-neck.c.y)/neck.b),qn=norm(q);
  let tT=neckT(s,0);
  if(qn<=1+1e-9)headProblems.push('The neck root on the jaw lies within the neck mass, so no head–neck tangent exists.');
  else{const base=Math.atan2(q.y,q.x),spread=Math.acos(1/qn);tT=wrap([base+spread,base-spread].sort((x,y)=>s*Math.cos(y)-s*Math.cos(x))[0]);}
  const tangency=L.point(neck,tT);
  if(!(ref.neckRoot.y<tangency.y))headProblems.push('The neck root on the jaw is not above its tangency on the neck mass.');
  // The neck side, from the root down: the tangent, then the neck boundary from the tangency to the widest point (empty where they coincide).
  const head=line('head–neck',ref.neckRoot,tangency,'head–neck tangent'),upperArc=arc('neck-side','neck',neck,tT,neckT(s,0),dirNeck);
  const side=[head,...(Math.abs(upperArc.sweep)>1e-9&&Math.abs(upperArc.sweep)<Math.PI?[upperArc]:[])];
  const common={neckRoot:ref.neckRoot,tangency,widest,end};
  // The side up to a point measured from the widest point (0) to the root (1) along it.
  const sideTo=f=>{const lengths=side.map(pieceLength);let d=(1-f)*lengths.reduce((a,b)=>a+b,0);const out=[];for(let i=0;i<side.length&&d>1e-12;i++){if(d>=lengths[i]-1e-12){out.push(side[i]);d-=lengths[i];}else{out.push(subPiece(side[i],0,d/lengths[i]));d=0;}}return out;};

  // Transition hypothesis.
  const transition=(()=>{
   const unresolved=[...headProblems],tB=shoulderT(s,st.shoulderAttachment),B=L.point(shoulder,tB);
   const neckSide=sideTo(st.neckAttachment),last=neckSide[neckSide.length-1],A=neckSide.length?last.to:ref.neckRoot,shoulderArc=arc('shoulder-arc','shoulder',shoulder,tB,endT,dirOut);
   const dA=neckSide.length?pieceDir(last,1):pieceDir(head,0),dB=pieceDir({...shoulderArc,sweep:shoulderArc.sweep||dirOut*1e-9},0),chord=sub(B,A),det=cross(dA,dB);
   // The tangents' corner: A + α·dA = B − β·dB, ahead of A and behind B.
   const alpha=Math.abs(det)>1e-12?cross(chord,dB)/det:NaN,beta=Math.abs(det)>1e-12?cross(dA,chord)/det:NaN,meets=alpha>1e-9&&beta>1e-9;
   const tangents={neck:{at:A,dir:dA},shoulder:{at:B,dir:dB},control:meets?add(A,mul(dA,alpha)):null};
   let bridge;
   if(meets&&st.transitionCurvature>0)bridge={kind:'conic',id:'transition',from:A,to:B,control:tangents.control,w:st.transitionCurvature,relationship:'neck–shoulder transition'};
   else{bridge=line('transition',A,B,'neck–shoulder transition');if(!meets&&st.transitionCurvature>0)unresolved.push('The neck and shoulder tangents at the attachments do not meet ahead of the transition, so no curve tangent to both exists there; the straight chord is shown, unresolved.');}
   const pieces=[...neckSide,bridge,shoulderArc].filter(q=>q.kind!=='arc'||Math.abs(q.sweep)>1e-12),problems=[];ends(pieces,problems);
   const inside=passesInside(pieces,{neck,shoulder});for(const x of inside)unresolved.push(`The ${x.piece} passes inside the ${x.form} mass.`);
   const length=pieceLength(bridge);
   return {hypothesis:'transition',pieces,attachments:{neck:A,shoulder:B},tangents,meets,transitionLength:length,chord:norm(chord),crossings:[],inside,corners:corners(pieces),unresolved,problems,resolved:!unresolved.length&&!problems.length};
  })();

  // Mass hypothesis.
  const mass=(()=>{
   const unresolved=[...headProblems],problems=[],upper=p=>s*dot(sub(p,trapezius.c),trapezius.n)>0,along=p=>dot(sub(p,trapezius.c),trapezius.u);
   const withNeck=L.boundaryCrossings(trapezius,neck).filter(p=>upper(p)&&s*p.x>0).sort((p,q)=>along(q)-along(p));
   const X1=withNeck[0];
   const withShoulder=L.boundaryCrossings(trapezius,shoulder).filter(p=>upper(p)&&(!X1||along(p)>along(X1))).sort((p,q)=>along(p)-along(q));
   const X2=withShoulder[0];
   if(!X1)unresolved.push("The trapezius mass's upper side does not cross the neck mass on this side.");
   if(!X2)unresolved.push("The trapezius mass's upper side does not cross the shoulder mass beyond the neck.");
   const crossings=[X1&&{id:'neck×trapezius',at:X1,of:['neck','trapezius']},X2&&{id:'trapezius×shoulder',at:X2,of:['trapezius','shoulder']}].filter(Boolean);
   if(!X1||!X2)return {hypothesis:'mass',pieces:[head],attachments:{},crossings,inside:[],corners:[],unresolved,problems,resolved:false};
   const tX1=L.param(neck,X1),progress=t=>dirNeck>0?wrap(t-tT):wrap(tT-t);
   // The neck boundary is followed down from the head–neck tangency to the base; a crossing outside that arc is not on the side.
   if(!(progress(tX1)>1e-9&&progress(tX1)<=progress(HALF)+1e-9))unresolved.push('The trapezius mass meets the neck outside its side below the head–neck tangency, so the neck side does not reach it.');
   const pieces=[head,arc('neck-arc','neck',neck,tT,tX1,dirNeck),arc('trapezius-arc','trapezius',trapezius,L.param(trapezius,X1),L.param(trapezius,X2),-s),arc('shoulder-arc','shoulder',shoulder,L.param(shoulder,X2),endT,dirOut)].filter(q=>q.kind!=='arc'||Math.abs(q.sweep)>1e-12);
   ends(pieces,problems);
   const inside=passesInside(pieces,{neck,shoulder,trapezius});for(const x of inside)unresolved.push(`The ${x.piece} passes inside the ${x.form} mass.`);
   return {hypothesis:'mass',pieces,attachments:{neck:X1,shoulder:X2},crossings,inside,corners:corners(pieces),unresolved,problems,resolved:!unresolved.length&&!problems.length};
  })();
  return {s,common,candidates:{transition,mass}};
 }

 // 3. Selection: the chosen hypothesis's candidate is the contour when it resolves. Neutral, or a candidate that does not resolve,
 // leaves its pieces unresolved: they are drawn as candidates, never as the contour.
 function select(r,hypothesis){
  if(!hypotheses.includes(hypothesis))throw Error(`Trapezius hypothesis must be one of: ${hypotheses.join(', ')}.`);
  if(hypothesis==='neutral')return {hypothesis,contour:[],unresolved:Object.values(r.candidates).flatMap(c=>c.pieces.map(q=>({...q,candidate:c.hypothesis})))};
  const c=r.candidates[hypothesis];return c.resolved?{hypothesis,contour:c.pieces,unresolved:[]}:{hypothesis,contour:[],unresolved:c.pieces.map(q=>({...q,candidate:c.hypothesis}))};
 }
 // The two sides' resolved constructions are kept, so a change of hypothesis or layers reuses them instead of rebuilding.
 const cached=L.cache(2);
 function resolve(m,l,opts={}){const study={...studyDefaults,...opts.study},key=JSON.stringify([l.s,l.shoulder,l.upper.u,l.upper.length,m.neckY,m.neckR,m.neckHalfWidth,m.head.R,m.head.neckRoot(m.neckHalfWidth*m.head.R),m.p.arm,m.detailUnit,m.scaleUnit,study]);return cached(key,()=>{const construction=construct(m,l,{study});return {construction,relations:relate(construction)};});}
 function derive(m,l,opts={}){const r=resolve(m,l,opts);return {...r,selection:select(r.relations,opts.hypothesis||'neutral')};}
 return {hypotheses,studyDefaults,sides,pieceAt,pieceDir,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=NeckShoulderConstruction;
