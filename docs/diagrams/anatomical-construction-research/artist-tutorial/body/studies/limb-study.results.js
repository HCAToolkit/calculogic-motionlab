/* Limb study presentation (#35, #51): what the arm and leg studies draw and report, from what ArmConstruction and LegConstruction
 * derive; no geometry is decided here. Both limbs share the two-segment presentation; each study is hosted by its lesson
 * (catalog.knowledge.js) through its own definition below: its text and inputs (arm-study.knowledge.js, leg-study.knowledge.js),
 * its view choice, how it resolves against the body build, its report and its drawing. */
const LimbStudyResults=(()=>{
 const f2=v=>v.toFixed(2);
 const layers=['derivedJoints','seated','tangents','contacts','intersections','retained','exterior','interior'];
 // The panel's names for those layers.
 const layerNames={derivedJoints:'Derived joint references (study radii)',seated:'Anchored masses (derived study)',tangents:'Common tangents',contacts:'Contact points and tips',intersections:'Intersections and shared boundaries',retained:'Retained boundary arcs',exterior:'Derived exterior contour',interior:'Derived interior contour (inner crease)'};
 // One limb's derived layers. `limb` is the region's construction module, `resolve` resolves this limb with it, and `note`
 // is where a genuine solver failure is written. A valid exterior without an inner crease is drawn like any other. `draw` is the
 // lesson renderer's palette and SVG helpers.
 function render(draw,limb,resolve,note,step,L,view,{stationLayer=null,transitionGuide=()=>true}={}){
  const {C,fmt,pt,grp,shape,joint}=draw,segmentMark=CandidatePresentation.pieceMark;
  // The derived study is opt-in: with none of its layers visible, nothing is resolved.
  if(!layers.some(n=>L[n])&&!(stationLayer&&L[stationLayer]))return '';
  const {construction:k,relations:r}=resolve();let g='';
  // The joints the study actually uses, which follow the resolved joint-radius inputs.
  if(L.derivedJoints){const marks=Object.entries(k.joints).map(([id,j])=>joint(id,j)).join('');if(marks)g+=grp('derivedJoints',marks);}
  if(step>=2&&L.seated)g+=grp('seated',limb.chain.regions.map(x=>shape(k.masses[x.name])+(k.profiles?.[x.name]||[]).map(f=>shape(f.shape,C.teal,`data-profile-form="${f.id}" stroke-dasharray=".06 .04" stroke-opacity=".6"`)).join('')).join('')+[...new Map(Object.values(k.transitions||{}).flat().map(f=>[f.id,f])).values()].filter(transitionGuide).map(f=>shape(f.shape,C.teal,`data-transition-form="${f.id}" stroke-dasharray=".06 .04" stroke-opacity=".6"`)).join(''));
  if(step<3)return g;
  if(r.problems.length){if(L.exterior)g+=grp('exterior',r.problems.map((text,i)=>`<text x="${fmt(note.x)}" y="${fmt(note.y+i*.22)}" font-size=".16" fill="${C.magenta}">${text}</text>`).join(''));return g;}
  const sel=limb.select(r,view.overlap||'neutral');
  if(L.tangents)g+=grp('tangents',Object.values(r.hulls).flatMap(H=>H.pieces.filter(q=>q.kind==='line').map(q=>`<path data-tangent="${q.id}" d="M${pt(q.from)} L${pt(q.to)}" fill="none" stroke="${C.magenta}" stroke-width=".014"/>`)).join(''));
  if(L.retained)g+=grp('retained',sel.exterior.filter(s=>s.kind==='arc').map(s=>segmentMark(s,C.teal,.075,'stroke-opacity=".4"')).join(''));
  if(L.exterior)g+=grp('exterior',sel.exterior.map(s=>segmentMark(s,C.ink,.036)).join(''));
  if(L.interior)g+=grp('interior',sel.interior.map(s=>segmentMark(s,C.ink,.03)).join('')+sel.unresolved.map(s=>segmentMark(s,C.gold,.028,'stroke-dasharray=".07 .05" data-unresolved="true"')).join(''));
  if(stationLayer&&L[stationLayer]&&r.stations)g+=grp(stationLayer,r.stations.map(s=>`<circle data-station="${s.id}" cx="${fmt(s.at.x)}" cy="${fmt(s.at.y)}" r=".055" fill="${C.gold}"/>`).join(''));
  if(L.contacts)g+=grp('contacts',r.contacts.map(c=>`<circle data-contact="${c.id}" cx="${fmt(c.at.x)}" cy="${fmt(c.at.y)}" r=".035" fill="${C.gold}"/>`).join(''));
  if(L.intersections)g+=grp('intersections',r.intersections.map(c=>`<circle data-intersection="${c.id}" cx="${fmt(c.at.x)}" cy="${fmt(c.at.y)}" r=".06" fill="none" stroke="${c.kind==='shared boundary'?C.gold:C.magenta}" stroke-width=".02"/>`).join(''));
  return g;
 }
 // A limb study's report: each mass against containment and the exterior's sharp turns. A valid exterior without an inner crease is
 // reported as such, never as a failure; problems are genuine solver failures.
 const report=(resolved,text)=>resolved.map(({construction:c,relations:r},i)=>{const seats=c.seating.map(x=>`${text.masses[x.mass]}: half-width ${f2(x.halfWidth)}; containing the ${x.joint} joint needs ${x.containmentHalfWidth===null?'a longer mass':f2(x.containmentHalfWidth)} → ${x.relationship}.`),turns=r.corners.filter(c=>Math.abs(c.turn)>.5).map(c=>`${f2(Math.abs(c.turn))}° at ${c.between.join(' → ')}`);return [...(resolved.length>1?[`${text.limbs[i]} (bend ${f2(Math.abs(c.bend))}°):`]:[]),...seats,r.problems.length?r.problems.join(' '):`Exterior turns: ${turns.length?turns.join('; '):'none'}; every other join is smooth.${r.crease.derived?'':` No inner crease: ${r.crease.reason} The exterior is still a resolved contour.`}`].join(' ');}).join(' ');
 return {layers,layerNames,render,report};
})();
const ArmStudy=(()=>{
 const G=BodyGeometry,A=ArmConstruction,opts=(m,study)=>({detailScale:m.detailScale,scaleUnit:m.scaleUnit,detailUnit:m.detailUnit,study});
 return {id:'arm',text:ArmStudyText,parameters:ArmStudyParameters,choices:A.overlapOrders,choiceKey:'overlap',defaultChoice:'upper',layers:[...LimbStudyResults.layers,'armStations'],layerNames:{...LimbStudyResults.layerNames,armStations:'Contour fullness and taper points (derived)'},report:LimbStudyResults.report,
  resolve:(m,s)=>[A.resolve(G.armStudy(m.p),m.p,opts(m,s))],
  render:(draw,m,step,L,view)=>{const l=G.armStudy(m.p);return LimbStudyResults.render(draw,A,()=>A.resolve(l,m.p,opts(m,view.study)),G.P(l.shoulder.x-1.1,-.45),step,L,view,{stationLayer:'armStations',transitionGuide:f=>f.role==='transition'});}};
})();
const LegStudy=(()=>{
 const G=BodyGeometry,Lg=LegConstruction;
 return {id:'leg',text:LegStudyText,parameters:LegStudyParameters,choices:Lg.overlapOrders,choiceKey:'overlap',layers:LimbStudyResults.layers,layerNames:LimbStudyResults.layerNames,report:LimbStudyResults.report,
  resolve:(m,s)=>m.sides.map(l=>Lg.resolve(l,m,{study:s})),
  render:(draw,m,step,L,view)=>m.sides.map(l=>LimbStudyResults.render(draw,Lg,()=>Lg.resolve(l,m,{study:view.study}),G.P(l.hip.x-.6*l.s-.4,m.pelvisY-1.2),step,L,view)).join('')};
})();
