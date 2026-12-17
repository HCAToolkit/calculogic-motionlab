/* Experimental planar construction. Coordinates in primary cranial radii; +x right, +y down. No tracking or depth. */
const BodyGeometry = (()=>{
 const a=HeadGeometry.a/HeadGeometry.R,H=HeadGeometry.build().height/HeadGeometry.R;
 const defaults={height:8,basis:"classical",neck:1,thorax:1.35,pelvis:1.55,shoulders:1.53,hipJoint:.86,glute:1,thigh:1,calf:1,arm:1,forearm:1,legBalance:.51,armLength:1,headWidth:1,headHeight:1,headJaw:70,headCurvature:50,neckWidth:1,thoraxWidth:1,thoraxHeight:1,waistWidth:1,waistHeight:1,navelOffset:0,pelvisHeight:1,upperArmLength:1,forearmLength:1,kneeSpan:1,ankleSpan:1,shoulderCurve:1,trapezius:1,ribTaper:1,waistCurve:1,hipCurve:1,jointSoftness:1,upperFullness:.28,upperContour:1,upperTaper:.65,foreFullness:.32,foreContour:1,foreTaper:.60,thighFullness:.35,thighContour:1,thighTaper:.60,calfFullness:.35,calfContour:1,calfTaper:.55,legShare:null,bodyScale:1,headRef:null,detailReference:null};
 const P=(x,y)=>({x,y}), add=(p,q)=>P(p.x+q.x,p.y+q.y), mul=(p,s)=>P(p.x*s,p.y*s);
 function segment(p,q){const d=P(q.x-p.x,q.y-p.y),length=Math.hypot(d.x,d.y);if(length<=0)throw Error('Zero segment');const u=mul(d,1/length),n=P(u.y,-u.x);return {p,q,length,u,n,angle:Math.atan2(-u.x,u.y)*180/Math.PI,at:(t,w=0)=>add(p,add(mul(d,t),mul(n,w)))};}
 function oval(seg,start,end,width){return {center:seg.at((start+end)/2),rx:width,ry:(end-start)*seg.length/2,angle:seg.angle,start,end};}
 // The shared head and its frame in cranial radii: crown, chin and full height, drawn at its actual size.
 // The body has its own unit, attached at the actual chin (#43). Unlocked, it is the default head height H times bodyScale, so head changes
 // leave the body as it is. Locked, headRef holds the head height when the lock was set and the body follows the head in proportion from then.
 // The legacy imported construction keeps the head height as its unit.
 // Any positive, finite bodyScale is a valid parameter; the slider's range is only the everyday range (#47). The construction itself resolves
 // precisely for a body unit (and a migrated detailReference, which records one) from 0.01 to 10,000,000 default head heights: measured, the
 // derived leg and arm studies are unchanged from 1e-3 to 1e8 and their absolute tolerances lose them beyond, so the domain keeps a tenfold
 // margin. Outside it, or if any resolved value is not finite, build reports the construction as unresolvable and draws nothing.
 const unitDomain=[.01,1e7];
 function unresolvable(message){return Object.assign(Error(message),{unresolvable:true});}
 function checkUnit(name,v){if(!(v>=unitDomain[0]&&v<=unitDomain[1]))throw unresolvable(`${name} of ${v.toPrecision(3)} default head heights is outside the scale the construction resolves precisely (${unitDomain[0]} to ${unitDomain[1].toLocaleString('en')}).`);}
 function checkFinite(m){const bad=Object.entries(m).filter(([,v])=>typeof v==='number'&&!Number.isFinite(v)).map(([k])=>k);for(const l of m.sides)for(const k of ['hip','knee','ankle','shoulder','elbow','wrist'])if(!Number.isFinite(l[k].x)||!Number.isFinite(l[k].y))bad.push(k);if(bad.length)throw unresolvable(`The construction does not resolve to finite values (${[...new Set(bad)].join(', ')}).`);return m;}
 function bodyUnit(p,headHeight){return p.basis==='original'?headHeight:H*p.bodyScale*(p.headRef===null?1:headHeight/p.headRef);}
 function headFrame(p,profile){const headProfile={...HeadGeometry.defaults,width:p.headWidth*100,height:p.headHeight*100,jaw:p.headJaw,bulge:p.headCurvature,...profile};const head=HeadGeometry.build(headProfile);return {headProfile,head,headTop:head.top/head.R,headChin:head.chin/head.R,H:head.height/head.R};}
 function build(o={}){
  const p={...defaults,...o}; if(!BodyProportions.ids.includes(p.basis))throw Error('Invalid basis'); if(p.legShare!==null&&!(Number.isFinite(p.legShare)&&p.legShare>0&&p.legShare<1))throw Error('Invalid legShare'); for(const k of ['headRef','detailReference'])if(p[k]!==null&&!(Number.isFinite(p[k])&&p[k]>0))throw Error('Invalid '+k); for(const k of Object.keys(defaults).filter(k=>!['basis','legShare','headRef','detailReference'].includes(k)))if(!Number.isFinite(p[k])||(k==='navelOffset'?false:k==='headCurvature'?p[k]<0:p[k]<=0))throw Error('Invalid '+k);
  const {headProfile,head,headTop,headChin,H:headHeight}=headFrame(p,o.headProfile);
  const unit=bodyUnit(p,headHeight);checkUnit('A body unit',unit/H);if(p.detailReference!==null)checkUnit('A detail reference',p.detailReference);let d;
  if(p.basis==='original'){
  const neckR=.43*p.neck,neckHalfWidth=.43*p.neckWidth,neckY=headChin+neckR-.035, chestTop=neckY+neckR+.16;
  const chestRX=p.thorax*p.thoraxWidth,chestRY=p.thorax*p.thoraxHeight,waistRX=p.thorax/2*p.waistWidth,waistRY=p.thorax/2*p.waistHeight,pelvisRX=p.thorax/2,pelvisRY=p.thorax/2*p.pelvisHeight;
  const chestY=chestTop+chestRY,waistY=chestY+chestRY+waistRY,pelvisY=waistY+waistRY+pelvisRY;
  const hipY=pelvisY+.06*p.pelvisHeight, requestedFoot=p.height*headHeight+headTop,footY=Math.max(requestedFoot,hipY+1.6+.65),ankleY=footY-.65,kneeY=hipY+(ankleY-hipY)*p.legBalance;
  const shoulderY=chestTop+.12,elbowY=shoulderY+2.65*p.armLength*p.upperArmLength,wristY=elbowY+2.12*p.armLength*p.forearmLength;
   d={navelY:waistY+p.navelOffset*headHeight,neckR,neckHalfWidth,neckY,chestTop,chestRX,chestRY,chestY,waistRX,waistRY,waistY,pelvisRX,pelvisRY,pelvisY,hipY,kneeY,ankleY,footY,shoulderY,elbowY,wristY,crotchY:pelvisY+.76*p.pelvisHeight,shoulderHalf:p.shoulders,pelvisHalf:p.pelvis,pelvisShapeScale:p.pelvisHeight,hipHalf:p.pelvis*p.hipJoint,kneeHalf:p.pelvis*.57*p.kneeSpan,ankleHalf:p.pelvis*.55*p.ankleSpan,scaleUnit:1,detailUnit:1,thighRadius:.64,calfRadius:.37,kneeRadius:.23,kneeContourOffset:.19,ankleRadius:.13,footDepth:.65,handLength:null};
  }else d=BodyProportions.dimensions(p,headChin-unit,unit);
  const {hipY,kneeY,ankleY,shoulderY,elbowY,wristY,footY,shoulderHalf,hipHalf,kneeHalf,ankleHalf,scaleUnit}=d;
  const side=s=>{const hip=P(s*hipHalf,hipY),knee=P(s*kneeHalf,kneeY),ankle=P(s*ankleHalf,ankleY),shoulder=P(s*shoulderHalf,shoulderY),elbow=P(s*(shoulderHalf+.32*scaleUnit),elbowY),wrist=P(s*(shoulderHalf+.65*scaleUnit),wristY);return {s,hip,knee,ankle,shoulder,elbow,wrist,upper:segment(shoulder,elbow),fore:segment(elbow,wrist),femur:segment(hip,knee),shin:segment(knee,ankle)};};
  return checkFinite({detailScale:1,minLegSpan:1.6,p,a,H:headHeight,headProfile,head,headTop,headChin,...d,effectiveHeight:(footY-headTop)/headHeight,bodyUnit:unit,headScale:headHeight/unit,bodyHeight:(footY-headChin)/unit+1,sides:[side(-1),side(1)]});
 }
 function armStudy(p=defaults){const m=build(p),standing=m.sides[1],shoulder=P(.55,0),elbow=add(shoulder,mul(P(-.87,2.65),p.basis==='original'?p.armLength*p.upperArmLength:standing.upper.length/Math.hypot(.87,2.65))),wrist=add(elbow,mul(P(1.82,1.11),p.basis==='original'?p.armLength*p.forearmLength:standing.fore.length/Math.hypot(1.82,1.11)));return {shoulder,elbow,wrist,upper:segment(shoulder,elbow),fore:segment(elbow,wrist)};}
 function masses(l,p){const m=build(p);return {shoulder:oval(l.upper,-.18,.38,.42*p.arm*m.scaleUnit),forearm:oval(l.fore,-.13,.55,.32*p.forearm*m.scaleUnit),thigh:oval(l.femur,-.10,1.10,m.thighRadius*p.thigh),calf:oval(l.shin,-.10,.57,m.calfRadius*p.calf)};}
 // The buttock mass of one side (s = -1 or 1): an ellipse in the lesson's drawing form (centre, rx, ry and an angle in degrees,
 // as SVG rotates it). One definition for the lesson's buttock guide and the pelvis-and-hip study (#51), moved verbatim from the
 // guide's drawing: it follows the nominal pelvic half-width and the pelvis height (the detail-scaled pelvic form in the
 // proportional bases), scaled by Buttock mass.
 function buttock(m,s){const w=m.pelvisHalf,y=m.pelvisY,g=m.p.glute;return {center:P(s*w*.54,y+.19*(m.reference?.detailScale?m.pelvisShapeScale:m.p.pelvisHeight)),rx:w*.52*g,ry:.86*g*(m.reference?.detailScale?m.pelvisShapeScale:m.p.pelvisHeight),angle:-s*17};}
 // Shared outline anchors are independent of which construction layers are displayed.
 function outlineAnchors(m,l){const p=m.p,s=l.s;return {shoulderTop:l.upper.at(-.12),underarm:l.upper.at(.32,-s*.29*p.arm*m.detailUnit),hipSide:P(s*Math.max(m.pelvisHalf,l.hip.x*s+.20*p.thigh*m.detailUnit),m.pelvisY+.04*m.pelvisShapeScale),waistSide:P(s*m.waistRX*1.14,m.waistY),groin:P(s*(m.groinHalf??.13*m.detailUnit),m.crotchY)};}
 // Local planar outline stations. Endpoints are supplied by the owning attachment geometry.
 // Width is a contour offset, independent of the construction oval. Taper is the fraction at a distal station.
 function contourStations(seg,start,end,side,width,fullness,taper,softness=1,compact=false){
  const along=q=>((q.x-seg.p.x)*seg.u.x+(q.y-seg.p.y)*seg.u.y)/seg.length;
  const from=along(start),to=along(end),span=to-from;
  if(!(span>0))throw Error('Contour attachment order');
  const t=[from,from+span*fullness,from+span*.82,to];
  // In very short limbs, avoid adult-sized pinches at intermediate stations.
  // Blend the desired contour widths into the local attachment envelope;
  // the reference joints, ovals and endpoints remain unchanged.
  const offset=q=>(q.x-seg.p.x)*seg.n.x+(q.y-seg.p.y)*seg.n.y;
  const baseline=f=>offset(start)*(1-f)+offset(end)*f;
  const envelope=(f,target)=>compact?baseline(f)*.65+target*.35:target;
  const points=[start,seg.at(t[1],envelope(fullness,side*width)),seg.at(t[2],envelope(.82,side*width*taper)),end];
  const curves=[];for(let i=0;i<3;i++){const d=seg.length*(t[i+1]-t[i]);const k=Math.min(.43,.26*softness);curves.push({c1:add(points[i],mul(seg.u,d*k)),c2:add(points[i+1],mul(seg.u,-d*k)),end:points[i+1]});}
  return {start,curves,full:points[1],taper:points[2]};
 }
 return {a,H,defaults,unitDomain,P,segment,oval,headFrame,bodyUnit,build,armStudy,masses,buttock,outlineAnchors,contourStations};
})();
if(typeof module!=='undefined')module.exports=BodyGeometry;
