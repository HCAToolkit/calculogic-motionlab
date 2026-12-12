/* Research-only math. Right-handed local X right, Y up, Z toward viewer.
 * Euler composition yaw(Y), pitch(X), roll(Z); positive angles by right-hand rule.
 * Lengths are synthetic units. Perspective camera at (0,0,d), looking toward origin. */
const ResearchGeometry = (() => {
  const rad = degrees => degrees * Math.PI / 180;
  const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
  const add = (a,b) => a.map((v,i)=>v+b[i]);
  const scale = (a,s) => a.map(v=>v*s);
  const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
  const norm = a => Math.hypot(...a);
  function rotate([x,y,z],yaw=0,pitch=0,roll=0) {
    const a=rad(yaw),b=rad(pitch),c=rad(roll);
    [x,z]=[x*Math.cos(a)+z*Math.sin(a),-x*Math.sin(a)+z*Math.cos(a)];
    [y,z]=[y*Math.cos(b)-z*Math.sin(b),y*Math.sin(b)+z*Math.cos(b)];
    return [x*Math.cos(c)-y*Math.sin(c),x*Math.sin(c)+y*Math.cos(c),z];
  }
  function inverseRotate(p,yaw=0,pitch=0,roll=0){
    return rotate(rotate(rotate(p,0,0,-roll),0,-pitch,0),-yaw,0,0);
  }
  function project([x,y,z],cx,cy,zoom=1,d=0){
    if(d && d-z<=0) throw new RangeError('Point behind camera');
    const k=zoom*(d?d/(d-z):1); return [cx+x*k,cy-y*k,z];
  }
  function faceConstruction(d,thirds=[1,1,1]){
    if(!(d>0)||thirds.length!==3||thirds.some(x=>!(x>0))) throw new RangeError('Positive dimensions required');
    const r=d/2,s=d/Math.SQRT2,t=s/2;
    const brow=0,hair=-t*thirds[0],nose=t*thirds[1],chin=nose+t*thirds[2];
    return {r,s,t,hair,brow,nose,chin,top:-r,eye:(chin-r)/2,lowerRadius:(chin-nose)/2,lowerCenter:(chin+nose)/2,headHeight:chin+r,cut:s/2};
  }
  const spherePoint=(lon,lat)=>[Math.sin(lon)*Math.cos(lat),Math.sin(lat),Math.cos(lon)*Math.cos(lat)];
  // Ellipsoid surface point and its outward normal. This is a model, not anatomy.
  function surfacePoint(lon,lat,radii){const p=spherePoint(lon,lat).map((x,i)=>x*radii[i]);const n=p.map((x,i)=>x/(radii[i]**2));return {p,n:scale(n,1/norm(n))};}
  function isVisible(p,n,d){return dot(n,d?add([0,0,d],scale(p,-1)):[0,0,1])>=0;}
  function mapNormalized(value,source,target){if(!(source>0)||!(target>0))throw new RangeError('Positive extents required');return value/source*target;}
  return {rad,clamp,add,scale,dot,norm,rotate,inverseRotate,project,faceConstruction,spherePoint,surfacePoint,isVisible,mapNormalized};
})();
