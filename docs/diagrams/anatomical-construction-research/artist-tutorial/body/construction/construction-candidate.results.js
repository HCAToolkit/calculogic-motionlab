/* Candidate presentation (#51): how construction pieces and candidate states are drawn and named, for any region with candidates.
 * Pieces are exact SVG lines and elliptical arcs; a conic is a fine polyline through points the path module evaluates. A
 * selection's states are drawn apart, because selection never decides whether a candidate resolved: the contour, its retained
 * boundary arcs, candidates offered for comparison and unresolved candidates. Colours come from the caller; regional forms and
 * markers stay with the region's renderer. */
const CandidatePresentation=(()=>{
 const fmt=v=>Number(v.toFixed(5)),pt=p=>`${fmt(p.x)} ${fmt(p.y)}`,deg=u=>Math.atan2(u.y,u.x)*180/Math.PI;
 // Arc parameters run from u toward n; SVG's sweep flag follows screen orientation.
 const arcPath=s=>{const e=s.shape,positive=(s.sweep>0)===(e.u.x*e.n.y-e.u.y*e.n.x>0);return `M${pt(s.from)} A${fmt(e.a)} ${fmt(e.b)} ${fmt(deg(e.u))} ${Math.abs(s.sweep)>Math.PI?1:0} ${positive?1:0} ${pt(s.to)}`;};
 const piecePath=q=>q.kind==='conic'?'M'+Array.from({length:49},(_,k)=>pt(ConstructionPath.pieceAt(q,k/48))).join(' L'):q.kind==='line'?`M${pt(q.from)} L${pt(q.to)}`:arcPath(q);
 const pieceMark=(q,colour,width,extra='')=>`<path data-segment="${q.id}" data-relationship="${q.relationship}"${q.candidate?` data-candidate="${q.candidate}"`:''} d="${piecePath(q)}" fill="none" stroke="${colour}" stroke-width="${width}" ${extra}/>`;
 const marker=(attr,p,colour,r=.035)=>`<circle ${attr} cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="${r}" fill="${colour}"/>`;
 const controlPolygon=(id,a,k,b,colour)=>`<path data-tangent="${id}" d="M${pt(a)} L${pt(k)} L${pt(b)}" fill="none" stroke="${colour}" stroke-width=".014"/>`;
 // Each state of a selection drawn as marks: {retained, contour, comparison, unresolved}. `colours.comparison` maps a candidate's
 // hypothesis to its colour.
 const states=(sel,colours)=>({
  retained:sel.contour.filter(q=>q.kind==='arc').map(q=>pieceMark(q,colours.retained,.075,'stroke-opacity=".4"')).join(''),
  contour:sel.contour.map(q=>pieceMark(q,colours.contour,.036)).join(''),
  comparison:sel.comparison.map(q=>pieceMark(q,colours.comparison[q.candidate],.024,'stroke-dasharray=".12 .05" data-comparison="true"')).join(''),
  unresolved:sel.unresolved.map(q=>pieceMark(q,colours.unresolved,.028,'stroke-dasharray=".07 .05" data-unresolved="true"')).join('')});
 // A candidate's state in words, for a choice: the contour, offered for comparison, resolved but not selected, or unresolved with
 // its reasons.
 const stateText=(c,choice)=>c.resolved?(choice===c.hypothesis?'the contour':choice==='neutral'?'resolved, offered for comparison':'resolved, not selected'):'unresolved: '+[...c.unresolved,...c.problems].join(' ').replace(/\.$/,'');
 return {piecePath,pieceMark,marker,controlPolygon,states,stateText};
})();
