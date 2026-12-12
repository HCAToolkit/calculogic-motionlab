/* Shared display-only viewport and sticky drawing area; no anatomical state. */
const DiagramView=(()=>{
 const nominal=svg=>svg.getAttribute('viewBox').trim().split(/\s+/).map(Number);
 function bounds(svg,{excludeBackground=false,pad=.06}={}){
  const fallback=nominal(svg);if(!svg.getScreenCTM())return fallback;
  const inv=svg.getScreenCTM().inverse(),points=[];
  for(const el of svg.children){if(['title','desc','defs'].includes(el.localName)||(excludeBackground&&el.localName==='rect'))continue;
   if(!el.getBBox||!el.getScreenCTM())continue;const b=el.getBBox();if(!b.width&&!b.height)continue;const m=inv.multiply(el.getScreenCTM());
   for(const x of [b.x,b.x+b.width])for(const y of [b.y,b.y+b.height])points.push(new DOMPoint(x,y).matrixTransform(m));}
  if(!points.length)return fallback;const xs=points.map(p=>p.x),ys=points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y,margin=Math.max(w,h)*pad;
  return [x-margin,y-margin,w+2*margin,h+2*margin];
 }
 function apply(svg,box,zoom=1){const [x,y,w,h]=box;svg.setAttribute('viewBox',[x+w*(1-1/zoom)/2,y+h*(1-1/zoom)/2,w/zoom,h/zoom].join(' '));}
 function stage(root,firstAfter){const panel=root.querySelector('.view'),stop=root.getElementById(firstAfter),wrapper=document.createElement('div');wrapper.className='diagram-stage';while(panel.firstElementChild!==stop)wrapper.append(panel.firstElementChild);panel.prepend(wrapper);}
 return {nominal,bounds,apply,stage};
})();
