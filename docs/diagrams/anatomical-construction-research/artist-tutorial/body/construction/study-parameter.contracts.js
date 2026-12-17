/* Study parameter contract (#51): the one shape a construction study's research input is defined by, and what is derived from it.
 * A parameter definition is {key, default, domain, control}:
 *   key      the input's name in the study, unique within it;
 *   default  its value when the study is opened;
 *   domain   where the input is mathematically valid, one of the domain kinds below;
 *   control  its presentation: {label, min, max, step}, the slider's range, which is a viewing choice and never validity.
 * From an ordered list of definitions the contract derives the study's defaults, its validation and its panel controls, so an
 * input is defined once. It depends on nothing and knows no study. Study inputs are view state, not character parameters.
 * The definitions are enforced, not only described: `define` refuses a list with any structural problem where it is declared. A
 * control's range must be finite and lie inside the domain; the domain may be wider, and values beyond the range stay valid. */
const StudyParameterContract=(()=>{
 // Domain kinds. A value outside its domain is refused with the kind's wording; a kind that is not about sign first requires a
 // finite number.
 const domainKinds={
  positive:{accepts:v=>Number.isFinite(v)&&v>0,refusal:'must be a positive number.'},
  unitInterval:{finiteFirst:true,accepts:v=>v>=0&&v<=1,refusal:'must be between 0 and 1.'},
  nonNegative:{finiteFirst:true,accepts:v=>v>=0,refusal:'must not be negative.'}};
 const kindOf=d=>{const k=domainKinds[d.domain?.kind];if(!k)throw Error(`Study input ${d.key} has no known domain.`);return k;};
 // Why a value is outside a domain, as a predicate ('must not be negative.'), or null when it is inside. This is the one rule
 // for each domain kind: study validation and an operation's execution boundary both use it.
 function domainRefusal(domain,v){const k=domainKinds[domain?.kind];if(!k)throw Error(`No domain kind ${domain?.kind}.`);if(k.finiteFirst&&!Number.isFinite(v))return 'must be a finite number.';return k.accepts(v)?null:k.refusal;}
 // Why a value is outside a definition's domain, or null when it is inside.
 function refusal(d,v){kindOf(d);const why=domainRefusal(d.domain,v);return why&&`Study input ${d.key} ${why}`;}
 const defaults=defs=>Object.fromEntries(defs.map(d=>[d.key,d.default]));
 // The study's values: each defined input, supplied or its default, in definition order, checked in that order. An input the
 // study does not define is not read, so it is left out rather than carried unvalidated.
 function resolve(defs,supplied={}){const values=Object.fromEntries(defs.map(d=>[d.key,Object.hasOwn(supplied,d.key)?supplied[d.key]:d.default]));for(const d of defs){const why=refusal(d,values[d.key]);if(why)throw Error(why);}return values;}
 // Studies hosted together. A definition (the same object) that more than one of them lists describes one construction, so it
 // holds one value: the value supplied for it, the same wherever it is supplied, or its default where none is. Each entry is
 // {id, parameters, supplied}; the result is each entry's supplied values with every shared input set to its one value. Different
 // supplied values for one shared input are refused, naming the studies and their values. A study evaluated on its own is not
 // hosted, and keeps whatever it is given.
 function host(entries){const users=new Map();for(const e of entries)for(const d of e.parameters){if(!users.has(d))users.set(d,[]);users.get(d).push(e);}
  const shared=new Map();for(const [d,list] of users){if(list.length<2)continue;const given=list.filter(e=>Object.hasOwn(e.supplied||{},d.key)),values=[...new Set(given.map(e=>e.supplied[d.key]))];
   if(values.length>1)throw Error(`Study input ${d.key} is shared by ${list.map(e=>e.id).join(' and ')}, which were given different values (${given.map(e=>`${e.id} ${e.supplied[d.key]}`).join(', ')}).`);
   shared.set(d,values.length?values[0]:d.default);}
  return entries.map(e=>({...(e.supplied||{}),...Object.fromEntries(e.parameters.filter(d=>shared.has(d)).map(d=>[d.key,shared.get(d)]))}));}
 // The panel's controls, keyed by input: [label, min, max, step].
 const controls=defs=>Object.fromEntries(defs.map(d=>[d.key,[d.control.label,d.control.min,d.control.max,d.control.step]]));

 // What a definition may hold. Every field is required, and a field outside these lists is refused rather than ignored.
 const fields={definition:['key','default','domain','control'],domain:['kind'],presentation:['min','max','step'],control:['label','min','max','step']};
 const isRecord=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const unknownFields=(x,allowed,what)=>isRecord(x)?Object.keys(x).filter(k=>!allowed.includes(k)).map(k=>`${what} has an unknown field ${k}.`):[];
 // Problems of a domain: it names one known kind and nothing else.
 const domainProblems=(what,domain)=>!isRecord(domain)?[`${what} has no domain.`]:[...unknownFields(domain,fields.domain,`${what}'s domain`),...(Object.hasOwn(domainKinds,domain.kind)?[]:[`${what} has no known domain.`])];
 // Problems of a presentation range {min, max, step} (a control adds its label): finite bounds and step, a step that fits the
 // range, and a range inside the domain, so every value the slider shows is valid. The domain may be wider than the range; it is
 // never narrower. Each domain kind is an interval, so its ends decide.
 function presentationProblems(what,domain,range,allowed=fields.presentation){if(!isRecord(range))return [`${what} has no presentation range.`];
  const out=unknownFields(range,allowed,`${what}'s presentation`);for(const k of allowed.filter(k=>k!=='label'))if(!Object.hasOwn(range,k))out.push(`${what}'s presentation has no ${k}.`);
  const {min,max,step}=range;if(![min,max,step].every(Number.isFinite)){out.push(`${what}'s presentation needs finite min, max and step.`);return out;}
  if(!(min<max))out.push(`${what}'s presentation needs min below max.`);else if(!(step>0&&step<=max-min))out.push(`${what}'s presentation needs a step above 0 that fits its range.`);
  if(isRecord(domain)&&Object.hasOwn(domainKinds,domain.kind))for(const v of [min,max])if(!domainKinds[domain.kind].accepts(v))out.push(`${what}'s presentation shows ${v}, outside its ${domain.kind} domain.`);
  return out;}
 // Structural problems in a list of definitions: unknown or missing fields, empty or duplicate keys, unknown domains, defaults
 // outside their domain or their control's range, and controls that are incomplete, not finite or outside the domain.
 function problems(defs){if(!Array.isArray(defs))return ['Study inputs must be an ordered list of definitions.'];const out=[],seen=new Set();
  for(const d of defs){if(!isRecord(d)){out.push('A study input definition must be an object.');continue;}const what=`Study input ${d.key}`;
   if(!(typeof d.key==='string'&&d.key))out.push('A study input needs a non-empty key.');else if(seen.has(d.key))out.push(`${what} is defined twice.`);seen.add(d.key);
   out.push(...unknownFields(d,fields.definition,what));for(const k of fields.definition)if(!Object.hasOwn(d,k))out.push(`${what} has no ${k}.`);
   const domainOut=domainProblems(what,d.domain);out.push(...domainOut);if(domainOut.length)continue;
   const why=refusal(d,d.default);if(why)out.push(`Default: ${why}`);
   const c=d.control;if(!isRecord(c)||!(typeof c.label==='string'&&c.label)){out.push(`${what} has no complete control.`);if(!isRecord(c))continue;}
   const shown=presentationProblems(what,d.domain,c,fields.control);out.push(...shown);
   if(!why&&!shown.length&&!(d.default>=c.min&&d.default<=c.max))out.push(`${what}'s default ${d.default} is outside its control's range, so the panel cannot show it.`);}
  return out;}
 // Definitions in force: a list with any problem is refused where it is defined, so no study runs on an unenforced definition.
 function define(defs){const out=problems(defs);if(out.length)throw Error(out.join(' '));return defs;}
 return {domainKinds:Object.keys(domainKinds),domainRefusal,defaults,refusal,resolve,host,controls,problems,domainProblems,presentationProblems,define};
})();
if(typeof module!=='undefined')module.exports=StudyParameterContract;
