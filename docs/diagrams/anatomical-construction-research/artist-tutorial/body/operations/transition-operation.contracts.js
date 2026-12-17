/* Transition operation contracts (#51): what each transition operation is configured with, what it is called with and what it
 * gives, independent of where it is used. An operation's contract keeps four things apart:
 *   configuration  the inputs an instance configures (default, label, presentation), each with its meaning, its mathematical
 *                  domain (in the domain kinds of the study parameter contract), a default presentation range, and its consumer:
 *                  `region` when the region interprets it to choose the execution inputs, `execution` when it is passed to the
 *                  implementation unchanged;
 *   execution      what the implementation is called with: geometric inputs (points and directions) and identifying metadata,
 *                  plus every configuration input whose consumer is `execution`;
 *   result         the fields the implementation returns;
 *   limitations    the codes a result may carry, each with its wording.
 * Validity is the domain; a presentation range is only the slider a study shows, and an instance may narrow it, never widen it.
 * An instance is a configured use of an operation in a region: {key, operation, defaults, labels, presentation?}. Its parameter
 * keys derive from its key and each configuration input's name (`neckJunction` + `extent` → `neckJunctionExtent`). This module
 * validates definitions, instances and calls against an operation definition that the caller supplies; it does not look
 * operations up, knows no domain kinds (the study parameter contract owns them) and depends on nothing. */
