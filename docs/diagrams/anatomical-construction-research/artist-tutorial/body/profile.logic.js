/* Body-only parameter persistence and portable whole-character profiles.
   Version 2 stores whole-body proportional height with an optional leg share.
   Version 1 profiles (browser storage and character files) are migrated once, from their resolved geometry, so a saved character keeps its appearance. */
const BodyProfile=(()=>{
 const key='motionlab.artist.body.v2',legacyKey='motionlab.artist.body.v1',headKeys=Object.keys(BodyHeadProxies);
 function normalize(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid body profile');const p={basis:raw.basis??BodyGeometry.defaults.basis};if(!BodyProportions.ids.includes(p.basis))throw Error('Invalid basis');for(const [k,v] of Object.entries(BodyGeometry.defaults)){if(headKeys.includes(k)||k==='basis')continue;const n=Object.hasOwn(raw,k)?raw[k]:v;if(k==='legShare'&&n===null){p[k]=null;continue;}const [,min,max]=BodyControls[k];if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);p[k]=n;}return p;}
 // Version 1 placed the sole at the requested height and moved only the foot, except where the hip–ankle span fell below 1.6 detail units.
 // That rule is frozen here: migration reproduces the version 1 sole and crotch, then expresses them as a height and a leg share.
 function migrateLegacy(raw,head){
  const v1=normalize({basis:'original',height:6.4,...raw,legShare:null});
  if(v1.basis==='original')return v1;
  const {headTop,H}=BodyGeometry.headFrame({...BodyGeometry.defaults,...v1},head),r=BodyProportions.regions({...BodyGeometry.defaults,...v1},headTop,H);
  const foot=Math.max(headTop+v1.height*H,r.hipY+1.6*r.detail+r.footDepth),height=(foot-headTop)/H,crotch=(r.crotchY-headTop)/H;
  return normalize({...v1,height,legShare:(height-crotch)/(height-1)});
 }
 function encode(body,head){return JSON.stringify({schema:'motionlab.character-profile',version:2,body:normalize(body),head:HeadProfile.normalize(head)},null,2);}
 function decode(text){const v=JSON.parse(text);if(v.schema!=='motionlab.character-profile'||![1,2].includes(v.version))throw Error('Unsupported character profile');const head=HeadProfile.normalize(v.head);return {body:v.version===1?migrateLegacy(v.body,head):normalize(v.body),head};}
 function read(k){const raw=JSON.parse(localStorage.getItem(k));return raw??null;}
 function load(head){try{const raw=read(key);if(raw)return normalize(raw);}catch{}try{const raw=read(legacyKey);if(raw)return migrateLegacy(raw,HeadProfile.normalize(head));}catch{}return normalize({});}
 function save(p){try{localStorage.setItem(key,JSON.stringify(normalize(p)));return true;}catch{return false;}}
 function download(body,head){const url=URL.createObjectURL(new Blob([encode(body,head)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='motionlab-character-profile.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return {normalize,migrateLegacy,encode,decode,load,save,download};
})();
