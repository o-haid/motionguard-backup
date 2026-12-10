import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { EDGES, SPINE } from './camera-utils';
import { jointLabel, viewKeys, viewLabels } from './MotionViews';
import { hasJoints } from './reference-annotations';
import { projectReferencePoint, referenceProjection, referencePlanes, moveReferencePoint } from './reference-projection';

const partOf=joint=>/(shoulder|elbow|wrist|hand)/.test(joint)?'arms':/^(left|right)_(hip|knee|ankle|foot|toe)/.test(joint)?'legs':'torso';
const constrain=(value,min,max)=>Math.max(min,Math.min(max,value));
const wrap=value=>((value+180)%360+360)%360-180;

export function jointAngle(points,joints) {
  if (!hasJoints(points,joints)) return null;
  const [a,b,c]=joints.map(joint=>points[joint]);
  const u=a.slice(0,2).map((value,i)=>value-b[i]),v=c.slice(0,2).map((value,i)=>value-b[i]);
  const length=Math.hypot(...u)*Math.hypot(...v);
  return length?Math.round(Math.acos(constrain(u.reduce((sum,value,i)=>sum+value*v[i],0)/length,-1,1))*180/Math.PI):null;
}

function AngleMark({points,joints,angle}) {
  if (angle===null) return null;
  const [a,b,c]=joints.map(joint=>points[joint]);
  const vectors=[a,c].map(point=>point.map((value,i)=>value-b[i]));
  const lengths=vectors.map(vector=>Math.hypot(...vector));
  if (Math.min(...lengths)<.001) return null;
  const size=Math.min(.17,...lengths.map(length=>length*.48));
  const [u,v]=vectors.map((vector,index)=>vector.map(value=>value*size/lengths[index]));
  const first=b.map((value,i)=>value+u[i]);
  const last=b.map((value,i)=>value+v[i]);
  const corner=b.map((value,i)=>value+u[i]+v[i]);
  return <g className="reference-angle-mark" aria-label={`${angle}°`} data-right-angle={angle===90||undefined}>
    {angle===90?<path d={`M ${first.join(' ')} L ${corner.join(' ')} L ${last.join(' ')}`}/>:
      <path d={`M ${first.join(' ')} Q ${corner.join(' ')} ${last.join(' ')}`}/>}
    <text x={corner[0]+.045} y={corner[1]-.055}>{angle}°</text>
  </g>;
}

