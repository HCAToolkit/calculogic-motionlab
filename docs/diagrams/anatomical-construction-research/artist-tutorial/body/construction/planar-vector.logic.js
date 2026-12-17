/* Planar vector arithmetic shared by the construction modules (#51). Points and directions are {x,y} in the coordinates of the
 * module that uses them; nothing here knows a body part, a shape or a study. Angles are radians; `dir` is the unit vector at an
 * angle and `wrap` brings an angle into [0, 2π). */
const PlanarVector=(()=>{
 const P=(x,y)=>({x,y}),sub=(p,q)=>P(p.x-q.x,p.y-q.y),add=(p,q)=>P(p.x+q.x,p.y+q.y),mul=(p,s)=>P(p.x*s,p.y*s),dot=(p,q)=>p.x*q.x+p.y*q.y,cross=(p,q)=>p.x*q.y-p.y*q.x,norm=p=>Math.hypot(p.x,p.y),unit=p=>mul(p,1/norm(p));
 const TAU=2*Math.PI,wrap=t=>((t%TAU)+TAU)%TAU,dir=phi=>P(Math.cos(phi),Math.sin(phi));
 return {P,sub,add,mul,dot,cross,norm,unit,TAU,wrap,dir};
})();
if(typeof module!=='undefined')module.exports=PlanarVector;
