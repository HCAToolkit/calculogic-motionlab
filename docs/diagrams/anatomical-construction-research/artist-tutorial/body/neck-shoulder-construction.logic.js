/* Construction-derived neck-to-shoulder contour, an experiment for #51 (slice 2). Frontal and planar, one side at a time, in the
 * coordinates of BodyGeometry.build (the standing figure).
 * References (layer 1) come from the body construction: the head's neck root on the jaw, the neck reference (centre, half-width and
 * half-height), the neck base on the midline, the shoulder joint and the upper-arm segment. Nothing here moves them.
 * Masses (layer 2): the neck mass is the existing neck reference ellipse; the shoulder mass is the shared shoulder definition
 * (shoulder-construction.logic.js) on the standing side; the trapezius mass, used by the mass and combination hypotheses, spans
 * from the neck base to the shoulder joint centre, with a study-local half-width.
 * The neck side is the head–neck attachment: the tangent from the neck root on the jaw to the neck mass, then the neck mass's
 * boundary down from that tangency. Where the neck is no wider than the jaw, the tangency is the neck's widest point.
 * Transitions (layer 3) keep three responsibilities apart: attachment (where the relationship is anchored on each form), extent
 * (how much of the neighbouring boundaries and the space between them the transition takes over) and curvature (how it bends,
 * the weight of a conic, a rational quadratic, whose control point is the corner where its two tangents meet). The resulting arc
 * length is measured and reported, not set.
 * The trapezius is studied as a hypothesis, not assumed:
 *   - transition: no trapezius mass; the contour leaves the neck side and joins the shoulder mass through one transition;
 *   - mass: the contour follows the neck, trapezius and shoulder mass boundaries, turning where they cross;
 *   - combination: the same masses, joined at each crossing by a transition (extent 0 is the mass hypothesis).
 * Stages, kept apart as in the limb studies: construct (references and masses), relate (each hypothesis's candidate contour, its
 * attachments, tangents, crossings and corners, and every relationship that does not resolve) and select (which candidate is the
 * contour). Selection never changes whether a construction resolved. A relationship that does not resolve is reported; no input
 * is corrected and no other form is reshaped to make it resolve. The transition inputs never change a mass, and the trapezius
 * half-width never changes the transition hypothesis. */
