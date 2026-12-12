/* SVG presentation of resolved features. Guides and stages do not alter the profile. */
const FeatureFigures=(()=>{
 const k='#253646',t='#13858a',b='#456bd0',g='#b68b39',r='#d34a44';
 const path=(d,c=k,w=1.15,extra='')=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
 const line=(x1,y1,x2,y2,c=b)=>path(`M${x1} ${y1} L${x2} ${y2}`,c,.7,'stroke-dasharray="3 2"');
 const ellipse=(x,y,rx,ry,c=t,fill='none')=>`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${c}" stroke-width=".85"/>`;
 const dot=(x,y)=>ellipse(x,y,1.4,1.4,g,g);
 function eyes(e,stage=4,guides=false){return [-1,1].map(sign=>{
 const {w,upper:u,lower:l,tilt,iris,pupil,browGap,browArch}=e,h=w/2,outer=-tilt/2,inner=tilt/2;
 const d=`M${-h} ${inner} C${-h*.5} ${inner-2*u} ${h*.5} ${outer-2*u} ${h} ${outer} C${h*.5} ${outer+2*l} ${-h*.5} ${inner+2*l} ${-h} ${inner} Z`;
 const id=`feature-iris-${sign<0?'l':'r'}`;
 const guide=guides?`<rect x="${-h}" y="${-h}" width="${w}" height="${w}" fill="none" stroke="${b}" stroke-width=".65"/>`+ellipse(0,0,h,h)+line(-h,inner,h,outer)+line(0,-h,0,h)+line(-h,-h/3,h,-h/3)+line(-h,h/3,h,h/3)+dot(-h,inner)+dot(h,outer):'';
 const brow=path(`M${-h*.93} ${-u-browGap+inner} Q0 ${-u-browGap-browArch} ${h*.93} ${-u-browGap+outer}`,k,1.4);
 return `<g data-feature="eye" transform="translate(${sign*e.cx} ${e.cy}) scale(${sign} 1)">${guide}${stage>=2?path(d,k,1.35):''}${stage>=3?`<defs><clipPath id="${id}"><path d="${d}"/></clipPath></defs><g clip-path="url(#${id})">${ellipse(0,0,iris,iris,k)}${ellipse(0,0,iris*pupil,iris*pupil,k,k)}</g>`:''}${stage>=4?brow+path(`M${-h*.85} ${inner-u*.48} Q0 ${-u*1.9} ${h*.85} ${outer-u*.48}`,k,.65):''}</g>`;
 }).join('');}
 function nose(n,stage=4,guides=false){const {span:s,tip,tipH:h,base:y,bridge,start,nostril:q,wing}=n,half=s/2,cy=y-h*.43,side=half-q*.7;
 const guide=guides?line(0,start-4,0,y+h)+line(-half,y,half,y,g)+ellipse(0,cy,tip/2,h/2)+[-1,1].map(a=>ellipse(a*side,y-h*.18,Math.max(q*.75,.1),h*.37)+dot(a*half,y)).join(''):'';
 const bridgePath=path(`M${-bridge*.45} ${start} C${-bridge*.28} ${start+(cy-start)*.36} ${-bridge*.65} ${cy-h*.65} ${-tip*.32} ${cy-h*.25}`,k,1.15)+path(`M${bridge*.35} ${start+(cy-start)*.45} Q${bridge*.58} ${cy-h*.65} ${tip*.30} ${cy-h*.25}`,k,.65);
 const base=path(`M${-half} ${y-h*.14} Q${-half-h*.12*wing} ${y-h*.7*wing} ${-tip*.36} ${cy-h*.1} M${half} ${y-h*.14} Q${half+h*.12*wing} ${y-h*.7*wing} ${tip*.36} ${cy-h*.1} M${-tip*.5} ${cy} Q0 ${y+h*.24} ${tip*.5} ${cy}`,k,1.1);
 const nostrils=[-1,1].map(a=>path(`M${a*(side+q*.45)} ${y-h*.13} Q${a*side} ${y-h*.39} ${a*(side-q*.55)} ${y-h*.08}`,k,1.55)).join('');
 return `<g data-feature="nose">${guide}${stage>=2?bridgePath:''}${stage>=3?base+nostrils:''}${stage>=4?path(`M0 ${y+h*.22} v${h*.23}`,k,.65):''}</g>`;}
 function mouth(m,v,stage=4,guides=false){const {w,y,upper:u,lower:l,bow,corner,open,dip,dipY}=m,h=w/2,ey=y-corner;
 const seam=`M${-h} ${ey} Q${-h*.48} ${y+u*.12} 0 ${y} Q${h*.48} ${y+u*.12} ${h} ${ey}`;
 const upper=`M${-h} ${ey} C${-h*.75} ${y-u*.4} ${-h*.32} ${y-u*1.25} ${-h*.20} ${y-u} Q${-h*.08} ${y-u} 0 ${y-u*(1-bow)} Q${h*.08} ${y-u} ${h*.20} ${y-u} C${h*.32} ${y-u*1.25} ${h*.75} ${y-u*.4} ${h} ${ey}`;
 const lower=`M${-h} ${ey} Q${-h*.5} ${y+l+open} 0 ${y+l+open} Q${h*.5} ${y+l+open} ${h} ${ey}`;
 const gap=`${seam} Q${h*.5} ${y+open} 0 ${y+open} Q${-h*.5} ${y+open} ${-h} ${ey} Z`;
 const guide=guides?ellipse(0,v.nose+v.lower/2,v.halfWidth/2,v.lower/2)+[1,2].map(i=>line(-v.halfWidth*.5,v.nose+v.lower*i/3,v.halfWidth*.5,v.nose+v.lower*i/3,i===1?r:g)).join('')+line(-h,y,h,y,g)+dot(-h,ey)+dot(h,ey):'';
 return `<g data-feature="mouth">${guide}${stage>=2?path(seam,k,1.4):''}${stage>=3?(open?`<path d="${gap}" fill="${k}"/>`:'')+path(upper,k,1.15)+path(lower,k,1.15):''}${stage>=4&&dip>0?path(`M${-w*.2} ${dipY} Q0 ${dipY-dip} ${w*.2} ${dipY}`,k,.8):''}</g>`;}
 function earPaths(profile,a,R,E,q){const e=FacialFeatures.ear(profile,a,R),p=v=>E(q,...v),curve=(v)=>`M${p(v[0])} Q${p(v[1])} ${p(v[2])}`;return {shape:`M${p(e.start)} C${p(e.c1)} ${p(e.c2)} ${p(e.mid)} Q${p(e.c3)} ${p(e.end)} Q${p(e.c4)} ${p(e.start)} Z`,detail:curve(e.helix),extra: e.detail>0?path(curve(e.concha),k,.8,`opacity="${e.detail}"`)+path(curve(e.lobe),k,.75,`opacity="${e.detail}"`):''};}
 function face(s,v){const m=FacialFeatures.resolve(s,v);return eyes(m.eye)+nose(m.nose)+mouth(m.mouth,v);}
 function study(s,region,stage,guides){const model=HeadGeometry.build(s),v=model.region,m=FacialFeatures.resolve(s,v),a=HeadGeometry.a,R=HeadGeometry.R;let content='';
 if(region==='eyes')content=eyes(m.eye,stage,guides)+(guides?line(-v.halfWidth,v.brow,v.halfWidth,v.brow,g)+line(0,v.brow-5,0,v.eye+m.eye.w*.6,g):'');
 if(region==='nose')content=nose(m.nose,stage,guides);
 if(region==='mouth')content=mouth(m.mouth,v,stage,guides);
 if(region==='ears'){const shift=(R-a)*(s.earOut/100-.5),dy=a*s.earHeight/100,E=(q,x,y)=>`${v.x(q*(x+shift))+q*(model.contour?.earOffset||0)} ${v.y(y+dy)}`;const e=earPaths(s,a,R,E,1),ear=FacialFeatures.ear(s,a,R),anchor=p=>dot(...E(1,...p).split(' ').map(Number));content=(guides?path(model.outline,t,.9)+line(0,v.brow,v.halfWidth*1.8,v.brow,g)+line(0,v.nose,v.halfWidth*1.8,v.nose,g)+anchor(ear.start)+anchor(ear.end):'')+(stage>=2?path(e.shape,k,1.5):'')+(stage>=3?path(e.detail,k,1):'')+(stage>=4?e.extra:'');}
 const ex=region==='eyes'?m.eye.cx+m.eye.w*.65:region==='nose'?m.nose.span:region==='mouth'?Math.max(m.mouth.w*.7,v.halfWidth*.6):v.halfWidth*.9;
 const y1=region==='eyes'?v.eye-m.eye.w*1.25:region==='nose'?Math.min(m.nose.start,v.nose)-m.nose.span*.3:region==='mouth'?v.nose-v.lower*.1:v.brow-v.middle*.3;
 const y2=region==='eyes'?v.eye+m.eye.w*.8:region==='nose'?v.nose+m.nose.span*.65:region==='mouth'?v.chin+v.lower*.1:v.nose+v.middle*.4;
 const x=region==='ears'?v.halfWidth*.6+(model.contour?.earOffset||0): -ex;
 const width=region==='ears'?ex*1.6:2*ex;
 // Fixed local view: the guides outside this crop are intentionally clipped.
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x*model.sx} ${y1*model.sy} ${width*model.sx} ${(y2-y1)*model.sy}" role="img" aria-label="${region} construction stage ${stage}"><g transform="scale(${model.sx} ${model.sy})">${content}</g></svg>`;}
 return {face,study,earPaths};
})();
