/* Construction-derived outer hip and crotch, an experiment for #51 (slice 3). Frontal and planar, one side at a time, in the
 * coordinates of BodyGeometry.build (the standing figure's own legs, as the leg study uses them).
 * References (layer 1) come from the body construction: the pelvic centre, the hip joint centre and the thigh segment of each side,
 * and the crotch height on the midline. Nothing here moves them.
 * Masses (layer 2): the pelvic mass is the existing pelvic ellipse, an experimental mass: its dimensions, the nominal pelvic
 * half-width, the hip joint positions and the resolved contour are kept apart and reported, never reconciled. The hip joint and
 * the thigh mass are the shared hip definition (hip-construction.logic.js). The buttock mass is BodyGeometry's (body.logic.js),
 * the one the lesson draws.
 * Relationships (layer 3):
 *   - the outer hip, from an upper endpoint on the pelvic boundary down to the thigh mass's widest lateral point, studied as a
 *     hypothesis: transition (no buttock mass in the contour), mass (the pelvic, buttock and thigh boundaries, turning where they
 *     cross) or combination (the same masses joined at each crossing by a transition);
 *   - the crotch, from a central reference on the midline at the crotch height, horizontal there by symmetry, to the thigh mass's
 *     medial side through one transition. It resolves or not on its own: no outer-hip input reaches it, and no crotch input
 *     reaches the outer hip;
 *   - the thighs' relationship, classified as separated, touching or overlapping, and never adjusted.
 * Each transition is a tangent fillet from the operation catalog (transition-operations.knowledge.js); the region supplies its
 * endpoints and directions, so it decides what each extent covers. The buttock arc's division between the combination's two
 * junctions is this region's own rule (see the combination below).
 * Stages, as in the neck study: construct (references and masses), relate (each candidate, its attachments, tangents, crossings
 * and corners, and every relationship that does not resolve) and select (which outer-hip candidate is the contour). Selection
 * never changes whether a construction resolved. A relationship that does not resolve is reported; no input is corrected and no
 * other form is reshaped to make it resolve. */
