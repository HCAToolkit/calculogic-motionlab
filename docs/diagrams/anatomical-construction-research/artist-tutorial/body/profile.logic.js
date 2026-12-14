/* Body-only parameter persistence and portable whole-character profiles.
   Version 3 stores the body's own unit (bodyScale), an optional head lock (headRef) and, for migrated characters, detailReference (see BodyProportions.detailUnit). Version 2 added whole-body height with an optional leg share.
   Older profiles (browser storage and character files) are migrated once, version by version, from their resolved geometry, so a saved character keeps its proportions. */
const BodyProfile=(()=>{
 const key='motionlab.artist.body.v3',olderKeys=[['motionlab.artist.body.v2',2],['motionlab.artist.body.v1',1]],headKeys=Object.keys(BodyHeadProxies);
 // A slider's range is the everyday adjustment range, not the valid domain (#47). The body unit is valid at any positive size: the lock and
 // unlocking reach values beyond its slider, and a saved character keeps them. headRef and detailReference are stored state with no slider.
 const positive=['bodyScale','headRef','detailReference'];
 function normalize(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid body profile');const p={basis:raw.basis??BodyGeometry.defaults.basis};if(!BodyProportions.ids.includes(p.basis))throw Error('Invalid basis');for(const [k,v] of Object.entries(BodyGeometry.defaults)){if(headKeys.includes(k)||k==='basis')continue;const n=Object.hasOwn(raw,k)?raw[k]:v;if(['legShare','headRef','detailReference'].includes(k)&&n===null){p[k]=null;continue;}if(positive.includes(k)){if(typeof n!=='number'||!Number.isFinite(n)||n<=0)throw Error('Invalid '+k);p[k]=n;continue;}const [,min,max]=BodyControls[k];if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);p[k]=n;}return p;}
 // Version 1 placed the sole at the requested height and moved only the foot, except where the hip–ankle span fell below 1.6 detail units.
 // That rule is frozen here. Migration reproduces the version 1 sole and the character's own upper body, then expresses them in the basis
 // frame (see BodyProportions.dimensions): an upper-body scale of exactly 1 and the version 1 leg length. Regional adjustments stay their own.
 function fromVersion1(raw,head){
  const v1=normalize({basis:'original',height:6.4,...raw,legShare:null,bodyScale:1,headRef:null,detailReference:null});
  if(v1.basis==='original')return v1;
  const p={...BodyGeometry.defaults,...v1},{headTop,H}=BodyGeometry.headFrame(p,head),r=BodyProportions.regions(p,headTop,H),basis=BodyProportions.regions({...p,...BodyProportions.regionalNeutral},headTop,H);
  const foot=Math.max(headTop+v1.height*H,r.hipY+1.6*r.detail+r.footDepth),upper=(basis.crotchY-r.chin)/H,legs=(foot-r.crotchY)/H;
  return normalize({...v1,height:1+upper+legs,legShare:legs/(upper+legs)});
 }
 // Version 2 measured the body in the actual head height, so every head change rescaled the body. Migration keeps the body at its current size
 // in its own unit, bodyScale = actual head height / default head height, unlocked: from then on a head change leaves the body as it is.
 // Version 2 drew its detail lengths at a fixed size; the same ratio is stored as detailReference, so they stay as saved (BodyProportions.detailUnit).
 function fromVersion2(raw,head){
  const v2=normalize({...raw,bodyScale:1,headRef:null,detailReference:null});
  if(v2.basis==='original')return v2;
  const b=BodyGeometry.headFrame({...BodyGeometry.defaults,...v2},head).H/BodyGeometry.H;
  return normalize({...v2,bodyScale:b,detailReference:b===1?null:b});
 }
 function migrate(version,raw,head){return version===1?fromVersion2(fromVersion1(raw,head),head):version===2?fromVersion2(raw,head):normalize(raw);}
 const migrateLegacy=(raw,head)=>migrate(1,raw,head);
 function encode(body,head){return JSON.stringify({schema:'motionlab.character-profile',version:3,body:normalize(body),head:HeadProfile.normalize(head)},null,2);}
 function decode(text){const v=JSON.parse(text);if(v.schema!=='motionlab.character-profile'||![1,2,3].includes(v.version))throw Error('Unsupported character profile');const head=HeadProfile.normalize(v.head);return {body:migrate(v.version,v.body,head),head};}
 // An older entry is migrated once: the result is saved under the current key at once, so a later head change cannot re-derive it. Older entries are kept as they were.
 function read(k){const raw=JSON.parse(localStorage.getItem(k));return raw??null;}
 function load(head){try{const raw=read(key);if(raw)return normalize(raw);}catch{}for(const [k,version] of olderKeys){try{const raw=read(k);if(raw){const p=migrate(version,raw,HeadProfile.normalize(head));save(p);return p;}}catch{}}return normalize({});}
 function save(p){try{localStorage.setItem(key,JSON.stringify(normalize(p)));return true;}catch{return false;}}
 function download(body,head){const url=URL.createObjectURL(new Blob([encode(body,head)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='motionlab-character-profile.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return {normalize,migrate,migrateLegacy,encode,decode,load,save,download};
})();
