/* Body-only parameter persistence and portable whole-character profiles. */
const BodyProfile=(()=>{
 const key='motionlab.artist.body.v1',headKeys=['headWidth','headHeight','headJaw','headCurvature'];
 function normalize(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid body profile');const p={basis:raw.basis??BodyGeometry.defaults.basis};if(!BodyProportions.ids.includes(p.basis))throw Error('Invalid basis');for(const [k,v] of Object.entries(BodyGeometry.defaults)){if(headKeys.includes(k)||k==='basis')continue;const n=Object.hasOwn(raw,k)?raw[k]:v;const [,min,max]=BodyControls[k];if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);p[k]=n;}return p;}
 function encode(body,head){return JSON.stringify({schema:'motionlab.character-profile',version:1,body:normalize(body),head:HeadProfile.normalize(head)},null,2);}
 function decode(text){const v=JSON.parse(text);if(v.schema!=='motionlab.character-profile'||v.version!==1)throw Error('Unsupported character profile');return {body:normalize({basis:'original',height:6.4,...v.body}),head:HeadProfile.normalize(v.head)};}
 function load(){try{const raw=JSON.parse(localStorage.getItem(key));return raw?normalize({basis:'original',height:6.4,...raw}):normalize({});}catch{return normalize({});}}
 function save(p){try{localStorage.setItem(key,JSON.stringify(normalize(p)));return true;}catch{return false;}}
 function download(body,head){const url=URL.createObjectURL(new Blob([encode(body,head)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='motionlab-character-profile.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return {normalize,encode,decode,load,save,download};
})();
