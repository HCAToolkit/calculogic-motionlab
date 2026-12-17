/* Pelvis-and-hip study presentation (#51): what the study draws and reports, from what PelvisHipConstruction derives for each side;
 * no geometry is decided here. Candidates and their states are drawn by the shared candidate presentation
 * (construction-candidate.results.js); the forms, references and markers here are the region's. The study is hosted by its lesson
 * (catalog.knowledge.js) through its definition below: its text and inputs (pelvis-hip-study.knowledge.js), its view choice, how
 * it resolves against the body build, its report and its drawing. */
const PelvisHipStudy=(()=>{
 const f2=v=>v.toFixed(2),N=PelvisHipConstruction;
 // The layers it draws. Those it shares with the leg study (the hip joint, intersections, retained arcs and the exterior contour)
 // show both studies' constructions together; its masses are its own layer.
 const layers=['derivedJoints','hipMasses','attachments','attachmentTangents','intersections','retained','exterior','candidates','unresolved'];
 const layerNames={derivedJoints:'Derived joint references (study radii)',hipMasses:'Study masses (pelvis, buttock and thigh)',attachments:'Attachment points and references',attachmentTangents:'Attachment tangents and transition control',intersections:'Intersections and shared boundaries',retained:'Retained boundary arcs',exterior:'Derived exterior contour',candidates:'Candidates for comparison (resolved, not selected)',unresolved:'Unresolved candidates'};
 function render(draw,m,step,L,view){
  const {C,fmt,grp,shape}=draw,CP=CandidatePresentation,candidateColour={transition:C.teal,mass:C.blue,combination:C.magenta};
  // Opt-in like the other studies: with none of its layers visible, nothing is resolved. It needs the thighs (step 3).
  if(step<3||!layers.some(n=>L[n]))return '';
  const hypothesis=view.hypothesis||'neutral',study=view.study,sides=m.sides.map(l=>{const r=N.resolve(m,l,{study});return {...r,selection:N.select(r.relations,hypothesis)};});
  const each=fn=>sides.map(fn).join(''),g=[];
  if(L.derivedJoints)g.push(grp('derivedJoints',each(({construction:k})=>`<circle data-joint="hip" cx="${fmt(k.joints.hip.c.x)}" cy="${fmt(k.joints.hip.c.y)}" r="${fmt(k.joints.hip.r)}" fill="none" stroke="${C.blue}" stroke-width=".025" stroke-dasharray=".06 .04"/>`)));
  // The pelvic mass is shared by both sides and drawn once.
  if(L.hipMasses)g.push(grp('hipMasses',`<g data-mass="pelvis">${shape(sides[0].construction.masses.pelvis,C.teal,'stroke-dasharray=".09 .05"')}</g>`+each(({construction:k})=>`<g data-mass="buttock">${shape(k.masses.buttock,C.blue,'stroke-dasharray=".09 .05"')}</g><g data-mass="thigh">${shape(k.masses.thigh)}</g>`)));
  const used=({relations:r})=>[...(hypothesis==='neutral'?Object.values(r.candidates):[r.candidates[hypothesis]]),r.crotch];
  const marker=CP.marker;
  if(L.attachments)g.push(grp('attachments',each(x=>{const e=x.relations.endpoints;return marker('data-reference="upper endpoint"',e.upper.at,C.blue)+marker('data-reference="outer end"',e.outer.at,C.blue)+marker('data-reference="crotch"',e.crotch.at,C.blue)+marker('data-reference="medial end"',e.medialEnd.at,C.blue)+used(x).filter(k=>k.attachments.thigh).map(k=>marker(`data-attachment="thigh" data-candidate="${k.hypothesis}"`,k.attachments.thigh,C.gold,.05)+(k.attachments.pelvis?marker(`data-attachment="pelvis" data-candidate="${k.hypothesis}"`,k.attachments.pelvis,C.gold,.05):'')+(k.transitions||[]).map(t=>marker(`data-transition-end="${t.id}"`,t.from,C.magenta)+marker(`data-transition-end="${t.id}"`,t.to,C.magenta)).join('')).join('');})));
  // Tangents: each railed transition's rails to their corner, and each junction's control polygon.
  if(L.attachmentTangents)g.push(grp('attachmentTangents',each(x=>used(x).map(k=>{if(k.tangents?.corner){const [a,b]=Object.values(k.tangents).filter(t=>t&&t.at);return CP.controlPolygon(`${k.hypothesis} rails`,a.at,k.tangents.corner,b.at,C.magenta);}return (k.transitions||[]).filter(t=>t.corner).map(t=>CP.controlPolygon(t.id,t.from,t.corner,t.to,C.magenta)).join('');}).join(''))));
  if(L.intersections)g.push(grp('intersections',each(x=>used(x).flatMap(k=>k.crossings).filter((c,i,a)=>a.findIndex(o=>o.id===c.id)===i).map(c=>`<circle data-intersection="${c.id}" cx="${fmt(c.at.x)}" cy="${fmt(c.at.y)}" r=".06" fill="none" stroke="${C.magenta}" stroke-width=".02"/>`).join(''))));
  const states=sides.map(({selection:sel})=>CP.states(sel,{retained:C.teal,contour:C.ink,comparison:candidateColour,unresolved:C.gold})),layer=(id,state)=>{if(L[id])g.push(grp(id,states.map(x=>x[state]).join('')));};
  layer('retained','retained');layer('exterior','contour');layer('candidates','comparison');layer('unresolved','unresolved');
  return g.join('');
 }
 // The report, per side: the hip joint against the thigh mass, the pelvic evidence, each outer-hip candidate, the crotch; then the
 // thighs' relationship once.
 const report=(resolved,text,choice)=>resolved.map(({construction:c,relations:r},i)=>{
  const turns=k=>{const t=k.corners.filter(x=>Math.abs(x.turn)>.5).map(x=>`${f2(Math.abs(x.turn))}° at ${x.between.join(' → ')}`);return t.length?`turns ${t.join('; ')}; every other join is smooth`:'every join is smooth';};
  const state=k=>CandidatePresentation.stateText(k,choice),line=(name,k,extra='')=>`${name}: ${state(k)}${k.resolved?`; ${turns(k)}${extra}`:''}.`,T=r.candidates.transition,Cb=r.candidates.combination,X=r.crotch,ev=r.pelvicEvidence;
  const junction=(id,name)=>{const t=Cb.transitions.find(x=>x.id===id);return t?`${name} junction extent ${f2(t.extent)}, curvature ${f2(t.curvature)}`:`${name} junction extent 0, the crossing's corner kept`;};
  const reach=Object.entries(ev.contourReach).map(([h,v])=>`${h} ${f2(v)}`).join(', ');
  return [`${text.sides[i]}: hip joint radius ${f2(c.joints.hip.r)} against thigh half-width ${f2(c.seating.halfWidth)} → ${c.seating.relationship}.`,
   `Pelvic width, kept apart: ellipse half-width ${f2(ev.ellipseHalfWidth)}, nominal half-width ${f2(ev.nominalHalfWidth)}, hip joint at ${f2(ev.hipJointOffset)}${reach?`, outer hip reaching ${reach}`:''}.`,
   line('Transition',T,T.resolved?`; arc length ${f2(T.transitionLength)} from the pelvic boundary to the thigh${T.buttockBeyond?'; the buttock mass reaches beyond this contour':''}`:''),
   line('Buttock mass',r.candidates.mass),
   line('Combination',Cb,Cb.resolved?`; ${junction('pelvis-transition','pelvis')}; ${junction('thigh-transition','thigh')}; buttock bulge kept ${f2(Cb.spans.buttockBulge)}${Cb.spans.junctionsMeet?'; both junctions take their whole part of the buttock arc and meet where its highest and most lateral points coincide':''}`:''),
   `Crotch: ${X.resolved?`the contour; ${turns(X)}; arc length ${f2(X.transitionLength)} from the crotch to the thigh`:'unresolved: '+[...X.unresolved,...X.problems].join(' ').replace(/\.$/,'')}.`].join(' ');}).join(' ')
  +` Thighs ${resolved[0].relations.thighs.relationship} (gap ${f2(resolved[0].relations.thighs.gap)}).`+(choice==='neutral'?' Neutral selects no outer hip: resolved candidates are compared, not unresolved.':'');
 return {id:'pelvisHip',text:PelvisHipStudyText,parameters:PelvisHipStudyParameters,choices:N.hypotheses,choiceKey:'hypothesis',layers,layerNames,report,
  resolve:(m,s)=>m.sides.map(l=>N.resolve(m,l,{study:s})),render};
})();
