/* Transition rails (#51): the rail-based use of a transition operation, shared by the regions that anchor a transition on two
 * forms (two consumers, the neck-to-shoulder and pelvis-and-hip studies, established it; review of PR #67). Planar, no anatomy.
 * From two anchors, each leaving along its form's direction, a rail continues each form's tangent to the corner where the two
 * meet (TransitionOperation.tangentCorner). The extent is the share of the rails, from the corner back toward the anchors, that
 * the fillet takes over: 0 keeps the corner, 1 reaches the anchors. The fillet is the resolved operation's own implementation,
 * called with its execution inputs only, so this module interprets the extent and the operation never sees it.
 * The result carries a limitation code from the operation's contract wherever the construction is limited: when the rails do not
 * meet (the straight chord between the anchors is returned), and when the fillet itself is limited (its own piece is kept);
 * `limitedAt` says which ('rails' or 'fillet'). The region chooses the anchors, the identities and labels, and words the
 * limitation for its forms. */
const TransitionRails=(()=>{
 const {add,mul,sub}=PlanarVector,{line,real}=ConstructionPath;
 // Below this extent no fillet is taken: the rails meet at their corner.
 const noFillet=1e-12,railsDoNotMeet='tangentsDoNotMeet';
 // `operation` is a catalog entry; `args` holds the anchors and their directions (from, dFrom, to, dTo), the transition's
 // identity and relationship (id, relationship), the rails' identities and relationships (rails: [{id, relationship}] × 2, from
 // the first anchor and from the second), the extent and the curvature.
 function connect(operation,{id,relationship,from,dFrom,to,dTo,extent,curvature,rails}){
  if(!Object.hasOwn(operation.contract.limitations,railsDoNotMeet))throw Error(`Transition rails: operation ${operation.id} has no limitation ${railsDoNotMeet}.`);
  const K=TransitionOperation.tangentCorner(from,dFrom,to,dTo);
  if(!K)return {pieces:[line(id,from,to,relationship)],corner:null,ends:null,fillet:null,limitation:railsDoNotMeet,limitedAt:'rails'};
  const F1=add(from,mul(dFrom,K.alpha*(1-extent))),F2=sub(to,mul(dTo,K.beta*(1-extent)));
  const result=extent>noFillet?operation.implementation({id,from:F1,dFrom,to:F2,dTo,curvature,relationship}):null,fillet=result?result.piece:null;
  return {pieces:real([line(rails[0].id,from,F1,rails[0].relationship),...(fillet?[fillet]:[]),line(rails[1].id,F2,to,rails[1].relationship)]),corner:K.at,ends:[F1,F2],fillet,limitation:result?result.limitation:null,limitedAt:result?.limitation?'fillet':null};
 }
 return {connect};
})();
if(typeof module!=='undefined')module.exports=TransitionRails;
