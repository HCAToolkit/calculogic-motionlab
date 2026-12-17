/* Construction candidates (#51): the shared semantics of a candidate contour, whichever region builds it. Planar.
 * A candidate is one hypothesis's open path of pieces between the forms it relates. Assembling it checks what makes it valid: its
 * consecutive pieces meet, and no piece passes inside a form it is not drawn on; it reports its turns at each join. A candidate is
 * resolved when nothing is unresolved and nothing failed.
 * Selection is a viewing decision that never changes whether a candidate resolved: the chosen candidate is the contour when it
 * resolves and unresolved when it does not; the neutral choice selects none, offers the resolved candidates for comparison, and
 * marks only the candidates that do not resolve as unresolved. Which candidates exist, and what they mean, is the region's. */
const ConstructionCandidate=(()=>{
 const {level}=ConstructionShape,{pieceAt,openPathTurns,gaps}=ConstructionPath;
 // Points where any piece passes inside one of the forms it is not drawn on, with how deep.
 function passesInside(pieces,forms){const out=[];for(const q of pieces)for(const [name,shape] of Object.entries(forms)){if(q.on===name)continue;let worst=1;for(let k=1;k<48;k++)worst=Math.min(worst,level(shape,pieceAt(q,k/48)));if(worst<1-1e-6)out.push({piece:q.id,form:name,depth:1-worst});}return out;}
 // A candidate from its pieces: failures (pieces that do not meet), unresolved relationships (the region's, plus pieces passing
 // inside a form), turns, and whether it resolved. `extra` is the region's own report of it.
 function assemble(hypothesis,pieces,forms,unresolved,extra){const problems=gaps(pieces),inside=passesInside(pieces,forms);for(const x of inside)unresolved.push(`The ${x.piece} passes inside the ${x.form} mass.`);return {hypothesis,pieces,inside,corners:openPathTurns(pieces),unresolved,problems,resolved:!unresolved.length&&!problems.length,...extra};}
 // The selection for a choice among a region's candidates (keyed by hypothesis). `choices` are the region's names, including
 // 'neutral'; `label` names the choice in the refusal.
 function select(candidates,choice,choices,label){
  if(!choices.includes(choice))throw Error(`${label} must be one of: ${choices.join(', ')}.`);
  const all=Object.values(candidates),tag=c=>c.pieces.map(q=>({...q,candidate:c.hypothesis}));
  if(choice==='neutral')return {hypothesis:choice,contour:[],comparison:all.filter(c=>c.resolved).flatMap(tag),unresolved:all.filter(c=>!c.resolved).flatMap(tag)};
  const c=candidates[choice];return c.resolved?{hypothesis:choice,contour:c.pieces,comparison:[],unresolved:[]}:{hypothesis:choice,contour:[],comparison:[],unresolved:tag(c)};
 }
 return {passesInside,assemble,select};
})();
if(typeof module!=='undefined')module.exports=ConstructionCandidate;
