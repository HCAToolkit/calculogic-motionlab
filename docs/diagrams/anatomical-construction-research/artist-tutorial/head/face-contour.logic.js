/* Front-view silhouette stations in the resolved head frame. These are visible contour references, not bone landmarks. */
const FaceContour=(()=>{
 const defaults={contourMode:'original',templeWidth:100,cheekWidth:112,jawWidth:88,chinWidth:38,cheekLevel:55,jawLevel:24,chinShoulder:12,jawAngle:55,chinRoundness:80};
 const controls={templeWidth:['Forehead / temple width (% of facial half-width)',65,140],cheekWidth:['Cheek width (% of facial half-width)',70,150],jawWidth:['Jaw corner width (% of facial half-width)',35,140],chinWidth:['Chin width (% of facial half-width)',0,100],cheekLevel:['Cheek station (% brow → nose)',20,90],jawLevel:['Jaw station (% nose → chin)',5,65],chinShoulder:['Chin shoulder height above tip (% lower region)',3,28],jawAngle:['Jaw corner softness (%)',0,100],chinRoundness:['Chin tip roundness (%)',0,100]};
 const make=(label,values)=>({label,patch:{...defaults,contourMode:'stations',...values}});
 const presets={oval:make('Oval',{}),round:make('Round',{templeWidth:115,cheekWidth:135,jawWidth:110,chinWidth:65,jawAngle:95,chinRoundness:100}),square:make('Square',{templeWidth:115,cheekWidth:120,jawWidth:118,chinWidth:84,jawLevel:37,jawAngle:10,chinRoundness:85,chinShoulder:7}),oblong:make('Oblong',{templeWidth:85,cheekWidth:91,jawWidth:82,chinWidth:48,jawLevel:40}),heart:make('Heart',{templeWidth:130,cheekWidth:122,jawWidth:72,chinWidth:14,jawAngle:65,chinRoundness:45}),diamond:make('Diamond',{templeWidth:81,cheekWidth:136,jawWidth:75,chinWidth:22,jawAngle:40,chinRoundness:60}),pear:make('Pear / trapezoid',{templeWidth:83,cheekWidth:99,jawWidth:125,chinWidth:70,jawAngle:45}),anime:make('Anime V-shape',{templeWidth:110,cheekWidth:115,jawWidth:74,chinWidth:0,jawAngle:50,chinRoundness:0,chinShoulder:5})};
 const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
 const bez=(q,t)=>q[0].map((v,i)=>(1-t)**3*v+3*(1-t)**2*t*q[1][i]+3*(1-t)*t*t*q[2][i]+t**3*q[3][i]);
 function build(s,v,a,R,sx,sy){
  const w=v.halfWidth, coupling=s.jawFollow/100,earShift=(R-a)*(s.earOut/100-.5)*s.faceWidth/100;
  const jawY=v.nose+v.lower*clamp(s.jawLevel/100+coupling*s.earHeight/200,.02,.69), shoulderY=v.chin-v.lower*s.chinShoulder/100;
  const jawX=Math.max(w*.18,w*s.jawWidth/100+earShift*coupling);
  const templeX=w*s.templeWidth/100,capX=templeX*.90;
  const points=[[capX,-a],[templeX,v.hairline+v.upper*.65],[w*s.cheekWidth/100,v.brow+v.middle*s.cheekLevel/100],[jawX,jawY],[Math.min(w*s.chinWidth/100,jawX),shoulderY],[0,v.chin]];
  // Each segment is monotone in y. Limit x controls to the endpoint interval, except the last
  // segment's horizontal tip tangent. A zero-width chin is a single diagonal taper to the tip.
  if(s.chinWidth===0) points[4]=[jawX*(1-(shoulderY-jawY)/(v.chin-jawY)),shoulderY];
  const slopes=points.slice(1).map((p,i)=>(p[0]-points[i][0])/(p[1]-points[i][1]));
  const tangents=points.map((_,i)=>i===0?slopes[0]:i===points.length-1?slopes.at(-1):slopes[i-1]*slopes[i]<=0?0:2*slopes[i-1]*slopes[i]/(slopes[i-1]+slopes[i]));
  const curves=points.slice(1).map((end,i)=>{const start=points[i],dy=end[1]-start[1],lo=Math.min(start[0],end[0]),hi=Math.max(start[0],end[0]),d=slopes[i];
   const mix=(t,k)=>d+(t-d)*k;
   const u=i===3?s.jawAngle/100:1, z=i===2?s.jawAngle/100:1;
   const c1=[clamp(start[0]+mix(tangents[i],u)*dy/3,lo,hi),start[1]+dy/3],c2=[clamp(end[0]-mix(tangents[i+1],z)*dy/3,lo,hi),end[1]-dy/3];
   if(i===0){const rise=Math.min(dy/3,(end[0]-start[0])/(capX/a));c1[0]=start[0]+rise*capX/a;c1[1]=start[1]+rise;}
   if(i===4){const round=s.chinRoundness/100;c2[0]=Math.max(0,c2[0]*(1-round)+start[0]*.38*round);c2[1]=end[1]-dy/3*(1-round);}
   return [start,c1,c2,end];});
  const atY=y=>{if(y>=v.chin)return 0;if(y<=points[0][1])return capX;const station=points.find(p=>p[1]===y);if(station)return station[0];const q=curves.find(q=>y<=q[3][1])||curves.at(-1);let lo=0,hi=1;for(let i=0;i<48;i++){const t=(lo+hi)/2;if(bez(q,t)[1]<y)lo=t;else hi=t;}return bez(q,(lo+hi)/2)[0];};
  const fmt=p=>p.join(' '),mirror=p=>[-p[0],p[1]],C=q=>'C'+q.slice(1).map(fmt).join(' ');
  const outline=`M${-capX} ${-a} A${capX*Math.SQRT2} ${R} 0 0 1 ${capX} ${-a} `+curves.map(C).join(' ')+' '+curves.slice().reverse().map(q=>C(q.slice().reverse().map(mirror))).join(' ')+' Z';
  function neckRoot(halfWidth){const target=clamp(halfWidth/sx,0,jawX);if(target===0)return {x:0,y:v.chin*sy};if(target===jawX)return {x:jawX*sx,y:jawY*sy};let lo=jawY,hi=v.chin;for(let i=0;i<48;i++){const y=(lo+hi)/2;if(atY(y)>target)lo=y;else hi=y;}return {x:target*sx,y:(lo+hi)/2*sy};}
  const stations=['Forehead','Cheek','Jaw','Chin shoulder'].map((name,i)=>({name,x:points[i+1][0],y:points[i+1][1]}));
  // Width readouts are measured at the named stations (not skull widths or global extrema).
  const chinWidth=2*Math.min(w*s.chinWidth/100,jawX)*sx;
  const metrics={forehead:2*points[1][0]*sx,cheek:2*points[2][0]*sx,jaw:2*jawX*sx,chin:chinWidth,chinStation:2*points[4][0]*sx,faceHeight:(v.chin-v.hairline)*sy,headHeight:(v.chin+R)*sy};
  // Offset ears as one rigid horizontal translation to the contour near the lower ear anchor.
  const earOffset=atY(v.y(a+a*s.earHeight/100))-v.x(a-3);
  return {outline,neckRoot,stations,metrics,atY,earOffset,hinge:{x:jawX*sx,y:jawY*sy}};
 }
 return {defaults,controls,presets,build};
})();
