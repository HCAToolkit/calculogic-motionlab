/* Transition operation contracts (#51): what each transition operation takes and gives, independent of where it is used.
 * An operation's contract names its inputs, each with its meaning, its mathematical domain (in the domain kinds of the study
 * parameter contract) and a default presentation range, and its result and limitations. Validity is the domain; the presentation
 * range is only the slider a study shows unless an instance narrows it.
 * An instance is a configured use of an operation in a region: {key, operation, defaults, labels, presentation?}. Its parameter
 * keys derive from its key and each input's name (`neckJunction` + `extent` → `neckJunctionExtent`). This module validates an
 * instance against an operation definition that the caller supplies; it does not look operations up and depends on nothing. */
const TransitionOperationContract=(()=>{
 const operations={
  // A tangent fillet joins two points, leaving each along a given direction. The two tangent lines meet at the corner; the fillet
  // is a conic (a rational quadratic) with its control point at that corner and the curvature as its weight (0 is the straight
  // chord). The region decides the endpoints, and so what the extent is a share of: rails running back from the corner toward the
  // anchors, or the neighbouring boundaries up to a span the region defines. The fillet's mathematics reads only the endpoints,
  // their directions and the curvature.
  tangentFillet:{
   inputs:{
    extent:{meaning:'How much of the span the region makes available the fillet takes over: 0 keeps the corner, 1 the whole span.',domain:{kind:'unitInterval'},presentation:{min:0,max:1,step:.05}},
    curvature:{meaning:'The conic weight of the fillet: 0 is the straight chord, larger values bend it toward the corner.',domain:{kind:'nonNegative'},presentation:{min:0,max:3,step:.05}}},
   result:'{piece, control, limitation}: piece is a conic, or a line for zero curvature or when the operation is limited; control is the tangents\' corner or null; limitation is null or a limitation code.',
   limitations:{
    tangentsDoNotMeet:{describe:where=>`The tangents ${where} do not meet ahead of the transition, so this construction (a conic tangent to both) cannot connect them there; the straight chord is shown, unresolved. Another kind of curve is not ruled out.`}}}};
 const capital=k=>k[0].toUpperCase()+k.slice(1);
 const parameterKey=(instanceKey,input)=>instanceKey+capital(input);
 // The instance's study parameter definitions, in the operation's input order: the instance's default and label, the contract's
 // domain, and the instance's presentation range where it narrows the contract's.
 const parameters=(instance,definition)=>Object.entries(definition.contract.inputs).map(([input,c])=>({key:parameterKey(instance.key,input),default:instance.defaults[input],domain:c.domain,control:{label:instance.labels[input],...c.presentation,...instance.presentation?.[input]}}));
 // The instance's input values, read from a study's resolved values through its parameter keys.
 const values=(instance,definition,studyValues)=>Object.fromEntries(Object.keys(definition.contract.inputs).map(input=>[input,studyValues[parameterKey(instance.key,input)]]));
 // Structural problems of an instance against the operation definition it names; domain checks of its defaults belong to the
 // study parameter contract, applied to its parameters.
 function problems(instance,definition){const out=[],inputs=Object.keys(definition.contract.inputs);
  if(instance.operation!==definition.id)out.push(`Instance ${instance.key} names ${instance.operation}, not ${definition.id}.`);
  for(const field of ['defaults','labels'])for(const input of new Set([...inputs,...Object.keys(instance[field]||{})])){if(!inputs.includes(input))out.push(`Instance ${instance.key} has ${field} for ${input}, which ${definition.id} does not take.`);else if(!Object.hasOwn(instance[field]||{},input))out.push(`Instance ${instance.key} has no ${field.slice(0,-1)} for ${input}.`);}
  for(const input of Object.keys(instance.presentation||{})){if(!definition.contract.inputs[input])out.push(`Instance ${instance.key} presents ${input}, which ${definition.id} does not take.`);}
  return out;}
 return {operations,parameterKey,parameters,values,problems};
})();
if(typeof module!=='undefined')module.exports=TransitionOperationContract;