const NeckShoulderConstruction=(()=>{
 const L=LimbConstruction,S=ShoulderConstruction;
 const P=(x,y)=>({x,y}),sub=(p,q)=>P(p.x-q.x,p.y-q.y),add=(p,q)=>P(p.x+q.x,p.y+q.y),mul=(p,s)=>P(p.x*s,p.y*s),dot=(p,q)=>p.x*q.x+p.y*q.y,cross=(p,q)=>p.x*q.y-p.y*q.x,norm=p=>Math.hypot(p.x,p.y),unit=p=>mul(p,1/norm(p));
 const TAU=2*Math.PI,wrap=t=>((t%TAU)+TAU)%TAU,HALF=Math.PI/2;
 const hypotheses=['transition','mass','combination','neutral'];
 // Research inputs for the study only; they are not character parameters and are not saved.
 //   neckAttachment: the transition hypothesis's anchor on the neck side, from the neck mass's widest point (0) up to the neck
//     root (1), measured along the side. Below the widest point the neck boundary already turns inward, and the conic used here
//     could not leave from there tangentially, so the range stops at the widest point.
 //   shoulderAttachment: its anchor on the shoulder mass, from the mass's proximal tip (0) to its medial side (1).
 //   transitionExtent: how much of the neighbouring boundaries and the space between them the transition hypothesis's transition
 //     takes over (0 to 1).
 //   transitionCurvature: the conic weight of that transition.
 //   neckJunctionExtent, neckJunctionCurvature: the same two quantities for the combination's neck–trapezius junction, and
 //   shoulderJunctionExtent, shoulderJunctionCurvature: for its trapezius–shoulder junction. Each junction owns its own pair; the
 //     defaults equal the transition's, so the default construction is unchanged.
 //   trapeziusWidth: the trapezius mass's half-width, in neck half-widths.
 const studyDefaults={neckAttachment:.25,shoulderAttachment:0,transitionExtent:.6,transitionCurvature:1,neckJunctionExtent:.6,neckJunctionCurvature:1,shoulderJunctionExtent:.6,shoulderJunctionCurvature:1,trapeziusWidth:.5};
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
  for(const k of ['neckAttachment','shoulderAttachment','transitionExtent','neckJunctionExtent','shoulderJunctionExtent'])if(st[k]<0||st[k]>1)throw Error(`Study input ${k} must be between 0 and 1.`);
  for(const k of ['transitionCurvature','neckJunctionCurvature','shoulderJunctionCurvature'])if(st[k]<0)throw Error(`Study input ${k} must not be negative.`);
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

 // Lengths along pieces. A position at a given length is found by bisection on the measured length, so arcs on ellipses are
 // measured along the curve, not by their parameter.
 const pathLength=ps=>ps.reduce((n,q)=>n+pieceLength(q),0);
 const atLength=(q,d)=>{const total=pieceLength(q);if(d<=0)return 0;if(d>=total)return 1;let lo=0,hi=1;for(let it=0;it<40;it++){const mid=(lo+hi)/2;if(pieceLength(subPiece(q,0,mid))<d)lo=mid;else hi=mid;}return (lo+hi)/2;};
 // A path without its last (or first) d of length.
 const trimEnd=(ps,d)=>{const out=[...ps];while(out.length&&d>1e-12){const q=out.pop(),n=pieceLength(q);if(d<n-1e-12){out.push(subPiece(q,0,atLength(q,n-d)));d=0;}else d-=n;}return out;};
 const trimStart=(ps,d)=>{const out=[...ps];while(out.length&&d>1e-12){const q=out.shift(),n=pieceLength(q);if(d<n-1e-12){out.unshift(subPiece(q,atLength(q,d),1));d=0;}else d-=n;}return out;};
 const real=ps=>ps.filter(q=>q.kind==='arc'?Math.abs(q.sweep)>1e-12:norm(sub(q.to,q.from))>1e-12);
 // Where two tangent lines meet: P + α·dP = Q − β·dQ, ahead of P and behind Q. Null when they do not meet there.
 function corner(Pp,dP,Q,dQ){const chord=sub(Q,Pp),det=cross(dP,dQ);if(Math.abs(det)<=1e-12)return null;const alpha=cross(chord,dQ)/det,beta=cross(dP,chord)/det;return alpha>1e-9&&beta>1e-9?{at:add(Pp,mul(dP,alpha)),alpha,beta}:null;}
 // A transition between two points with given directions: a conic of weight w with its control point at the tangents' corner
 // (w = 0 is the straight chord). When the tangents do not meet ahead of it, this construction cannot connect them tangentially;
 // that is a limitation of the conic, not a proof that no tangent curve exists. The chord is returned, unresolved.
 function bridge(id,from,dFrom,to,dTo,w,relationship){const k=corner(from,dFrom,to,dTo);if(!k)return {piece:line(id,from,to,relationship),control:null,limitation:true};return {piece:w>0?{kind:'conic',id,from,to,control:k.at,w,relationship}:line(id,from,to,relationship),control:k.at,limitation:false};}
 const limitationText=where=>`The tangents ${where} do not meet ahead of the transition, so this construction (a conic tangent to both) cannot connect them there; the straight chord is shown, unresolved. Another kind of curve is not ruled out.`;
 const finish=(hypothesis,pieces,forms,unresolved,extra)=>{const problems=[];ends(pieces,problems);const inside=passesInside(pieces,forms);for(const x of inside)unresolved.push(`The ${x.piece} passes inside the ${x.form} mass.`);return {hypothesis,pieces,inside,corners:corners(pieces),unresolved,problems,resolved:!unresolved.length&&!problems.length,...extra};};

 // 2. Relationships: each hypothesis's candidate contour, from the neck root to the shoulder mass's lateral side.
 function relate(k){
  const {s,study:st,references:ref,masses:{neck,shoulder,trapezius}}=k,dirNeck=s,dirOut=-s,e=st.transitionExtent,w=st.transitionCurvature;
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
  // The side down to a point measured from the widest point (0) up to the root (1) along it.
  const sideTo=f=>trimEnd(side,f*pathLength(side));

  // Transition hypothesis. The attachments are anchors on each form: where the neck side and the shoulder mass are left. From
  // each anchor a rail continues the form's tangent into the space between the forms; the rails meet at the junction's corner.
  // The extent is how much of the rails the curve takes over, from the corner back toward the anchors: 0 keeps the corner, 1
  // reaches the anchors (the curve then leaves the forms directly). The curvature is the curve's conic weight within that
  // extent. The connection's arc length, anchor to anchor, is measured and reported.
  const transition=(()=>{
   const unresolved=[...headProblems],tB=shoulderT(s,st.shoulderAttachment),B=L.point(shoulder,tB);
   const neckSide=sideTo(st.neckAttachment),last=neckSide[neckSide.length-1],A=neckSide.length?last.to:ref.neckRoot,shoulderArc=arc('shoulder-arc','shoulder',shoulder,tB,endT,dirOut);
   const dA=neckSide.length?pieceDir(last,1):pieceDir(head,0),dB=pieceDir({...shoulderArc,sweep:shoulderArc.sweep||dirOut*1e-9},0),K=corner(A,dA,B,dB);
   let connection,fillet=null;
   if(!K){unresolved.push(limitationText('of the neck side and the shoulder mass at the attachments'));connection=[line('transition',A,B,'neck–shoulder transition')];}
   else{const F1=add(A,mul(dA,K.alpha*(1-e))),F2=sub(B,mul(dB,K.beta*(1-e)));
    fillet=e>1e-12?bridge('transition',F1,dA,F2,dB,w,'neck–shoulder transition').piece:null;
    connection=real([line('neck-rail',A,F1,'neck tangent rail'),...(fillet?[fillet]:[]),line('shoulder-rail',F2,B,'shoulder tangent rail')]);}
   const pieces=real([...neckSide,...connection,shoulderArc]);
   return finish('transition',pieces,{neck,shoulder},unresolved,{attachments:{neck:A,shoulder:B},tangents:{neck:{at:A,dir:dA},shoulder:{at:B,dir:dB},corner:K?K.at:null},transitionLength:pathLength(connection),filletLength:fillet?pieceLength(fillet):0,chord:norm(sub(B,A)),crossings:[]});
  })();

  // The trapezius mass's crossings with the neck and shoulder masses, on its upper side: the mass and combination hypotheses' junctions.
  const upper=p=>s*dot(sub(p,trapezius.c),trapezius.n)>0,along=p=>dot(sub(p,trapezius.c),trapezius.u);
  const X1=L.boundaryCrossings(trapezius,neck).filter(p=>upper(p)&&s*p.x>0).sort((p,q)=>along(q)-along(p))[0];
  const X2=L.boundaryCrossings(trapezius,shoulder).filter(p=>upper(p)&&(!X1||along(p)>along(X1))).sort((p,q)=>along(p)-along(q))[0];
  const crossings=[X1&&{id:'neck×trapezius',at:X1,of:['neck','trapezius']},X2&&{id:'trapezius×shoulder',at:X2,of:['trapezius','shoulder']}].filter(Boolean);
  const massProblems=[...headProblems];
  if(!X1)massProblems.push("The trapezius mass's upper side does not cross the neck mass on this side.");
  if(!X2)massProblems.push("The trapezius mass's upper side does not cross the shoulder mass beyond the neck.");
  let neckPath=null,trapArc=null,shoulderArc=null;
  if(X1&&X2){const tX1=L.param(neck,X1),progress=t=>dirNeck>0?wrap(t-tT):wrap(tT-t);
   // The neck boundary is followed down from the head–neck tangency to the base; a crossing outside that arc is not on the side.
   if(!(progress(tX1)>1e-9&&progress(tX1)<=progress(HALF)+1e-9))massProblems.push('The trapezius mass meets the neck outside its side below the head–neck tangency, so the neck side does not reach it.');
   neckPath=real([head,arc('neck-arc','neck',neck,tT,tX1,dirNeck)]);trapArc=arc('trapezius-arc','trapezius',trapezius,L.param(trapezius,X1),L.param(trapezius,X2),-s);shoulderArc=arc('shoulder-arc','shoulder',shoulder,L.param(shoulder,X2),endT,dirOut);}
  const forms={neck,shoulder,trapezius},unbuilt=h=>({hypothesis:h,pieces:[head],attachments:{},crossings,inside:[],corners:[],unresolved:[...massProblems],problems:[],resolved:false});

  // Mass hypothesis: the boundaries themselves, turning where they cross.
  const mass=neckPath?finish('mass',real([...neckPath,trapArc,shoulderArc]),forms,[...massProblems],{attachments:{neck:X1,shoulder:X2},crossings}):unbuilt('mass');

  // Combination hypothesis: the same masses, joined at each crossing by a transition. The attachments are the crossings, so they
  // follow the masses. Each junction has its own extent and curvature, and neither reads the other's. A junction's extent is the
  // share of each neighbouring boundary it takes over: of the neck side above the crossing; of the trapezius mass's upper side up
  // to its middle between the two crossings; and of the shoulder mass's boundary up to its proximal tip, where the cap turns down
  // and a transition bending this way could no longer follow it (none, where the crossing lies beyond the tip). Dividing the
  // trapezius side at its middle is the one relationship between the junctions: each may take only its own half, so they never
  // compete for it, and at extent 1 both they meet at the middle. Both are reported, never adjusted. A junction at extent 0 keeps
  // its crossing's corner; both at 0 are the mass hypothesis.
  const combination=(()=>{
   if(!neckPath)return unbuilt('combination');
   const e1=st.neckJunctionExtent,w1=st.neckJunctionCurvature,e2=st.shoulderJunctionExtent,w2=st.shoulderJunctionCurvature;
   const unresolved=[...massProblems],trapLength=pieceLength(trapArc),half=trapLength/2,neckShare=pathLength(neckPath);
   const toTip=arc('','shoulder',shoulder,shoulderArc.t0,Math.PI,dirOut),shoulderShare=Math.abs(toTip.sweep)<Math.abs(shoulderArc.sweep)?pieceLength(toTip):0;
   const neckKept=trimEnd(neckPath,e1*neckShare),middle=atLength(trapArc,half),cut0=e1>=1?middle:atLength(trapArc,e1*half),cut1=e2>=1?middle:atLength(trapArc,trapLength-e2*half),trapKept=subPiece(trapArc,cut0,cut1),shoulderKept=trimStart([shoulderArc],e2*shoulderShare);
   // The trapezius side's directions at the cuts come from the whole arc, so they hold even where the two junctions meet.
   const pieces=[...neckKept],transitions=[],dT0=pieceDir(trapArc,cut0),dT1=pieceDir(trapArc,cut1);
   if(e1>1e-12){const F1=neckKept.length?neckKept[neckKept.length-1].to:ref.neckRoot,dF1=neckKept.length?pieceDir(neckKept[neckKept.length-1],1):pieceDir(head,0);
    const j=bridge('neck-transition',F1,dF1,trapKept.from,dT0,w1,'neck–trapezius transition');pieces.push(j.piece);transitions.push({id:'neck-transition',from:F1,to:trapKept.from,corner:j.control,extent:e1,curvature:w1});
    if(j.limitation)unresolved.push(limitationText('of the neck side and the trapezius mass at the transition'));}
   pieces.push(trapKept);
   if(e2>1e-12){const j=bridge('shoulder-transition',trapKept.to,dT1,shoulderKept[0].from,pieceDir(shoulderKept[0],0),w2,'trapezius–shoulder transition');pieces.push(j.piece);transitions.push({id:'shoulder-transition',from:trapKept.to,to:shoulderKept[0].from,corner:j.control,extent:e2,curvature:w2});
    if(j.limitation)unresolved.push(limitationText('of the trapezius and shoulder masses at the transition'));}
   pieces.push(...shoulderKept);
   // What each junction may take over, reported so that a span that limits a junction is visible rather than silently applied.
   const spans={neck:neckShare,trapeziusHalf:half,shoulder:shoulderShare,junctionsMeet:e1>=1-1e-12&&e2>=1-1e-12};
   return finish('combination',real(pieces),forms,unresolved,{attachments:{neck:X1,shoulder:X2},crossings,transitions,spans});
  })();
  return {s,common,candidates:{transition,mass,combination}};
 }

 // 3. Selection, a viewing decision that never changes whether a construction resolved. The chosen hypothesis's candidate is the
 // contour when it resolves; when it does not, it is unresolved. Neutral selects none: the candidates that resolve are offered for
 // comparison, and only those that do not resolve are unresolved.
 function select(r,hypothesis){
  if(!hypotheses.includes(hypothesis))throw Error(`Trapezius hypothesis must be one of: ${hypotheses.join(', ')}.`);
  const all=Object.values(r.candidates),tag=c=>c.pieces.map(q=>({...q,candidate:c.hypothesis}));
  if(hypothesis==='neutral')return {hypothesis,contour:[],comparison:all.filter(c=>c.resolved).flatMap(tag),unresolved:all.filter(c=>!c.resolved).flatMap(tag)};
  const c=r.candidates[hypothesis];return c.resolved?{hypothesis,contour:c.pieces,comparison:[],unresolved:[]}:{hypothesis,contour:[],comparison:[],unresolved:tag(c)};
 }
 // The two sides' resolved constructions are kept, so a change of hypothesis or layers reuses them instead of rebuilding.
 const cached=L.cache(2);
 function resolve(m,l,opts={}){const study={...studyDefaults,...opts.study},key=JSON.stringify([l.s,l.shoulder,l.upper.u,l.upper.length,m.neckY,m.neckR,m.neckHalfWidth,m.head.R,m.head.neckRoot(m.neckHalfWidth*m.head.R),m.p.arm,m.detailUnit,m.scaleUnit,study]);return cached(key,()=>{const construction=construct(m,l,{study});return {construction,relations:relate(construction)};});}
 function derive(m,l,opts={}){const r=resolve(m,l,opts);return {...r,selection:select(r.relations,opts.hypothesis||'neutral')};}
 return {hypotheses,studyDefaults,sides,pieceAt,pieceDir,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=NeckShoulderConstruction;
