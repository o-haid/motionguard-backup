const radians=degrees=>degrees*Math.PI/180;
export const referencePlanes={XY:{axes:[0,1],rotation:[0,0,0]},XZ:{axes:[0,2],rotation:[90,0,0]},ZY:{axes:[2,1],rotation:[0,90,0]}};

export function referenceProjection(rotation) {
  const [pitch,yaw,roll]=rotation.map(radians);
  const cp=Math.cos(pitch),sp=Math.sin(pitch),cy=Math.cos(yaw),sy=Math.sin(yaw),cr=Math.cos(roll),sr=Math.sin(roll);
  return [cy*cr-sp*sy*sr,-cp*sr,sy*cr+sp*cy*sr,cy*sr+sp*sy*cr,cp*cr,sy*sr-sp*cy*cr];
}

export function projectReferencePoint([x,y,z=0],[cx,cy],[a,b,c,d,e,f]) {
  return [cx+a*(x-cx)+b*(y-cy)+c*z,cy+d*(x-cx)+e*(y-cy)+f*z];
}

export function referenceDragDelta([dx,dy],[a,b,,d,e]) {
  const area=a*e-b*d;
  // Limit amplification when the camera plane is nearly edge-on, while keeping its visible axis editable.
  const damping=Math.max(0,.25-area*area);
  const xx=a*a+d*d+damping,xy=a*b+d*e,yy=b*b+e*e+damping;
  const u=a*dx+d*dy,v=b*dx+e*dy;
  const determinant=xx*yy-xy*xy;
  return [(yy*u-xy*v)/determinant,(xx*v-xy*u)/determinant];
}

export function moveReferencePoint(point,delta,projection,plane) {
  const [first,second]=referencePlanes[plane].axes;
  if (plane!=='XY'&&!Number.isFinite(point[2])) return null;
  const [u,v]=referenceDragDelta(delta,[projection[first],projection[second],0,projection[first+3],projection[second+3]]);
  return point.map((value,index)=>index===first||index===second?
    Math.max(-20,Math.min(20,value+(index===first?u:v))):value);
}