const TransitionOperationContract=(()=>{
 const operations={
  // A tangent fillet joins two points, leaving each along a given direction. The two tangent lines meet at the corner; the fillet
  // is a conic (a rational quadratic) with its control point at that corner and the curvature as its weight (0 is the straight
  // chord). The region decides the endpoints, and so what the extent is a share of: rails running back from the corner toward the
  // anchors, or the neighbouring boundaries up to a span the region defines. The fillet's mathematics reads only the endpoints,
  // their directions and the curvature.
  tangentFillet:{
   configuration:{
    extent:{meaning:'How much of the span the region makes available the fillet takes over: 0 keeps the corner, 1 the whole span.',domain:{kind:'unitInterval'},presentation:{min:0,max:1,step:.05},consumer:'region'},
    curvature:{meaning:'The conic weight of the fillet: 0 is the straight chord, larger values bend it toward the corner.',domain:{kind:'nonNegative'},presentation:{min:0,max:3,step:.05},consumer:'execution'}},
   execution:{
    geometry:{
     from:{type:'point',meaning:'Where the fillet starts.'},
     dFrom:{type:'direction',meaning:'The direction it leaves its start in.'},
     to:{type:'point',meaning:'Where the fillet ends.'},
     dTo:{type:'direction',meaning:'The direction it arrives at its end in.'}},
    metadata:{
     id:{type:'text',meaning:'The piece\'s identity in its region.'},
     relationship:{type:'text',meaning:'The construction relationship the piece draws.'}}},
   result:{
    piece:{meaning:'A conic, or a line for zero curvature or when the operation is limited.'},
    control:{meaning:'The tangents\' corner, or null when they do not meet.'},
    limitation:{meaning:'Null, or a limitation code of this contract.'}},
   limitations:{
    tangentsDoNotMeet:{describe:where=>`The tangents ${where} do not meet ahead of the transition, so this construction (a conic tangent to both) cannot connect them there; the straight chord is shown, unresolved. Another kind of curve is not ruled out.`}}}};

 const capital=k=>k[0].toUpperCase()+k.slice(1);
 const parameterKey=(instanceKey,input)=>instanceKey+capital(input);
 const isRecord=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const unknownFields=(x,allowed,what)=>isRecord(x)?Object.keys(x).filter(k=>!allowed.includes(k)).map(k=>`${what} has an unknown field ${k}.`):[];
 const finiteRange=r=>['min','max','step'].every(k=>Number.isFinite(r[k]));
 const fields={contract:['configuration','execution','result','limitations'],input:['meaning','domain','presentation','consumer'],range:['min','max','step'],execution:['geometry','metadata'],executionField:['type','meaning'],result:['meaning'],limitation:['describe'],instance:['key','operation','defaults','labels','presentation']};
 const consumers=['region','execution'],types={point:v=>isRecord(v)&&Number.isFinite(v.x)&&Number.isFinite(v.y),direction:v=>isRecord(v)&&Number.isFinite(v.x)&&Number.isFinite(v.y)&&(v.x!==0||v.y!==0),text:v=>typeof v==='string'&&v.length>0};

 // The names an implementation is called with: its geometry, the configuration inputs it consumes, and its metadata.
 const executionInputs=contract=>[...Object.keys(contract.execution.geometry),...Object.entries(contract.configuration).filter(([,c])=>c.consumer==='execution').map(([k])=>k),...Object.keys(contract.execution.metadata)];

 // Structural problems of an operation's contract. Domain kinds and whether a presentation range lies inside its domain are the
 // study parameter contract's to judge; the catalog applies them.
 function definitionProblems(id,contract){const what=`Operation ${id}`;if(!isRecord(contract))return [`${what} has no contract.`];
  const out=unknownFields(contract,fields.contract,what);for(const k of fields.contract)if(!isRecord(contract[k]))out.push(`${what} has no ${k}.`);if(out.length)return out;
  for(const [input,c] of Object.entries(contract.configuration)){const w=`${what} input ${input}`;if(!isRecord(c)){out.push(`${w} is not described.`);continue;}out.push(...unknownFields(c,fields.input,w));
   if(!(typeof c.meaning==='string'&&c.meaning))out.push(`${w} has no meaning.`);if(!(isRecord(c.domain)&&typeof c.domain.kind==='string'))out.push(`${w} has no domain.`);if(!consumers.includes(c.consumer))out.push(`${w} has no consumer (region or execution).`);
   if(!isRecord(c.presentation))out.push(`${w} has no presentation range.`);else{out.push(...unknownFields(c.presentation,fields.range,`${w}'s presentation`));if(!finiteRange(c.presentation))out.push(`${w}'s presentation needs finite min, max and step.`);}}
  out.push(...unknownFields(contract.execution,fields.execution,`${what}'s execution`));
  for(const group of fields.execution){if(!isRecord(contract.execution[group])){out.push(`${what}'s execution has no ${group}.`);continue;}
   for(const [name,f] of Object.entries(contract.execution[group])){const w=`${what}'s execution ${group} ${name}`;out.push(...unknownFields(f,fields.executionField,w));if(!(isRecord(f)&&Object.hasOwn(types,f.type)))out.push(`${w} has no known type.`);if(Object.hasOwn(contract.configuration,name))out.push(`${w} is also a configuration input.`);}}
  const names=Object.keys(contract.execution.geometry||{}).concat(Object.keys(contract.execution.metadata||{}));if(new Set(names).size!==names.length)out.push(`${what}'s execution names an input twice.`);
  for(const [name,r] of Object.entries(contract.result))out.push(...unknownFields(r,fields.result,`${what}'s result ${name}`));
  for(const [code,l] of Object.entries(contract.limitations)){out.push(...unknownFields(l,fields.limitation,`${what}'s limitation ${code}`));if(typeof l?.describe!=='function')out.push(`${what}'s limitation ${code} has no wording.`);}
  return out;}

 // Structural problems of an instance against the operation definition it names: its fields, the operation's identity, a default
 // and a label for each configuration input and nothing else, and a presentation that only narrows the contract's. Domain checks
 // of its defaults belong to the study parameter contract, applied to its parameters.
 function problems(instance,definition){const out=[],config=definition.contract.configuration,inputs=Object.keys(config);
  if(!isRecord(instance))return ['An instance must be an object.'];const what=`Instance ${instance.key}`;
  out.push(...unknownFields(instance,fields.instance,what));if(!(typeof instance.key==='string'&&instance.key))out.push('An instance needs a non-empty key.');
  if(instance.operation!==definition.id)out.push(`${what} names ${instance.operation}, not ${definition.id}.`);
  for(const field of ['defaults','labels'])for(const input of new Set([...inputs,...Object.keys(instance[field]||{})])){if(!inputs.includes(input))out.push(`${what} has ${field} for ${input}, which ${definition.id} does not take.`);else if(!Object.hasOwn(instance[field]||{},input))out.push(`${what} has no ${field.slice(0,-1)} for ${input}.`);}
  if(instance.presentation!==undefined&&!isRecord(instance.presentation))out.push(`${what}'s presentation must map inputs to ranges.`);
  for(const [input,r] of Object.entries(isRecord(instance.presentation)?instance.presentation:{})){const w=`${what} presents ${input}`;
   if(!Object.hasOwn(config,input)){out.push(`${w}, which ${definition.id} does not take.`);continue;}if(!isRecord(r)){out.push(`${w} without a range.`);continue;}
   out.push(...unknownFields(r,fields.range,`${what}'s presentation of ${input}`));const merged={...config[input].presentation,...r},base=config[input].presentation;
   if(!finiteRange(merged))out.push(`${w} with a range that is not finite.`);else if(merged.min<base.min||merged.max>base.max)out.push(`${w} beyond the contract's range ${base.min}–${base.max}; an instance may only narrow it.`);}
  return out;}

 // The instance's study parameter definitions, in the operation's configuration order: the instance's default and label, the
 // contract's domain, and the instance's presentation range where it narrows the contract's. An instance with a structural
 // problem is refused here, so its parameters are never derived from an unenforced binding.
 function parameters(instance,definition){const out=problems(instance,definition);if(out.length)throw Error(out.join(' '));
  return Object.entries(definition.contract.configuration).map(([input,c])=>({key:parameterKey(instance.key,input),default:instance.defaults[input],domain:c.domain,control:{label:instance.labels[input],...c.presentation,...instance.presentation?.[input]}}));}
 // The instance's configuration values, read from a study's resolved values through its parameter keys.
 const values=(instance,definition,studyValues)=>Object.fromEntries(Object.keys(definition.contract.configuration).map(input=>[input,studyValues[parameterKey(instance.key,input)]]));

 // Problems of a call to an implementation: an input the contract does not pass (a region-consumed input such as an extent among
 // them), a missing input, a value of the wrong type, or a configuration input outside its mathematical domain. Domains are judged
 // by `domainRefusal`, which the caller supplies (the study parameter contract's), so each domain kind has one rule and this module
 // still depends on nothing; a call cannot be checked without it.
 function executionProblems(contract,args,domainRefusal){if(typeof domainRefusal!=='function')throw Error('An execution check needs the domain rule (StudyParameterContract.domainRefusal).');if(!isRecord(args))return ['An operation is called with named inputs.'];const allowed=executionInputs(contract),out=[];
  for(const k of Object.keys(args))if(!allowed.includes(k))out.push(Object.hasOwn(contract.configuration,k)?`${k} is interpreted by the region and is not passed to the operation.`:`${k} is not an input of the operation.`);
  for(const k of allowed)if(!Object.hasOwn(args,k))out.push(`The operation needs ${k}.`);
  for(const group of fields.execution)for(const [k,f] of Object.entries(contract.execution[group]))if(Object.hasOwn(args,k)&&!types[f.type](args[k]))out.push(`${k} must be a ${f.type==='text'?'non-empty text':f.type==='direction'?'finite, non-zero direction':'finite point'}.`);
  for(const [k,c] of Object.entries(contract.configuration))if(c.consumer==='execution'&&Object.hasOwn(args,k)){const why=domainRefusal(c.domain,args[k]);if(why)out.push(`${k} ${why}`);}
  return out;}
 // Problems of a result: exactly the contract's fields, and a limitation that is null or one of its codes.
 function resultProblems(contract,result){if(!isRecord(result))return ['An operation returns named results.'];const names=Object.keys(contract.result),out=[];
  for(const k of Object.keys(result))if(!names.includes(k))out.push(`The result has ${k}, which the contract does not give.`);for(const k of names)if(!Object.hasOwn(result,k))out.push(`The result has no ${k}.`);
  if(Object.hasOwn(result,'limitation')&&result.limitation!==null&&!Object.hasOwn(contract.limitations,result.limitation))out.push(`The result's limitation ${result.limitation} is not one of the contract's.`);
  return out;}
 return {operations,parameterKey,executionInputs,definitionProblems,problems,parameters,values,executionProblems,resultProblems};
})();
if(typeof module!=='undefined')module.exports=TransitionOperationContract;
