/* Study parameter contract (#51): the one shape a construction study's research input is defined by, and what is derived from it.
 * A parameter definition is {key, default, domain, control}:
 *   key      the input's name in the study, unique within it;
 *   default  its value when the study is opened;
 *   domain   where the input is mathematically valid, one of the domain kinds below;
 *   control  its presentation: {label, min, max, step}, the slider's range, which is a viewing choice and never validity.
 * From an ordered list of definitions the contract derives the study's defaults, its validation and its panel controls, so an
 * input is defined once. It depends on nothing and knows no study. Study inputs are view state, not character parameters. */
const StudyParameterContract=(()=>{
 // Domain kinds. A value outside its domain is refused with the kind's wording; a kind that is not about sign first requires a
 // finite number.
 const domainKinds={
  positive:{accepts:v=>Number.isFinite(v)&&v>0,refusal:'must be a positive number.'},
  unitInterval:{finiteFirst:true,accepts:v=>v>=0&&v<=1,refusal:'must be between 0 and 1.'},
  nonNegative:{finiteFirst:true,accepts:v=>v>=0,refusal:'must not be negative.'}};
 const kindOf=d=>{const k=domainKinds[d.domain?.kind];if(!k)throw Error(`Study input ${d.key} has no known domain.`);return k;};
 // Why a value is outside a definition's domain, or null when it is inside.
 function refusal(d,v){const k=kindOf(d);if(k.finiteFirst&&!Number.isFinite(v))return `Study input ${d.key} must be a finite number.`;return k.accepts(v)?null:`Study input ${d.key} ${k.refusal}`;}
 const defaults=defs=>Object.fromEntries(defs.map(d=>[d.key,d.default]));
 // The study's values: each defined input, supplied or its default, in definition order, checked in that order. An input the
 // study does not define is not read, so it is left out rather than carried unvalidated.
 function resolve(defs,supplied={}){const values=Object.fromEntries(defs.map(d=>[d.key,Object.hasOwn(supplied,d.key)?supplied[d.key]:d.default]));for(const d of defs){const why=refusal(d,values[d.key]);if(why)throw Error(why);}return values;}
 // The panel's controls, keyed by input: [label, min, max, step].
 const controls=defs=>Object.fromEntries(defs.map(d=>[d.key,[d.control.label,d.control.min,d.control.max,d.control.step]]));
 // Structural problems in a list of definitions: duplicate keys, unknown domains, defaults outside their domain, missing controls.
 function problems(defs){const out=[],seen=new Set();for(const d of defs){if(seen.has(d.key))out.push(`Study input ${d.key} is defined twice.`);seen.add(d.key);if(!domainKinds[d.domain?.kind]){out.push(`Study input ${d.key} has no known domain.`);continue;}const why=refusal(d,d.default);if(why)out.push(`Default: ${why}`);const c=d.control;if(!(c&&typeof c.label==='string'&&c.min<c.max&&c.step>0))out.push(`Study input ${d.key} has no complete control.`);}return out;}
 return {domainKinds:Object.keys(domainKinds),defaults,refusal,resolve,controls,problems};
})();
if(typeof module!=='undefined')module.exports=StudyParameterContract;
