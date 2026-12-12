/* Portable saved head parameters. No tutorial or visibility state. */
const HeadProfile=(()=>{
 const key='motionlab.artist.head.v1',limits={eyeWidth:[4,6],mouth:[20,50],bulge:[0,100],jaw:[35,100],width:[75,125],height:[75,125],earOut:[0,100],earHeight:[-20,20],jawFollow:[0,100],cranialArc:[0,100],forehead:[70,155],midface:[45,140],lowerFace:[45,140],faceWidth:[75,110],eyeOpening:[60,180],noseWidth:[50,150],mouthWidth:[50,140]};
 // Explicit starting hypotheses, not measured age categories. Reset region fields per study.
 for(const [key,[,lo,hi]] of Object.entries(FaceContour.controls))limits[key]=[lo,hi];
 for(const [key,[,lo,hi]] of Object.entries(FacialFeatures.controls))limits[key]=[lo,hi];
 const base={forehead:100,midface:100,lowerFace:100,faceWidth:100,eyeOpening:100,noseWidth:100,mouthWidth:100};
 const studies={
 adult:{label:'Original adult basis',patch:{...base,width:100,height:100,jaw:70,bulge:50,eyeY:'exact',eyeWidth:4.5,mouth:100/3}},
 chibi:{label:'Round chibi',patch:{...base,width:120,height:100,jaw:95,bulge:85,forehead:135,midface:65,lowerFace:55,faceWidth:105,eyeY:'.25',eyeWidth:4,eyeOpening:165,noseWidth:55,mouthWidth:65,mouth:40}},
 baby:{label:'Rounded infant study',patch:{...base,width:110,height:100,jaw:95,bulge:85,forehead:145,midface:65,lowerFace:65,faceWidth:90,eyeY:'.25',eyeWidth:4.4,eyeOpening:125,noseWidth:75,mouthWidth:75,mouth:40}},
 child:{label:'Child shape study',patch:{...base,width:105,height:100,jaw:85,bulge:70,forehead:120,midface:85,lowerFace:80,faceWidth:95,eyeY:'.333333333',eyeWidth:4.5,eyeOpening:115,noseWidth:85,mouthWidth:90,mouth:35}},
 anime:{label:'Anime shape study',patch:{...base,width:110,height:100,jaw:55,bulge:65,forehead:110,midface:80,lowerFace:85,faceWidth:95,eyeY:'.333333333',eyeWidth:4,eyeOpening:150,noseWidth:60,mouthWidth:85,mouth:35}}
 };
 function normalize(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid head profile');const {ear,fine,...p}=HeadGeometry.defaults;for(const k of Object.keys(p)){if(!(k in raw))continue;const v=raw[k];if(limits[k]){if(typeof v!=='number'||!Number.isFinite(v)||v<limits[k][0]||v>limits[k][1])throw Error('Invalid '+k);}else if(k==='featureMode'){if(!['original','detailed'].includes(v))throw Error('Invalid '+k);}else if(k==='contourMode'){if(!['original','stations'].includes(v))throw Error('Invalid '+k);}else if(!(['upper','middle','lower'].includes(k)?['1','2','3','4']:['exact','.25','.333333333','.5']).includes(v))throw Error('Invalid '+k);p[k]=v;}return p;}
 function encode(p){return JSON.stringify({schema:'motionlab.head-profile',version:1,head:normalize(p)},null,2);}
 function decode(text){const v=JSON.parse(text);if(v.schema!=='motionlab.head-profile'||v.version!==1)throw Error('Unsupported profile');return normalize(v.head);}
 function load(){try{const t=localStorage.getItem(key);return t?decode(t):null;}catch{return null;}}
 function save(p){try{localStorage.setItem(key,encode(p));return true;}catch{return false;}}
 function download(p){const url=URL.createObjectURL(new Blob([encode(p)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='motionlab-head-profile.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 // One authoritative in-memory profile for all mounted lessons. Storage is best effort only.
 function createStore(initial=load()||HeadGeometry.defaults,persist=save){
   let current=normalize(initial),saved=false;const listeners=new Set();
   function update(patch){const next=normalize({...current,...patch});if(JSON.stringify(next)===JSON.stringify(current))return current;current=next;saved=persist(current);for(const listener of listeners)listener({...current},saved);return current;}
   return {get:()=>({...current}),update,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},saved:()=>saved};
 }
 return {normalize,encode,decode,load,save,download,createStore,studies};
})();
