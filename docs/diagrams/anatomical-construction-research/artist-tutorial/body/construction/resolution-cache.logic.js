/* A small cache of resolved constructions (#51), so a visibility change (an overlap order, a hypothesis, layers) reuses a
 * resolution instead of rebuilding it. It owns only reuse: the caller owns the key, and a key must hold every input the
 * resolution reads. The `size` most recently built entries are kept; a hit does not refresh an entry. */
const ResolutionCache=(()=>{
 function cache(size){const entries=[];return (key,make)=>{const hit=entries.find(e=>e.key===key);if(hit)return hit.value;const value=make();entries.unshift({key,value});entries.length=Math.min(entries.length,size);return value;};}
 return {cache};
})();
if(typeof module!=='undefined')module.exports=ResolutionCache;
