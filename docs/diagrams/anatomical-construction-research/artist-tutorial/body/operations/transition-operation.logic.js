/* Transition operations (#51): the geometry of a transition between two forms, without anatomy. Planar.
 * The tangent corner is where two tangent lines meet, ahead of the first point and behind the second. The tangent fillet joins two
 * points along given directions with a conic whose control point is that corner; it returns its piece and, where the conic cannot
 * connect them, a limitation code from its contract (transition-operation.contracts.js) with the straight chord. The caller
 * supplies the endpoints and directions, so what the fillet's extent covers stays the caller's decision. The implementation
 * depends on its contract, never on the catalog that references both. */
const TransitionOperation=(()=>{
 const {add,mul,sub,cross}=PlanarVector,{line,conic}=ConstructionPath;
 // Where two tangent lines meet: P + α·dP = Q − β·dQ, ahead of P and behind Q. Null when they do not meet there.
 function tangentCorner(Pp,dP,Q,dQ){const chord=sub(Q,Pp),det=cross(dP,dQ);if(Math.abs(det)<=1e-12)return null;const alpha=cross(chord,dQ)/det,beta=cross(dP,chord)/det;return alpha>1e-9&&beta>1e-9?{at:add(Pp,mul(dP,alpha)),alpha,beta}:null;}
 // A conic of weight `curvature` from `from` to `to`, with its control point at the tangents' corner (0 is the straight chord).
 // When the tangents do not meet ahead of it, this construction cannot connect them tangentially; that is a limitation of the
 // conic, not a proof that no tangent curve exists. The chord is returned with the limitation code.
 // It is called with its contract's execution inputs only (transition-operation.contracts.js); anything else is refused, so an
 // input the region interprets, such as the extent, cannot reach it, and an input it consumes, such as the curvature, must lie in
 // its domain, judged by the study parameter contract's rule for that domain kind.
 const contract=TransitionOperationContract.operations.tangentFillet;
 function tangentFillet(args){const refused=TransitionOperationContract.executionProblems(contract,args,StudyParameterContract.domainRefusal);if(refused.length)throw Error(`Tangent fillet: ${refused.join(' ')}`);
  const {id,from,dFrom,to,dTo,curvature,relationship}=args,k=tangentCorner(from,dFrom,to,dTo);if(!k)return {piece:line(id,from,to,relationship),control:null,limitation:'tangentsDoNotMeet'};return {piece:curvature>0?conic(id,from,k.at,to,curvature,relationship):line(id,from,to,relationship),control:k.at,limitation:null};}
 return {tangentCorner,tangentFillet};
})();
if(typeof module!=='undefined')module.exports=TransitionOperation;
