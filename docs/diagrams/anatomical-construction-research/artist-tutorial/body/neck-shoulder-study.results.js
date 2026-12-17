/* Neck-to-shoulder study presentation (#51): what the study draws and reports, from what NeckShoulderConstruction derives for each
 * side; no geometry is decided here. Candidates and their states are drawn by the shared candidate presentation
 * (construction-candidate.results.js); the forms, references and markers here are the region's. The study is hosted by its lesson
 * (catalog.knowledge.js) through its definition below: its text and inputs (neck-shoulder-study.knowledge.js), its view choice,
 * how it resolves against the body build, its report and its drawing. */
const NeckShoulderStudy=(()=>{
 const f2=v=>v.toFixed(2),N=NeckShoulderConstruction;
 // Construction-derived neck-to-shoulder study (#51): draw what NeckShoulderConstruction derives for each side; no geometry is decided here.
 // A conic transition is drawn as a fine polyline through points the logic evaluates. Candidates offered for comparison (resolved,
 // not selected) and unresolved candidates are drawn differently, since selection never decides whether a construction resolved.
 const layers=['derivedJoints','studyMasses','attachments','attachmentTangents','intersections','retained','exterior','candidates','unresolved'];
 // The panel's names for those layers.
 const layerNames={derivedJoints:'Derived joint references (study radii)',studyMasses:'Study masses (neck, shoulder and trapezius)',attachments:'Attachment points and references',attachmentTangents:'Attachment tangents and transition control',intersections:'Intersections and shared boundaries',retained:'Retained boundary arcs',exterior:'Derived exterior contour',candidates:'Candidates for comparison (resolved, not selected)',unresolved:'Unresolved candidates'};
 function render(draw,m,step,L,view){
  const {C,fmt,grp,shape}=draw,CP=CandidatePresentation,candidateColour={transition:C.teal,mass:C.blue,combination:C.magenta};
  // Opt-in like the limb studies: with none of its layers visible, nothing is resolved. Its forms appear with the attachments (step 8).
  if(step<8||!layers.some(n=>L[n]))return '';
  const hypothesis=view.hypothesis||'neutral',study=view.study,sides=m.sides.map(l=>{const r=NeckShoulderConstruction.resolve(m,l,{study});return {...r,selection:NeckShoulderConstruction.select(r.relations,hypothesis)};});
  const each=fn=>sides.map(fn).join(''),g=[];
  if(L.derivedJoints)g.push(grp('derivedJoints',each(({construction:k})=>`<circle data-joint="shoulder" cx="${fmt(k.joints.shoulder.c.x)}" cy="${fmt(k.joints.shoulder.c.y)}" r="${fmt(k.joints.shoulder.r)}" fill="none" stroke="${C.blue}" stroke-width=".025" stroke-dasharray=".06 .04"/>`)));
  // The neck mass is shared by both sides and drawn once; the trapezius mass only where the hypothesis uses it.
  if(L.studyMasses)g.push(grp('studyMasses',`<g data-mass="neck">${shape(sides[0].construction.masses.neck)}</g>`+each(({construction:k})=>`<g data-mass="shoulder">${shape(k.masses.shoulder)}</g>`+(hypothesis==='transition'?'':`<g data-mass="trapezius">${shape(k.masses.trapezius,C.teal,'stroke-dasharray=".09 .05"')}</g>`))));
  if(step<9)return g.join('');
  const used=({relations:r})=>hypothesis==='neutral'?Object.values(r.candidates):[r.candidates[hypothesis]];
  if(L.attachments)g.push(grp('attachments',each(x=>{const c=x.relations.common;const marker=CP.marker;return marker('data-reference="neck root"',c.neckRoot,C.blue)+marker('data-reference="head–neck tangency"',c.tangency,C.blue)+marker('data-reference="shoulder end"',c.end,C.blue)+used(x).filter(k=>k.hypothesis!=='mass'&&k.attachments.neck).map(k=>marker(`data-attachment="neck" data-candidate="${k.hypothesis}"`,k.attachments.neck,C.gold,.05)+marker(`data-attachment="shoulder" data-candidate="${k.hypothesis}"`,k.attachments.shoulder,C.gold,.05)+(k.transitions||[]).map(t=>marker(`data-transition-end="${t.id}"`,t.from,C.magenta)+marker(`data-transition-end="${t.id}"`,t.to,C.magenta)).join('')).join('');})));
  // Tangents: the transition hypothesis's rails from each anchor to their corner, and each transition's control polygon.
  if(L.attachmentTangents)g.push(grp('attachmentTangents',each(x=>used(x).map(k=>{if(k.hypothesis==='transition'&&k.tangents.corner)return CP.controlPolygon('transition rails',k.tangents.neck.at,k.tangents.corner,k.tangents.shoulder.at,C.magenta);return (k.transitions||[]).filter(t=>t.corner).map(t=>CP.controlPolygon(t.id,t.from,t.corner,t.to,C.magenta)).join('');}).join(''))));
  if(L.intersections)g.push(grp('intersections',each(x=>used(x).flatMap(k=>k.crossings).filter((c,i,a)=>a.findIndex(o=>o.id===c.id)===i).map(c=>`<circle data-intersection="${c.id}" cx="${fmt(c.at.x)}" cy="${fmt(c.at.y)}" r=".06" fill="none" stroke="${C.magenta}" stroke-width=".02"/>`).join(''))));
  // The selection's states, drawn by the shared candidate presentation; the layer names are the lesson's.
  const states=sides.map(({selection:sel})=>CP.states(sel,{retained:C.teal,contour:C.ink,comparison:candidateColour,unresolved:C.gold})),layer=(id,state)=>{if(L[id])g.push(grp(id,states.map(x=>x[state]).join('')));};
  layer('retained','retained');layer('exterior','contour');layer('candidates','comparison');layer('unresolved','unresolved');
  return g.join('');
 }
 // The neck-to-shoulder report, per side: the shoulder mass against containment, then each hypothesis's candidate: its joins, the
 // transition's length, each combination junction's own extent and curvature, and every relationship that does not resolve. Which candidate is the contour follows the chosen hypothesis.
 const report=(resolved,text,choice)=>resolved.map(({construction:c,relations:r},i)=>{const turns=k=>{const t=k.corners.filter(x=>Math.abs(x.turn)>.5).map(x=>`${f2(Math.abs(x.turn))}° at ${x.between.join(' → ')}`);return t.length?`turns ${t.join('; ')}; every other join is smooth`:'every join is smooth';},state=k=>CandidatePresentation.stateText(k,choice),line=(name,k,extra='')=>`${name}: ${state(k)}${k.resolved?`; ${turns(k)}${extra}`:''}.`,T=r.candidates.transition,C=r.candidates.combination,junction=(id,name)=>{const t=C.transitions.find(x=>x.id===id);return t?`${name} junction extent ${f2(t.extent)}, curvature ${f2(t.curvature)}`:`${name} junction extent 0, the crossing's corner kept`;};return [`${text.sides[i]}: shoulder mass half-width ${f2(c.seating.halfWidth)}; containing the shoulder joint needs ${c.seating.containmentHalfWidth===null?'a longer mass':f2(c.seating.containmentHalfWidth)} → ${c.seating.relationship}.`,line('Transition',T,T.resolved?`; arc length ${f2(T.transitionLength)} anchor to anchor (chord ${f2(T.chord)}), ${T.filletLength>0?`of which the curve is ${f2(T.filletLength)}`:'with no curve: the rails meet at their corner'}`:''),line('Mass',r.candidates.mass),line('Combination',C,C.resolved?`; ${junction('neck-transition','neck')}; ${junction('shoulder-transition','shoulder')}${C.spans.shoulder===0?'; the shoulder crossing lies beyond the mass\'s tip, so the shoulder junction takes none of the shoulder boundary':''}${C.spans.junctionsMeet?'; both junctions take their whole half of the trapezius side and meet at its middle':''}`:'')].join(' ');}).join(' ')+(choice==='neutral'?' Neutral selects none: resolved candidates are compared, not unresolved.':'');
 return {id:'neckShoulder',text:NeckShoulderStudyText,parameters:NeckShoulderStudyParameters,choices:N.hypotheses,choiceKey:'hypothesis',layers,layerNames,report,
  resolve:(m,s)=>m.sides.map(l=>N.resolve(m,l,{study:s})),render};
})();