function fitReference(frames) {
  const samples=frames.flatMap(frame=>Object.values(frame));
  if (!samples.length) return [-1.6,-1.6,3.2,3.2];
  const xs=samples.map(point=>point[0]),ys=samples.map(point=>point[1]);
  const center=[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
  const radius=Math.max(1.1,...samples.map(([x,y,z=0])=>Math.hypot(x-center[0],y-center[1],z)))*1.16;
  return [center[0]-radius,center[1]-radius,radius*2,radius*2];
}

export function ReferenceSkeleton({track,view,frame,points=track.frames[frame]??{},joints=[],angleGroups=[],selected=false,rotating=false,editPlane,selectedPointsOnly=false,onActivate,onJoint,onMove}) {
  const bounds=useMemo(()=>fitReference(track.frames),[track.frames]);
  const spatialBounds=useMemo(()=>track.spatialFrames&&fitReference(track.frames.map((sample,index)=>
    Object.fromEntries(Object.entries(sample).map(([joint,point])=>[joint,[...point,track.spatialFrames[index]?.[joint]?.[2]??0]])))),[track]);
  const svg=useRef(null),gesture=useRef(null),animation=useRef(0);
  const [rotation,setRotation]=useState(()=>referencePlanes[editPlane]?.rotation??[0,0,0]);
  const spatial=track.spatialFrames?.[frame];
  const lifted=spatial&&Object.keys(spatial).length>=4;
  const interactive=rotating||Boolean(onActivate);
  const [x,y,width,height]=spatialBounds??bounds;
  const center=[x+width/2,y+height/2];
  const projection=referenceProjection(rotation);
  const movementPlane=spatial&&Object.keys(spatial).length?editPlane??'XY':'XY';
  const source=Object.fromEntries(Object.entries(points).map(([joint,[x,y,z]])=>[joint,[x,y,z??spatial?.[joint]?.[2]]]));
  const projected=Object.fromEntries(Object.entries(source).map(([joint,point])=>[joint,projectReferencePoint(point,center,projection)]));
  const spine=SPINE.filter(joint=>projected[joint]);
  const edges=[...EDGES,...spine.slice(1).map((joint,index)=>[spine[index],joint])];
  const show=new Set(joints.map(partOf));
  const label=viewLabels[viewKeys[view]];
  useEffect(()=>()=>cancelAnimationFrame(animation.current),[]);
  useEffect(()=>{
    if (!editPlane) return;
    cancelAnimationFrame(animation.current);
    gesture.current=null;
    setRotation(referencePlanes[editPlane].rotation);
  },[editPlane]);

  function start(event,aroundZ=false) {
    if (!interactive||event.button!==0) return;
    cancelAnimationFrame(animation.current);
    onActivate?.();
    event.currentTarget.setPointerCapture(event.pointerId);
    const joint=event.target.closest('[data-joint]')?.dataset.joint;
    gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY,rotation,aroundZ,frame,joint,
      matrix:joint&&!rotating?svg.current?.getScreenCTM()?.inverse():null,point:source[joint],projection,moved:false};
  }
  function move(event) {
    const drag=gesture.current;
    if (!drag||drag.id!==event.pointerId) return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if (!drag.moved&&Math.hypot(dx,dy)<4) return;
    drag.moved=true;
    if (rotating) {
      const [rx,ry,rz]=drag.rotation;
      setRotation(drag.aroundZ||event.shiftKey?[rx,ry,wrap(rz+dx*.8)]:[wrap(rx-dy*.7),wrap(ry+dx*.7),rz]);
    } else if (drag.point&&drag.matrix&&drag.frame===frame) {
      const {a,b,c,d}=drag.matrix;
      const point=moveReferencePoint(drag.point,[a*dx+c*dy,b*dx+d*dy],drag.projection,movementPlane);
      if (point) onMove?.(drag.joint,Number.isFinite(point[2])?point:point.slice(0,2));
    }
  }
  function end(event) {
    const drag=gesture.current;
    if (drag?.id!==event.pointerId) return;
    gesture.current=null;
    if (!rotating&&drag.joint&&!drag.moved&&event.type==='pointerup') onJoint?.(drag.joint);
  }
  function reset() {
    cancelAnimationFrame(animation.current);
    const start=performance.now();
    const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function tick(now) {
      const progress=reduce?1:Math.min(1,(now-start)/420);
      setRotation(rotation.map(value=>value*(1-progress)**3));
      if (progress<1) animation.current=requestAnimationFrame(tick);
    }
    animation.current=requestAnimationFrame(tick);
  }
  const pointer={onPointerMove:move,onPointerUp:end,onPointerCancel:end};
  function rotateWithKeys(event) {
    const step={ArrowLeft:[-8,0],ArrowRight:[8,0],ArrowUp:[0,-8],ArrowDown:[0,8]}[event.key];
    if (!step) return;
    event.preventDefault();
    setRotation(([rx,ry,rz])=>event.shiftKey?[rx,ry,wrap(rz+(step[0]||step[1]))]:[wrap(rx+step[1]),wrap(ry+step[0]),rz]);
  }
  const head=source.nose??source.neck_03??(source.neck&&[source.neck[0],source.neck[1]-.21,source.neck[2]]);
  const headPosition=head&&projectReferencePoint(head,center,projection);
  return <article className="motion-track reference-skeleton-tile" data-view={viewKeys[view]} data-selected={selected}>
    <header>{onActivate?<button type="button" aria-pressed={selected} onClick={onActivate}>{label}</button>:<h3>{label}</h3>}</header>
    <div className="reference-skeleton-wrap" data-rotating={rotating}>
      <svg ref={svg} className="motion-skeleton" viewBox={[x,y,width,height].join(' ')} role={interactive?'group':'img'} aria-label={'Скелет · '+label}
        tabIndex={rotating&&!onActivate?0:undefined} onKeyDown={rotating&&!onActivate?rotateWithKeys:undefined}
        data-depth={lifted?'estimated':'planar'}
        onPointerDown={interactive?event=>start(event):undefined} {...pointer}>
        <path className="motion-axis" d={`M${x} 0 H${x+width} M 0 ${y} V${y+height}`}/>
        <g>
          {headPosition&&<ellipse className="reference-skeleton-head" cx={headPosition[0]} cy={headPosition[1]} rx=".115" ry=".14"
            transform={`rotate(${rotation[2]} ${headPosition.join(' ')})`}/>}
          {edges.filter(([a,b])=>projected[a]&&projected[b]).map(([a,b])=>{
            const part=partOf(b)==='torso'?partOf(a):partOf(b);
            return <line data-part={!selectedPointsOnly&&show.has(part)?part:undefined} key={a+'-'+b}
              x1={projected[a][0]} y1={projected[a][1]} x2={projected[b][0]} y2={projected[b][1]}/>;
          })}
          {Object.entries(projected).filter(([joint])=>!selectedPointsOnly||joints.includes(joint)).map(([joint,[cx,cy]])=><g key={joint} data-joint={joint} data-part={show.has(partOf(joint))?partOf(joint):undefined}
            className={joints.includes(joint)?'motion-joint selected':'motion-joint'} role={onActivate?'button':undefined}
            aria-label={onActivate?jointLabel(joint):undefined} aria-pressed={onActivate?joints.includes(joint):undefined} tabIndex={onActivate?0:undefined}
            onKeyDown={onActivate?event=>{
              if (!rotating&&[' ','Enter'].includes(event.key)) {event.preventDefault();onActivate();onJoint?.(joint);}
              const step={ArrowLeft:[-.04,0],ArrowRight:[.04,0],ArrowUp:[0,-.04],ArrowDown:[0,.04]}[event.key];
              if (!step) return;
              event.preventDefault();onActivate();
              if (rotating) rotateWithKeys(event);
              else {
                const point=moveReferencePoint(source[joint],step,projection,movementPlane);
                if (point) onMove?.(joint,Number.isFinite(point[2])?point:point.slice(0,2));
              }
            }:undefined}>
            {onActivate&&<circle className="motion-hit" cx={cx} cy={cy} r=".074"/>}
            <circle className="motion-dot" cx={cx} cy={cy} r={joints.includes(joint)?'.055':'.032'}/>
          </g>)}
          {angleGroups.filter(group=>hasJoints(projected,group)).map(group=><AngleMark key={group.join('-')} points={projected} joints={group}
            angle={jointAngle(editPlane?projected:points,group)}/>)}
        </g>
      </svg>
      {interactive&&<button type="button" className="motion-icon reference-reset" aria-label={'Скинути поворот · '+label} onClick={reset}><RotateCcw size={16}/></button>}
      {rotating&&<button type="button" className="motion-icon reference-roll" aria-label={'Перетягніть для повороту по осі Z · '+label}
        onPointerDown={event=>start(event,true)} {...pointer} onKeyDown={event=>{
          if (['ArrowLeft','ArrowRight'].includes(event.key)) {event.preventDefault();setRotation(([rx,ry,rz])=>[rx,ry,wrap(rz+(event.key==='ArrowRight'?8:-8))]);}
        }}>Z</button>}
    </div>
    {interactive&&<span className="reference-view-dimension">{track.template?'Шаблон вихідної пози':lifted?'Оцінена глибина':'Площина 2D'}</span>}
  </article>;
}
