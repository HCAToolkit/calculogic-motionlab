/* V4 SVG presentation, extracted without changing its paths. */
const HeadFigures=(()=>{
// Facial contour station guides (step 24). Stations that define the active outline are drawn as before; candidate
// stations (original contour active) are hollow and lighter, so they never read as the outline's own construction.
function stationGuides(s){const g='#b68b39',{role,stations}=HeadGeometry.stationReferences(s),candidate=role==='candidate';
 return `<g data-layer="face-stations" data-station-role="${role}">${stations.map(q=>`<path d="M${-q.x} ${q.y} L${q.x} ${q.y}" stroke="${g}" stroke-width="0.9" fill="none" stroke-dasharray="${candidate?'1.5 2.5':'3 2'}"${candidate?' opacity=".75"':''}/>`+[-1,1].map(sign=>`<ellipse cx="${sign*q.x}" cy="${q.y}" rx="2.4" ry="2.4" stroke="${g}" stroke-width="1" fill="${candidate?'none':g}" data-station="${q.name}"/>`).join('')).join('')}</g>`;}
function renderBaselineParts(s){const {R,a}=HeadGeometry;const C={magenta:'#c34593',teal:'#13858a',blue:'#456bd0',gold:'#b68b39',red:'#d34a44',ink:'#253646'};const on=n=>s.step>=n&&s.layers[n-1],m=C.magenta,t=C.teal,g=C.gold,r=C.red,b=C.blue,k=C.ink;let parts=[];const add=(n,markup)=>{if(on(n))parts.push(`<g data-layer="${n}">${markup}</g>`)};const path=(d,c=k,w=1.2,other='')=>`<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" ${other}/>`;const line=(x1,y1,x2,y2,c=k,w=1.2,other='')=>path(`M${x1} ${y1} L${x2} ${y2}`,c,w,other);const circle=(x,y,rr,c=t,w=1.6,fill='none')=>`<circle cx="${x}" cy="${y}" r="${rr}" stroke="${c}" stroke-width="${w}" fill="${fill}"/>`;const rect=(x,y,w,h,c=t,sw=1.4,fill='none')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" stroke="${c}" stroke-width="${sw}" fill="${fill}"/>`;const diamond=v=>`M0 ${-v} L${v} 0 L0 ${v} L${-v} 0 Z`;const both=fn=>[-1,1].map(fn).join('');const ey=s.eyeY==='exact'?a-R/2:a*Number(s.eyeY),ew=2*a/s.eyeWidth,my=a+a*s.mouth/100,bulge=(R-a)*s.bulge/100;
add(15,both(q=>line(q*a/2,-a,q*a/2,2*a,b,.8)));add(16,[-.75,-.25,.25,.75].map(q=>line(q*a,-a,q*a,2*a,b,.75)).join(''));
if(s.fine&&s.step>=16)parts.push(`<g data-layer="fine">${[-.875,-.625,-.375,-.125,.125,.375,.625,.875].map(q=>line(q*a,-a,q*a,2*a,b,.55,'stroke-dasharray="2 2" opacity=".5"')).join('')}</g>`);
add(17,[s.upper,s.middle,s.lower].map((d,j)=>Array.from({length:Number(d)-1},(_,i)=>line(-a,-a+j*a+(i+1)*a/Number(d),a,-a+j*a+(i+1)*a/Number(d),b,.85)).join('')).join(''));
add(1,rect(-R,-R,2*R,2*R,m));add(2,path(`M${-R} ${-R} L${R} ${R} M${R} ${-R} L${-R} ${R}`,m));add(3,path(`M${-R} 0 H${R} M0 ${-R} V${s.step>=14?2*a:R}`,m));add(4,path(diamond(R),m));add(5,path(`M${-2*R} 0 H${-R} M${R} 0 H${2*R} M0 ${-2*R} V${-R} M0 ${s.step>=14?2*a:R} V${2*R}`,m));add(6,path(diamond(2*R),m));add(7,path(diamond(1.5*R),m));// In the face-only presentation, retain only the upper cranial arc, never the arc crossing the face.
const arcAngle=Math.PI/4*(1+s.cranialArc/100),arcX=R*Math.sin(arcAngle),arcY=-R*Math.cos(arcAngle);
add(8,s.faceOnly?path(`M${-arcX} ${arcY} A${R} ${R} 0 0 1 ${arcX} ${arcY}`,t,1.6,(on(13)||s.embeddedEars)&&s.ear?'mask="url(#ear-overlap)"':''):circle(0,0,R));add(9,path(diamond(2*a),g,1.4));add(10,rect(-a,-a,2*a,2*a,r,1.5));add(11,both(q=>line(q*a,-a,q*a,a,m,2,'stroke-dasharray="4 2"')));add(12,both(q=>line(q*a,0,q*R,0,g,1.5)+circle(q*(a+(R-a)/2),0,3,g,1,g)));
const side=q=>`M${q*a} ${-a} Q${q*(a+2*bulge)} 0 ${q*a} ${a}`;
// Ear placement is anchored to the inscribed facial square, not the variable side curvature.
// At 50% horizontal placement and zero vertical offset, preserve the original 50%-curvature ear shape.
const earsVisible=(on(13)||s.embeddedEars)&&s.ear;
const earBase=(R-a)/2, earShift=(R-a)*(s.earOut/100-.5), earDy=a*s.earHeight/100;
const earX=(q,x)=>q*(x+earShift),earY=y=>y+earDy;
const originalEarShape=q=>`M${earX(q,a+earBase-4)} ${earY(0)} C${earX(q,a+earBase+17)} ${earY(-6)} ${earX(q,a+earBase+16)} ${earY(a*.35)} ${earX(q,a+earBase+7)} ${earY(a*.65)} Q${earX(q,a+earBase+3)} ${earY(a+4)} ${earX(q,a-3)} ${earY(a)} Q${earX(q,a+earBase-7)} ${earY(a*.48)} ${earX(q,a+earBase-4)} ${earY(0)} Z`;
const originalEarDetail=q=>`M${earX(q,a+earBase+4)} ${earY(9)} Q${earX(q,a+earBase+12)} ${earY(a*.22)} ${earX(q,a+earBase+3)} ${earY(a*.55)}`;
const detailedEar=q=>FeatureFigures.earPaths(s,a,R,(sign,x,y)=>`${earX(sign,x)} ${earY(y)}`,q);
const earShape=q=>s.featureMode==='detailed'?detailedEar(q).shape:originalEarShape(q);
const earDetail=q=>s.featureMode==='detailed'?detailedEar(q).detail:originalEarDetail(q);
const earMask=earsVisible?'mask="url(#ear-overlap)"':'';
if(earsVisible)parts.push(`<defs><mask id="ear-overlap" maskUnits="userSpaceOnUse" x="-225" y="-225" width="450" height="450"><rect x="-225" y="-225" width="450" height="450" fill="white"/>${both(q=>`<path d="${earShape(q)}" fill="black" stroke="black" stroke-width=".8"/>`)}</mask></defs>`);
add(13,both(q=>path(side(q),t,2,earMask)));
add(14,path(`M${-a} ${a} V${2*a} H${a} V${a} M${-a} 0 H${a} M${-a} ${a} H${a}`,r,1.5)+(!on(10)?rect(-a,-a,2*a,2*a,r,1.1):''));
add(18,rect(-a/2,0,a,a,t,s.step===18?2.5:1.2,'#13858a15'));add(19,circle(0,a/2,a/2));add(20,rect(-a/2,a,a,a,t,s.step===20?2.5:1.2,'#13858a10'));add(21,circle(0,1.5*a,a/2));add(22,[1,2].map(i=>line(-a*Math.SQRT2/3,a+i*a/3,a*Math.SQRT2/3,a+i*a/3,i===1?r:g,2.4,i===1?'':'stroke-dasharray="3 2"')+circle(0,a+i*a/3,2.2,i===1?r:g,1,i===1?r:g)).join(''));
add(23,s.featureMode==='detailed'?FeatureFigures.face(s,HeadGeometry.regions(s)):both(q=>{let x=q*a/2;return path(`M${x-ew/2} ${ey} Q${x} ${ey-ew*.39} ${x+ew/2} ${ey} Q${x} ${ey+ew*.27} ${x-ew/2} ${ey} Z`,k,1.4)+circle(x,ey,ew*.19,k,1)+circle(x,ey,ew*.075,k,.8,k)+path(`M${x-ew*.46} ${ey-ew*.46} Q${x} ${ey-ew*.66} ${x+ew*.46} ${ey-ew*.4}`,k,1.3)+(s.embeddedFeatures?'':line(x,ey,x,my,g,.8,'stroke-dasharray="3 3"'))})+path(`M${-(a-ew)/2} ${a-4} Q${-a*.13} ${a+1} 0 ${a-1} Q${a*.13} ${a+1} ${(a-ew)/2} ${a-4} M0 ${ey+4} Q${-a*.07} ${a*.65} ${-a*.13} ${a*.82}`,k,1.3)+path(`M${-a/2} ${my} Q${-a*.16} ${my-a*.15} 0 ${my-a*.08} Q${a*.16} ${my-a*.15} ${a/2} ${my} Q0 ${my+a*.23} ${-a/2} ${my} Z`,k,1.3)+path(`M${-a/2} ${my} Q${-a*.24} ${my+a*.035} 0 ${my} Q${a*.24} ${my+a*.035} ${a/2} ${my}`,r,1.8)+path(`M${-a*.2} ${a*5/3} Q0 ${a*5/3-3} ${a*.2} ${a*5/3}`,k,.9));
// Ear attachment owns the anchor. The jaw owns the local transition; the cranium and ear remain independent.
const model=HeadGeometry.build(s);
add(24,path(model.outline,k,2,earMask+` data-part="face-outline" data-hinge-x="${model.hinge.x/model.sx}" data-hinge-y="${model.hinge.y/model.sy}"`));
if(s.contourStations&&s.step>=24)parts.push(stationGuides(s));
// Draw ears last so overlapping contour lines cannot obscure the attachment.
if(earsVisible)parts.push(`<g data-layer="13" data-part="ears">${both(q=>path(earShape(q),k,1.35)+path(earDetail(q),k,.9)+(s.featureMode==='detailed'?detailedEar(q).extra:''))}</g>`);
// Labels are outside the transformed geometry. Expand the viewBox for all supported aspect ratios.
const sx=s.width/100,sy=s.height/100;let labels=on(14)?[[-a,'Hairline'],[0,'Brow'],[a,'Nose base'],[2*a,'Chin']].map(([y,n])=>`<text x="${a*sx+40}" y="${y*sy+3}" font-size="10" fill="${k}">${n}</text>`).join(''):'';
return {parts:parts.join(''),labels,sx,sy};}
// Developmental renderer consumes resolved regions. Exact primary geometry remains a reference;
// facial guides, feature forms and the outline use the varied regional coordinates.
function renderDevelopmentParts(s){
 const {R,a}=HeadGeometry,model=HeadGeometry.build(s),v=model.region,{x,y,side}=v;
 const {sx,sy}=model,C={m:'#c34593',t:'#13858a',b:'#456bd0',g:'#b68b39',r:'#d34a44',k:'#253646'};
 const {m,t,b,g,r,k}=C,on=n=>s.step>=n&&s.layers[n-1],parts=[];
 const add=(n,markup)=>{if(on(n))parts.push(`<g data-layer="${n}">${markup}</g>`)};
 const path=(d,c=k,w=1.2,extra='')=>`<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" ${extra}/>`;
 const pt=(u,w)=>`${u} ${w}`,P=(u,w)=>pt(x(u),y(w)),S=(u,w)=>side(u,w).join(' ');
 const line=(x1,y1,x2,y2,c=k,w=1.2,extra='')=>path(`M${pt(x1,y1)} L${pt(x2,y2)}`,c,w,extra);
 const ellipse=(cx,cy,rx,ry,c=t,w=1.4,fill='none')=>`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" stroke="${c}" stroke-width="${w}" fill="${fill}"/>`;
 const rect=(x,y,w,h,c=t,sw=1.4,fill='none')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" stroke="${c}" stroke-width="${sw}" fill="${fill}"/>`;
 const both=fn=>[-1,1].map(fn).join('');
 // Retain all original exact scaffolding as the construction basis, not as adjusted facial boundaries.
 const original=renderBaselineParts({...s,ear:false,embeddedEars:false,fine:false,contourStations:false,layers:s.layers.map((l,i)=>i<12&&l)}).parts;
 const earVisible=(on(13)||s.embeddedEars)&&s.ear,earBase=(R-a)/2,earShift=(R-a)*(s.earOut/100-.5),earDy=a*s.earHeight/100;
 const E=(q,u,w)=>pt(x(q*(u+earShift))+q*(model.contour?.earOffset||0),y(w+earDy));
 const originalEarShape=q=>`M${E(q,a+earBase-4,0)} C${E(q,a+earBase+17,-6)} ${E(q,a+earBase+16,a*.35)} ${E(q,a+earBase+7,a*.65)} Q${E(q,a+earBase+3,a+4)} ${E(q,a-3,a)} Q${E(q,a+earBase-7,a*.48)} ${E(q,a+earBase-4,0)} Z`;
 const originalEarDetail=q=>`M${E(q,a+earBase+4,9)} Q${E(q,a+earBase+12,a*.22)} ${E(q,a+earBase+3,a*.55)}`;
 const detailedEar=q=>FeatureFigures.earPaths(s,a,R,E,q);
 const earShape=q=>s.featureMode==='detailed'?detailedEar(q).shape:originalEarShape(q);
 const earDetail=q=>s.featureMode==='detailed'?detailedEar(q).detail:originalEarDetail(q);
 const mask=earVisible?'mask="url(#ear-overlap)"':'';
 if(earVisible)parts.push(`<defs><mask id="ear-overlap" maskUnits="userSpaceOnUse" x="-300" y="-300" width="600" height="600"><rect x="-300" y="-300" width="600" height="600" fill="white"/>${both(q=>`<path d="${earShape(q)}" fill="black" stroke="black" stroke-width=".8"/>`)}</mask></defs>`);
 parts.push(s.faceOnly&&earVisible?original.replace('<g data-layer="8">','<g data-layer="8" '+mask+'>'):original);
 const bulge=(R-a)*s.bulge/100;
 // The adjusted side guide and ear use the same region map as the anatomical outline.
 add(13,both(q=>path(`M${S(q*a,-a)} Q${S(q*(a+2*bulge),0)} ${S(q*a,a)}`,t,2,mask)));
 const half=v.halfWidth,span=2*half;
 const gridline=(q)=>line(q*half,v.hairline,q*half,v.chin,b,.75);
 add(15,both(q=>gridline(q/2)));add(16,[-.75,-.25,.25,.75].map(gridline).join(''));
 if(s.fine&&s.step>=16)parts.push(`<g data-layer="fine">${[-.875,-.625,-.375,-.125,.125,.375,.625,.875].map(q=>line(q*half,v.hairline,q*half,v.chin,b,.55,'stroke-dasharray="2 2" opacity=".5"')).join('')}</g>`);
 add(17,[s.upper,s.middle,s.lower].map((d,j)=>{const lo=[v.hairline,v.brow,v.nose][j],h=[v.upper,v.middle,v.lower][j];return Array.from({length:Number(d)-1},(_,i)=>line(-half,lo+(i+1)*h/Number(d),half,lo+(i+1)*h/Number(d),b,.85)).join('')}).join(''));
 add(14,rect(-half,v.hairline,span,v.chin-v.hairline,r,1.5)+line(-half,v.brow,half,v.brow,r,1.5)+line(-half,v.nose,half,v.nose,r,1.5)+line(0,v.hairline,0,v.chin,m,.85));
 add(18,rect(-half/2,v.brow,half,v.middle,t,s.step===18?2.5:1.2,'#13858a15'));
 add(19,ellipse(0,v.brow+v.middle/2,half/2,v.middle/2));
 add(20,rect(-half/2,v.nose,half,v.lower,t,s.step===20?2.5:1.2,'#13858a10'));
 add(21,ellipse(0,v.nose+v.lower/2,half/2,v.lower/2));
 add(22,[1,2].map(i=>line(-half*Math.SQRT2/3,v.nose+i*v.lower/3,half*Math.SQRT2/3,v.nose+i*v.lower/3,i===1?r:g,2.4,i===1?'':'stroke-dasharray="3 2"')+ellipse(0,v.nose+i*v.lower/3,2.2,2.2,i===1?r:g,1,i===1?r:g)).join(''));
 const eye=v.eye,ew=span/s.eyeWidth,opening=ew*s.eyeOpening/100;
 const eyeMarkup=both(q=>{const cx=q*half/2;return path(`M${cx-ew/2} ${eye} Q${cx} ${eye-opening*.39} ${cx+ew/2} ${eye} Q${cx} ${eye+opening*.27} ${cx-ew/2} ${eye} Z`,k,1.4)+ellipse(cx,eye,ew*.19,opening*.125,k,1)+ellipse(cx,eye,ew*.075,opening*.065,k,.8,k)+path(`M${cx-ew*.46} ${eye-opening*.46} Q${cx} ${eye-opening*.66} ${cx+ew*.46} ${eye-opening*.4}`,k,1.3)+(s.embeddedFeatures?'':line(cx,eye,cx,v.mouth,g,.8,'stroke-dasharray="3 3"'))});
 const nx=u=>x(u)*s.noseWidth/100,ny=w=>v.brow+w*v.middle/a;
 const N=(u,w)=>pt(nx(u),ny(w));const nw=(a-2*a/s.eyeWidth)/2;
 const nose=path(`M${N(-nw,a-4)} Q${N(-a*.13,a+1)} ${N(0,a-1)} Q${N(a*.13,a+1)} ${N(nw,a-4)} M0 ${eye+4*v.middle/a} Q${N(-a*.07,a*.65)} ${N(-a*.13,a*.82)}`,k,1.3);
 const mx=u=>x(u)*s.mouthWidth/100,M=(u,w)=>pt(mx(u),v.mouth+w*v.lower/a);
 const mouth=path(`M${M(-a/2,0)} Q${M(-a*.16,-a*.15)} ${M(0,-a*.08)} Q${M(a*.16,-a*.15)} ${M(a/2,0)} Q${M(0,a*.23)} ${M(-a/2,0)} Z`,k,1.3)+path(`M${M(-a/2,0)} Q${M(-a*.24,a*.035)} ${M(0,0)} Q${M(a*.24,a*.035)} ${M(a/2,0)}`,r,1.8)+path(`M${P(-a*.2,a*5/3)} Q${P(0,a*5/3-3)} ${P(a*.2,a*5/3)}`,k,.9);
 add(23,s.featureMode==='detailed'?FeatureFigures.face(s,v):eyeMarkup+nose+mouth);
 add(24,path(model.outline,k,2,mask+` data-part="face-outline" data-hinge-x="${model.hinge.x/sx}" data-hinge-y="${model.hinge.y/sy}"`));
 if(s.contourStations&&s.step>=24)parts.push(stationGuides(s));
 if(earVisible)parts.push(`<g data-layer="13" data-part="ears">${both(q=>path(earShape(q),k,1.35)+path(earDetail(q),k,.9)+(s.featureMode==='detailed'?detailedEar(q).extra:''))}</g>`);
 const labels=on(14)?[[v.hairline,'Hairline'],[v.brow,'Brow'],[v.nose,'Nose base'],[v.chin,'Chin']].map(([w,n])=>`<text x="${half*sx+40}" y="${w*sy+3}" font-size="10" fill="${k}">${n}</text>`).join(''):'';
 return {parts:parts.join(''),labels,sx,sy};
}
function renderParts(s){return HeadGeometry.regions(s).active?renderDevelopmentParts({...HeadGeometry.defaults,...s}):renderBaselineParts(s);}
function renderSvg(s){const {parts,labels,sx,sy}=renderParts(s);const adjusted=HeadGeometry.regions(s).active, bottom=adjusted?Math.max(225,HeadGeometry.build(s).chin+20):225;return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-225 -225 450 ${bottom+225}" role="img" aria-label="Interactive head construction, front view" font-family="Arial,sans-serif"><title>Head construction, step ${s.step}</title><rect x="-225" y="-225" width="450" height="${bottom+225}" fill="white"/><g transform="scale(${sx} ${sy})">${parts}</g>${labels}</svg>`;}

// Compose only SVG geometry, without a nested viewport, background, labels or tutorial UI.
function renderGroup(profile, options={}) {
 const {guides=true,small=true,contours=true,features=false,ears=false}=options;
 const ids=[...(guides?[1,2,3,4,6,7,9,10]:[]),...(guides||!contours?[8]:[]),...(small?[19,21]:[]),...(contours?[24]:[]),...(features?[23]:[])];
 const s={...HeadGeometry.defaults,...profile,ear:ears&&profile.ear!==false,embeddedEars:ears,embeddedFeatures:features,fine:false,step:24,layers:Array.from({length:24},(_,i)=>ids.includes(i+1)),faceOnly:!guides};
 const v=renderParts(s);return `<g data-part="shared-head" transform="scale(${v.sx/HeadGeometry.R} ${v.sy/HeadGeometry.R})">${v.parts}</g>`;
}
return {renderSvg,renderGroup};
})();