const PelvisHipConstruction=(()=>{
 const Sh=ConstructionShape,H=HipConstruction,Cand=ConstructionCandidate;
 const {line,arc,pieceAt,pieceDir,subPiece,pieceLength,pathLength,atLength,trimEnd,trimStart,real}=ConstructionPath;
 const {P,sub,add,mul,dot,norm,TAU,wrap}=PlanarVector,HALF=Math.PI/2;
 const finish=Cand.assemble;
 const hypotheses=['transition','mass','combination','neutral'];
 // Research inputs for the study only (pelvis-hip-study.knowledge.js); they are not character parameters and are not saved.
 const C=StudyParameterContract,studyDefaults=C.defaults(PelvisHipStudyParameters);

 // The buttock mass as a shape: BodyGeometry gives it in the drawing's form (centre, rx, ry, an SVG rotation in degrees).
 function buttockShape(b){const t=b.angle*Math.PI/180,u=P(Math.cos(t),Math.sin(t));return {c:b.center,u,n:P(-u.y,u.x),a:b.rx,b:b.ry};}

 // 1. Construction: references and masses for one side (s = -1 or 1) of the standing figure. The other side's thigh is built too,
 // by the same shared definition, because the crotch and the thighs' relationship read it.
 function construct(m,l,{study={}}={}){
  const st=C.resolve(PelvisHipStudyParameters,study),s=l.s,other=m.sides.find(x=>x.s===-s),hipInputs={hipJoint:st.hipJoint,thighLength:st.thighLength};
  const hip=H.construct(l,m,hipInputs),otherHip=H.construct(other,m,hipInputs);
  const references={pelvicCentre:P(0,m.pelvisY),hip:l.hip,crotch:P(0,m.crotchY)};
  const pelvis={c:references.pelvicCentre,u:P(1,0),n:P(0,1),a:m.pelvisRX,b:m.pelvisRY};
  // What the pelvic ellipse, the nominal pelvic half-width and the hip joint each say about the pelvis's width: evidence only.
  const pelvicEvidence={ellipseHalfWidth:pelvis.a,ellipseHalfHeight:pelvis.b,nominalHalfWidth:m.pelvisHalf,hipJointOffset:s*l.hip.x};
  return {s,study:st,references,pelvicEvidence,joints:{hip:hip.joint},masses:{pelvis,buttock:buttockShape(BodyGeometry.buttock(m,s)),thigh:hip.mass,otherThigh:otherHip.mass},seating:hip.seating};
 }

 // Parameters on each form, by side. The pelvic ellipse's widest point is t = 0 (right) or π (left), its top 3π/2; the outer hip
 // runs down it toward the widest point (parameter direction s). The thigh's frame has u down its segment and n = (u.y, −u.x),
 // which points to +x on both sides, so its lateral side is s·n (t = s·π/2), its medial side −s·n and its proximal tip t = π.
 const pelvicT=(s,f)=>wrap(s>0?-f*HALF:Math.PI+f*HALF);
 const lateralT=(s,f)=>wrap(s*(HALF+f*HALF)),medialT=(s,f)=>wrap(-s*(HALF+f*HALF));

 // The study's transition instances (pelvis-hip-study.knowledge.js), each resolved through the operation catalog.
 const transitions=Object.fromEntries(PelvisHipTransitions.map(i=>[i.key,{instance:i,operation:TransitionOperationCatalog.resolve(i.operation)}]));
 const inputsOf=(key,st)=>TransitionOperationContract.values(transitions[key].instance,transitions[key].operation,st);
 const runTransition=(key,args)=>transitions[key].operation.implementation(args);
 const limitationText=(key,code,where)=>transitions[key].operation.contract.limitations[code].describe(where);
 // A direction at the start of an arc, even where the arc has no sweep (its attachment is its end).
 const startDir=(a,dir)=>pieceDir({...a,sweep:a.sweep||dir*1e-9},0);
 // A transition between two anchors along their forms' directions, by the shared rails (transition-rails.logic.js): rails from
 // each anchor to the corner where the tangents meet, and a fillet that takes over the share `extent` of them. Its identity and
 // labels are the region's; `where` words a limitation at the rails and at the fillet's ends. Its arc length is measured.
 function railed(key,id,relationship,A,dA,B,dB,{extent,curvature},where,unresolved){
  const r=TransitionRails.connect(transitions[key].operation,{id,relationship,from:A,dFrom:dA,to:B,dTo:dB,extent,curvature,rails:[{id:`${id}-rail-1`,relationship:`${relationship} rail`},{id:`${id}-rail-2`,relationship:`${relationship} rail`}]});
  if(r.limitation)unresolved.push(limitationText(key,r.limitation,where[r.limitedAt]));
  return {pieces:r.pieces,corner:r.corner,fillet:r.fillet};
 }
 // How far a path reaches laterally on side s.
 const lateralReach=(pieces,s)=>Math.max(...pieces.flatMap(q=>Array.from({length:33},(_,k)=>s*pieceAt(q,k/32).x)));

 // 2. Relationships: the outer hip's candidates, the crotch and the thighs' relationship.
 function relate(k){
  const {s,study:st,references:ref,masses:{pelvis,buttock,thigh,otherThigh}}=k;
  const tU=pelvicT(s,st.pelvicAttachment),U=Sh.point(pelvis,tU),tW=lateralT(s,0),W=Sh.point(thigh,tW);
  const dU=Sh.velocity(pelvis,tU),dirU=PlanarVector.unit(mul(dU,s)),dW=pieceDir(arc('','thigh',thigh,lateralT(s,.01),tW,-s),1);
  const endpoints={upper:{at:U,dir:dirU},outer:{at:W,dir:dW}};

  // Transition hypothesis: no buttock mass in the contour. The contour leaves the pelvic boundary at the upper endpoint and joins
  // the thigh mass at the thigh attachment, then follows the thigh's lateral side down to its widest point.
  const transition=(()=>{
   const unresolved=[],tT=lateralT(s,st.thighAttachment),T=Sh.point(thigh,tT),thighArc=arc('thigh-side','thigh',thigh,tT,tW,-s);
   const r=railed('transition','transition','pelvis–thigh transition',U,dirU,T,startDir(thighArc,-s),inputsOf('transition',st),{rails:'of the pelvic boundary and the thigh mass at the attachments',fillet:'of the pelvic boundary and the thigh mass at the fillet\'s ends'},unresolved);
   const pieces=real([...r.pieces,thighArc]),c=finish('transition',pieces,{pelvis,thigh,otherThigh},unresolved,{attachments:{pelvis:U,thigh:T},tangents:{pelvis:{at:U,dir:dirU},thigh:{at:T,dir:startDir(thighArc,-s)},corner:r.corner},transitionLength:pathLength(r.pieces),filletLength:r.fillet?pieceLength(r.fillet):0,crossings:[]});
   // The buttock is not part of this hypothesis's contour; where it reaches beyond the contour is reported, not judged.
   return {...c,buttockBeyond:Cand.passesInside(pieces,{buttock}).length>0};
  })();

  // The buttock mass's crossings: with the pelvic boundary, the first one met going down from the upper endpoint; with the thigh's
  // lateral side, the first one met going along the buttock's boundary outside the pelvis.
  const massProblems=[],progressP=t=>s>0?wrap(t-tU):wrap(tU-t);
  if(Sh.level(buttock,U)<1-1e-9)massProblems.push('The upper endpoint on the pelvic boundary lies inside the buttock mass, so the buttock cannot join the contour below it.');
  const X1=massProblems.length?null:Sh.boundaryCrossings(pelvis,buttock).filter(p=>progressP(Sh.param(pelvis,p))<=progressP(pelvicT(s,0))+HALF+1e-9).sort((p,q)=>progressP(Sh.param(pelvis,p))-progressP(Sh.param(pelvis,q)))[0];
  if(!massProblems.length&&!X1)massProblems.push("The buttock mass does not cross the pelvic boundary on this side's outer hip below the upper endpoint.");
  let X2=null,bDir=0;
  if(X1){const t1=Sh.param(buttock,X1);bDir=Sh.level(pelvis,Sh.point(buttock,t1+1e-4))>1?1:-1;const along=p=>bDir>0?wrap(Sh.param(buttock,p)-t1):wrap(t1-Sh.param(buttock,p));
   X2=Sh.boundaryCrossings(buttock,thigh).filter(p=>s*dot(sub(p,thigh.c),thigh.n)>0&&along(p)>1e-9).sort((p,q)=>along(p)-along(q))[0]||null;
   if(!X2)massProblems.push("The buttock mass does not cross the thigh mass's lateral side.");
   else{const tX2=Sh.param(thigh,X2),fromWidest=s>0?wrap(tX2-tW):wrap(tW-tX2);if(!(fromWidest<=HALF+1e-9))massProblems.push("The buttock mass meets the thigh's lateral side below its widest point.");}}
  const crossings=[X1&&{id:'pelvis×buttock',at:X1,of:['pelvis','buttock']},X2&&{id:'buttock×thigh',at:X2,of:['buttock','thigh']}].filter(Boolean);
  let pelvisArc=null,buttockArc=null,thighArc=null;
  if(X1&&X2){pelvisArc=arc('pelvis-arc','pelvis',pelvis,tU,Sh.param(pelvis,X1),s);buttockArc=arc('buttock-arc','buttock',buttock,Sh.param(buttock,X1),Sh.param(buttock,X2),bDir);thighArc=arc('thigh-arc','thigh',thigh,Sh.param(thigh,X2),tW,-s);}
  const forms={pelvis,buttock,thigh,otherThigh},unbuilt=h=>({hypothesis:h,pieces:[],attachments:{},crossings,inside:[],corners:[],unresolved:[...massProblems],problems:[],resolved:false});

  // Mass hypothesis: the boundaries themselves, turning where they cross.
  const mass=pelvisArc?finish('mass',real([pelvisArc,buttockArc,thighArc]),forms,[...massProblems],{attachments:{pelvis:X1,thigh:X2},crossings}):unbuilt('mass');

  // Combination hypothesis: the same masses, joined at each crossing by a transition; the attachments are the crossings, so they
  // follow the masses. Each junction owns its extent and curvature and reads neither of the other's. A junction's extent is the
  // share of each neighbouring boundary it takes over: of the pelvic boundary up to the upper endpoint; of the thigh's lateral
  // side down to its widest point; and of its own part of the retained buttock arc.
  // The buttock span rule is this region's own. The retained buttock arc runs from the pelvis crossing up over the buttock's
  // highest point, out to its most lateral point (the hip's widest point) and down to the thigh crossing. The pelvis junction may
  // take the arc up to its highest point: there the boundary still rises out of the notch it makes with the pelvic boundary, so a
  // junction bending across the notch can follow it, and beyond it the boundary turns down, away from the pelvic tangent. The
  // thigh junction may take the arc from its most lateral point down to the thigh, where the buttock narrows into the thigh. The
  // part between the highest and the most lateral point is the buttock's own bulge, which neither junction takes, so they never
  // compete for the arc; where the two points coincide, both junctions at extent 1 meet there. Where the arc does not rise from
  // the crossing, the pelvis junction has no buttock span; where it never reaches its most lateral point, the thigh junction has
  // none. It is not the neck's trapezius midpoint rule.
  const combination=(()=>{
   if(!pelvisArc)return unbuilt('combination');
   const {extent:e1,curvature:w1}=inputsOf('pelvisJunction',st),{extent:e2,curvature:w2}=inputsOf('thighJunction',st),unresolved=[...massProblems];
   // Where a point of the buttock's boundary, its support in direction d, lies along the retained arc (0 to 1); null off the arc.
   const along=d=>{const t=Sh.param(buttock,Sh.support(buttock,d).at),f=(bDir>0?wrap(t-buttockArc.t0):wrap(buttockArc.t0-t))/Math.abs(buttockArc.sweep);return f<=1+1e-12?Math.min(f,1):null;};
   const L=pieceLength(buttockArc),top=along(P(0,-1))??0,widest=Math.max(top,along(P(s,0))??1);
   const upperPart=pieceLength(subPiece(buttockArc,0,top)),lowerPart=pieceLength(subPiece(buttockArc,widest,1)),pelvisShare=pieceLength(pelvisArc),thighShare=pieceLength(thighArc);
   const cut0=e1>=1?top:atLength(buttockArc,e1*upperPart),cut1=e2>=1?widest:atLength(buttockArc,L-e2*lowerPart);
   const pelvisKept=trimEnd([pelvisArc],e1*pelvisShare),buttockKept=subPiece(buttockArc,cut0,cut1),thighKept=trimStart([thighArc],e2*thighShare);
   // The buttock side's directions at the cuts come from the whole arc, so they hold even where the two junctions meet.
   const pieces=[...pelvisKept],junctions=[];
   if(e1>1e-12){const F=pelvisKept.length?pelvisKept[0].to:U,dF=pelvisKept.length?pieceDir(pelvisKept[0],1):pieceDir(pelvisArc,0);
    const j=runTransition('pelvisJunction',{id:'pelvis-transition',from:F,dFrom:dF,to:buttockKept.from,dTo:pieceDir(buttockArc,cut0),curvature:w1,relationship:'pelvis–buttock transition'});pieces.push(j.piece);junctions.push({id:'pelvis-transition',from:F,to:buttockKept.from,corner:j.control,extent:e1,curvature:w1});
    if(j.limitation)unresolved.push(limitationText('pelvisJunction',j.limitation,'of the pelvic boundary and the buttock mass at the transition'));}
   pieces.push(buttockKept);
   if(e2>1e-12){const G=thighKept.length?thighKept[0].from:W,dG=thighKept.length?pieceDir(thighKept[0],0):pieceDir(thighArc,1);
    const j=runTransition('thighJunction',{id:'thigh-transition',from:buttockKept.to,dFrom:pieceDir(buttockArc,cut1),to:G,dTo:dG,curvature:w2,relationship:'buttock–thigh transition'});pieces.push(j.piece);junctions.push({id:'thigh-transition',from:buttockKept.to,to:G,corner:j.control,extent:e2,curvature:w2});
    if(j.limitation)unresolved.push(limitationText('thighJunction',j.limitation,'of the buttock and thigh masses at the transition'));}
   pieces.push(...thighKept);
   const spans={pelvis:pelvisShare,buttockUpper:upperPart,buttockBulge:L-upperPart-lowerPart,buttockLower:lowerPart,thigh:thighShare,junctionsMeet:widest-top<1e-9&&e1>=1-1e-12&&e2>=1-1e-12};
   return finish('combination',real(pieces),forms,unresolved,{attachments:{pelvis:X1,thigh:X2},crossings,transitions:junctions,spans});
  })();

  // The crotch: from the central reference, horizontal toward this side, to the thigh's medial side at the crotch attachment, then
  // down the medial side to its widest point. The buttock mass lies behind the pelvis and the thighs, so it is not a form the
  // crotch is checked against.
  const crotch=(()=>{
   const unresolved=[],tM=medialT(s,st.crotchAttachment),M=Sh.point(thigh,tM),tWm=medialT(s,0),Wm=Sh.point(thigh,tWm),medialArc=arc('thigh-medial','thigh',thigh,tM,tWm,s),dM=startDir(medialArc,s),dC=P(s,0);
   const r=railed('crotch','crotch','crotch junction',ref.crotch,dC,M,dM,inputsOf('crotch',st),{rails:'of the crotch and the thigh mass\'s medial side at the attachment',fillet:'of the crotch and the thigh mass\'s medial side at the fillet\'s ends'},unresolved);
   const pieces=real([...r.pieces,medialArc]);
   endpoints.crotch={at:ref.crotch,dir:dC};endpoints.medial={at:M,dir:dM};endpoints.medialEnd={at:Wm,dir:pieceDir({...medialArc,sweep:medialArc.sweep||s*1e-9},1)};
   return finish('crotch',pieces,{pelvis,thigh,otherThigh},unresolved,{attachments:{thigh:M},tangents:{crotch:{at:ref.crotch,dir:dC},thigh:{at:M,dir:dM},corner:r.corner},transitionLength:pathLength(r.pieces),filletLength:r.fillet?pieceLength(r.fillet):0,crossings:[]});
  })();

  // The thighs' relationship, from their medial extents: the gap between them is positive when separated, zero when touching and
  // negative when they overlap. It is classified, never adjusted.
  const medialOf=e=>Sh.support(e,P(-Math.sign(e.c.x)||-1,0)).at.x,gap=Math.abs(medialOf(thigh)-medialOf(otherThigh))*(Math.sign(medialOf(thigh))===s?1:-1),tol=1e-9*Math.max(1,thigh.a);
  const thighs={gap,relationship:gap>tol?'separated':gap<-tol?'overlapping':'touching'};
  const reach=Object.fromEntries(Object.entries({transition,mass,combination}).filter(([,c])=>c.resolved).map(([h,c])=>[h,lateralReach(c.pieces,s)]));
  return {s,common:{upper:U,outer:W},endpoints,candidates:{transition,mass,combination},crotch,thighs,pelvicEvidence:{...k.pelvicEvidence,contourReach:reach}};
 }

 // 3. Selection, a viewing decision that never changes whether a construction resolved (construction-candidate.logic.js). The crotch
 // is not a hypothesis: it is the contour where it resolves and unresolved where it does not, whatever the outer hip's choice.
 function select(r,hypothesis){const sel=Cand.select(r.candidates,hypothesis,hypotheses,'Outer hip hypothesis'),c=r.crotch;
  return {...sel,contour:[...sel.contour,...(c.resolved?c.pieces:[])],unresolved:[...sel.unresolved,...(c.resolved?[]:c.pieces.map(q=>({...q,candidate:'crotch'})))]};}
 // The two sides' resolved constructions are kept. The key holds every input the construction reads, as the derived values
 // themselves: the pelvic ellipse, the buttock mass, both hip joints and thigh segments, the thigh's dimensions and the crotch.
 const cached=ResolutionCache.cache(2);
 function resolve(m,l,opts={}){const study=C.resolve(PelvisHipStudyParameters,opts.study),key=JSON.stringify([l.s,m.sides.map(x=>[x.s,x.hip,x.knee]),m.pelvisY,m.pelvisRX,m.pelvisRY,m.crotchY,m.pelvisHalf,BodyGeometry.buttock(m,l.s),m.thighRadius,m.p.thigh,m.detailUnit,study]);return cached(key,()=>{const construction=construct(m,l,{study});return {construction,relations:relate(construction)};});}
 function derive(m,l,opts={}){const r=resolve(m,l,opts);return {...r,selection:select(r.relations,opts.hypothesis||'neutral')};}
 return {hypotheses,studyDefaults,construct,relate,select,resolve,derive};
})();
if(typeof module!=='undefined')module.exports=PelvisHipConstruction;
