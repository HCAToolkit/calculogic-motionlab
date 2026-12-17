/* The transition operation catalog (#51): a small, static, ordered collection. Each entry is an operation's stable identity with
 * references to its contract (transition-operation.contracts.js) and its implementation (transition-operation.logic.js). Regions
 * name an operation by identity in their instances and resolve it here. There is no registration at run time; the catalog is
 * checked where it is defined. */
const TransitionOperationCatalog=(()=>{
 const operations=[
  {id:'tangentFillet',contract:TransitionOperationContract.operations.tangentFillet,implementation:TransitionOperation.tangentFillet}];
 // Problems of a catalog: entries {id, contract, implementation} and nothing else, unique identities, an implementation for each,
 // each contract structurally complete (transition-operation.contracts.js), and each configuration input's domain and
 // presentation range sound under the study parameter contract: a known domain kind, and a finite range inside the domain.
 function problems(entries){const out=[],seen=new Set();
  for(const e of entries){const what=`Catalog entry ${e?.id}`;for(const k of Object.keys(e||{}))if(!['id','contract','implementation'].includes(k))out.push(`${what} has an unknown field ${k}.`);
   if(!(typeof e?.id==='string'&&e.id))out.push('A catalog entry needs an identity.');else if(seen.has(e.id))out.push(`${what} is listed twice.`);seen.add(e?.id);
   if(typeof e?.implementation!=='function')out.push(`${what} has no implementation.`);
   const structural=TransitionOperationContract.definitionProblems(e?.id,e?.contract);out.push(...structural);if(structural.length)continue;
   for(const [input,c] of Object.entries(e.contract.configuration)){const w=`Operation ${e.id} input ${input}`;out.push(...StudyParameterContract.domainProblems(w,c.domain),...StudyParameterContract.presentationProblems(w,c.domain,c.presentation));}}
  return out;}
 {const out=problems(operations);if(out.length)throw Error(out.join(' '));}
 const resolve=id=>{const op=operations.find(o=>o.id===id);if(!op)throw Error(`No transition operation ${id} in the catalog.`);return op;};
 return {operations,resolve,problems};
})();
