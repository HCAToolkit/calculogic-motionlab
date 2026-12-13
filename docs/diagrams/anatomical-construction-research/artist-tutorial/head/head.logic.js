/* V4 head geometry; planar coordinates in original cranial units, +x right, +y down. */
const HeadGeometry=(()=>{
 const R=82,a=R/Math.SQRT2;
const defaults={upper:'2',middle:'3',lower:'3',fine:false,bulge:50,eyeY:'exact',eyeWidth:4.5,jaw:70,mouth:100/3,ear:true,earOut:50,earHeight:0,jawFollow:100,cranialArc:100,width:100,height:100,forehead:100,midface:100,lowerFace:100,faceWidth:100,eyeOpening:100,noseWidth:100,mouthWidth:100,...FaceContour.defaults,...FacialFeatures.defaults};

 // Independent facial-region coordinates in the original cranial reference frame.
 // The primary circle, tangent diamond and inscribed square remain exact reference geometry.
 function regions(profile={}) {
   const s={...defaults,...profile},upper=a*s.forehead/100,middle=a*s.midface/100,lower=a*s.lowerFace/100;
   const hairline=-a,brow=hairline+upper,nose=brow+middle,chin=nose+lower;
   const shapeActive=['forehead','midface','lowerFace','faceWidth'].some(k=>s[k]!==100),active=s.contourMode==='stations'||shapeActive||['eyeOpening','noseWidth','mouthWidth'].some(k=>s[k]!==100);
   const y=v=>v<=-a?v:v<=0?hairline+(v+a)*s.forehead/100:v<=a?brow+v*s.midface/100:nose+(v-a)*s.lowerFace/100;
   const x=v=>v*s.faceWidth/100;
   // Cranial outline retains its exact circular cap. The facial width influence ramps into the side contour.
   const side=(u,v)=>[u*(1+(s.faceWidth/100-1)*Math.max(0,Math.min(1,(v+a)/a))),y(v)];
   const eye=s.eyeY==='exact'?(chin-R)/2:brow+middle*Number(s.eyeY);
   return {active,shapeActive,hairline,brow,nose,chin,upper,middle,lower,halfWidth:x(a),eye,mouth:nose+lower*s.mouth/100,y,x,side};
 }
 function build(profile={}) {
 const s={...defaults,...profile},bulge=(R-a)*s.bulge/100,earShift=(R-a)*(s.earOut/100-.5),earDy=a*s.earHeight/100;
const attachment={x:a-3+earShift,y:a+earDy};
const blend=s.jawFollow/100;
const hinge={x:a+(attachment.x-a)*blend,y:a*.83+(attachment.y-a*.83)*blend};
// Preserve the original upper side curve; subdivide it at t=.5 before adapting the lower segment.
const sideMid=a+bulge,sideControl=a+bulge,sideMidY=-a*.0425,upperControlY=-a/2,lowerControlY=a*.415;
const outline=`M${-a} ${-a} A${R} ${R} 0 0 1 ${a} ${-a} Q${sideControl} ${upperControlY} ${sideMid} ${sideMidY} Q${sideControl} ${lowerControlY} ${hinge.x} ${hinge.y} Q${a*s.jaw/100} ${a*1.7} ${a*.38} ${a*1.9} Q0 ${a*2.1} ${-a*.38} ${a*1.9} Q${-a*s.jaw/100} ${a*1.7} ${-hinge.x} ${hinge.y} Q${-sideControl} ${lowerControlY} ${-sideMid} ${sideMidY} Q${-sideControl} ${upperControlY} ${-a} ${-a} Z`;
// At zero coupling retain the original V3 contour exactly.
const originalOutline=`M${-a} ${-a} A${R} ${R} 0 0 1 ${a} ${-a} Q${a+2*bulge} 0 ${a} ${a*.83} Q${a*s.jaw/100} ${a*1.7} ${a*.38} ${a*1.9} Q0 ${a*2.1} ${-a*.38} ${a*1.9} Q${-a*s.jaw/100} ${a*1.7} ${-a} ${a*.83} Q${-(a+2*bulge)} 0 ${-a} ${-a} Z`;

 const sx=s.width/100,sy=s.height/100,region=regions(s);
 if(s.contourMode==='stations'){
   const contour=FaceContour.build(s,region,a,R,sx,sy);
   return {R,a,sx,sy,region,top:-R*sy,chin:region.chin*sy,height:(R+region.chin)*sy,...contour,contour};
 }
 if(region.shapeActive){
   const f=(x,y)=>region.side(x,y), fmt=p=>p.join(' '),Q=(c,e)=>`Q${fmt(c)} ${fmt(e)}`;
   const h=blend===0?{x:a,y:a*.83}:hinge;
   const upper=blend===0?[[[a+2*bulge,0],[h.x,h.y]]]:[[[sideControl,upperControlY],[sideMid,sideMidY]],[[sideControl,lowerControlY],[h.x,h.y]]];
   const jaw=[[h.x,h.y],[a*s.jaw/100,a*1.7],[a*.38,a*1.9]].map(p=>f(...p));
   const chin=[[a*.38,a*1.9],[0,a*2.1],[-a*.38,a*1.9]].map(p=>f(...p));
   // Preserve the precise chin landmark, including when the lower-face scale changes.
   const mirror=p=>[-p[0],p[1]];
   const segs=upper.map(([c,e])=>[f(...c),f(...e)]);
   const left=segs.map(([c,e],i)=>[mirror(c),mirror(i===0?[a,-a]:segs[i-1][1])]).reverse();
   const outline=`M${-a} ${-a} A${R} ${R} 0 0 1 ${a} ${-a} `+segs.map(([c,e])=>Q(c,e)).join(' ')+` ${Q(jaw[1],jaw[2])} ${Q(chin[1],chin[2])} ${Q(mirror(jaw[1]),mirror(jaw[0]))} `+left.map(([c,e])=>Q(c,e)).join(' ')+' Z';
   function neckRoot(halfWidth){
     const target=Math.min(Math.max(halfWidth/sx,0),jaw[0][0]);
     const q=target>=jaw[2][0]?jaw:chin;let lo=0,hi=q===jaw?1:.5;
     const at=t=>q[0].map((v,i)=>(1-t)**2*v+2*(1-t)*t*q[1][i]+t*t*q[2][i]);
     for(let i=0;i<48;i++){const mid=(lo+hi)/2;if(at(mid)[0]>target)lo=mid;else hi=mid;}
     const [x,y]=at((lo+hi)/2);return {x:x*sx,y:y*sy};
   }
   return {R,a,sx,sy,region,top:-R*sy,chin:region.chin*sy,height:(R+region.chin)*sy,hinge:{x:jaw[0][0]*sx,y:jaw[0][1]*sy},outline,neckRoot};
 }

 // Candidate visible neck roots: intersection of the lower jaw curve with the requested neck half-width.
 // This is a front-view construction reference, not a cervical joint estimate.
 function neckRoot(halfWidth) {
   const target=Math.min(Math.max(halfWidth/sx,0),hinge.x);
   const points=[[hinge.x,hinge.y],[a*s.jaw/100,a*1.7],[a*.38,a*1.9]];
   // V4's final curve is symmetric and reaches y=2a at x=0; use its actual quadratic, not a substitute.
   const q=target>=a*.38?points:[[a*.38,a*1.9],[0,a*2.1],[-a*.38,a*1.9]];
   let lo=0,hi=target>=a*.38?1:.5;
   const at=t=>q[0].map((v,i)=>(1-t)**2*v+2*(1-t)*t*q[1][i]+t*t*q[2][i]);
   // Some jaw settings bulge slightly before tapering. The root is the last crossing on the descending branch.
   for(let i=0;i<48;i++){const mid=(lo+hi)/2;if(at(mid)[0]>target)lo=mid;else hi=mid;}
   const [x,y]=at((lo+hi)/2);return {x:x*sx,y:y*sy};
 }
 return {R,a,sx,sy,region,top:-R*sy,chin:2*a*sy,height:(R+2*a)*sy,hinge:{x:hinge.x*sx,y:hinge.y*sy},outline:blend===0?originalOutline:outline,neckRoot};
 }
 // Station references for the guide overlay. In station mode they are the stations that define the outline. Otherwise
 // they are candidate references: the same FaceContour construction, from the current station parameters, shown for
 // inspection only. The active outline, ears, neck roots and profile are not changed by showing them.
 function stationReferences(profile={}){const s={...defaults,...profile},m=build(s);return m.contour?{role:'defining',stations:m.contour.stations}:{role:'candidate',stations:FaceContour.build(s,m.region,a,R,m.sx,m.sy).stations};}
 return {R,a,defaults,regions,build,stationReferences};
})();
