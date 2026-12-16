/* The transition operation catalog (#51): a small, static, ordered collection. Each entry is an operation's stable identity with
 * references to its contract (transition-operation.contracts.js) and its implementation (transition-operation.logic.js). Regions
 * name an operation by identity in their instances and resolve it here. There is no registration at run time. */
const TransitionOperationCatalog=(()=>{
 const operations=[
  {id:'tangentFillet',contract:TransitionOperationContract.operations.tangentFillet,implementation:TransitionOperation.tangentFillet}];
 const resolve=id=>{const op=operations.find(o=>o.id===id);if(!op)throw Error(`No transition operation ${id} in the catalog.`);return op;};
 return {operations,resolve};
})();
