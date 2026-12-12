/* Research-only browser composition and interactions. No camera access or persistence. */
(() => {
  const G=ResearchGeometry,F=ResearchFigures;
  const root=document.querySelector('#gallery');
  const el=(tag,cls,text)=>{let e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  for(const item of ResearchCatalog){
    const defaults=Object.fromEntries(item.controls.map(c=>[c.key,c.value]));let state={...defaults};
    const section=el('section','panel');section.id=item.id;
    const title=el('h2','',item.title);section.append(title,el('p','description',item.description));
    const layout=el('div','panel-layout'), view=el('div','figure'), controls=el('div','controls');layout.append(view,controls);section.append(layout);
    const inputs=new Map();
    function sync(){for(const c of item.controls){const {input,output}=inputs.get(c.key);if(c.type==='checkbox')input.checked=state[c.key];else{input.value=state[c.key];output.textContent=String(state[c.key]);}}}
    function render(){view.innerHTML=item.flow?F.flows[item.renderer]():F.diagrams[item.renderer](state);}
    for(const c of item.controls){const wrapper=el('label','control '+c.type), input=el('input');input.type=c.type;input.id=`${item.id}-${c.key}`;const name=el('span','control-name',c.label),output=el('output');output.htmlFor=input.id;if(c.type==='range'){input.min=c.min;input.max=c.max;input.step=c.step;wrapper.append(name,output,input);}else wrapper.append(input,name);inputs.set(c.key,{input,output});input.addEventListener('input',()=>{state[c.key]=c.type==='checkbox'?input.checked:Number(input.value);sync();render();});controls.append(wrapper);}
    const buttons=el('div','buttons');if(item.controls.length){const reset=el('button','','Reset');reset.type='button';reset.addEventListener('click',()=>{state={...defaults};sync();render();});buttons.append(reset);}
    const save=el('button','','Save SVG');save.type='button';save.addEventListener('click',()=>{const blob=new Blob([view.querySelector('svg').outerHTML],{type:'image/svg+xml'});const url=URL.createObjectURL(blob);const a=el('a');a.href=url;a.download=item.id+'.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});buttons.append(save);controls.append(buttons);
    // The synthetic ellipsoid is known, so a projected point can be matched to a visible local surface point.
    // This is deliberately not presented as an inverse solution for an unknown real webcam surface.
    if(item.renderer==='calibration'){
      let dragging=false;
      const move=e=>{const svg=view.querySelector('svg'),ctm=svg.getScreenCTM();if(!ctm)return;const m=new DOMPoint(e.clientX,e.clientY).matrixTransform(ctm.inverse());let best=Infinity,bestLon=state.longitude,bestLat=state.latitude;const rot=p=>G.rotate(p,state.yaw,state.pitch,0),d=state.perspective?4:0;
        for(let lon=-85;lon<=85;lon+=2)for(let lat=-60;lat<=60;lat+=2){const v=G.surfacePoint(G.rad(lon),G.rad(lat),[.85,1,.78]),p=rot(v.p);if(!G.isVisible(p,rot(v.n),d))continue;let q=G.project(p,255,210,135,d),score=(q[0]-m.x)**2+(q[1]-m.y)**2;if(score<best){best=score;bestLon=lon;bestLat=lat;}}
        state.longitude=bestLon;state.latitude=bestLat;sync();render();};
      view.addEventListener('pointerdown',e=>{if(e.target.matches('[data-drag-zone]')){dragging=true;view.setPointerCapture(e.pointerId);e.preventDefault();}});
      view.addEventListener('pointermove',e=>{if(dragging)move(e);});
      for(const event of ['pointerup','pointercancel','lostpointercapture'])view.addEventListener(event,()=>{dragging=false;});
    }
    if(!item.controls.length)layout.classList.add('static');sync();render();root.append(section);
    const nav=el('a','',item.title);nav.href='#'+item.id;document.querySelector('#contents').append(nav);
  }
})();
