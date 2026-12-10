import { useEffect, useId, useRef, useState } from 'react';
import { Check, Pause, Play, X } from 'lucide-react';
import { EDGES, SPINE } from './camera-utils';
import './motion-views.css';

export const viewLabels={front:'Фронтальний ракурс',side:'Бічний ракурс'};
export const viewKeys=['front','side'];
const edges=[...EDGES,...SPINE.slice(1).map((point,index)=>[SPINE[index],point])];
const count=24;
const labels={hip:'Таз',neck:'Шия',left_shoulder:'Ліве плече',left_elbow:'Лівий лікоть',left_wrist:'Ліве зап’ястя',
  right_shoulder:'Праве плече',right_elbow:'Правий лікоть',right_wrist:'Праве зап’ястя',left_hip:'Лівий кульшовий суглоб',
  left_knee:'Ліве коліно',left_ankle:'Ліва щиколотка',right_hip:'Правий кульшовий суглоб',right_knee:'Праве коліно',right_ankle:'Права щиколотка'};
export const jointLabel=key=>labels[key]||(/^(spine|neck)/.test(key)?'Точка спини '+key.split('_').at(-1):key.replaceAll('_',' '));
const outline='button button-outline button-small';

function StageIcon({status}) {
  if (status==='passed') return <Check size={16}/>;
  if (status==='skipped') return <X size={15}/>;
  return <span/>;
}
export function StageRail({phases,active,steps=[]}) {
  return <ol className="motion-checklist">{phases.map((stage,index)=>{
    const state=steps[index]?.status||(active===index?'active':'pending');
    return <li key={index} data-state={state} aria-current={state==='active'?'step':undefined}>
      <span className="motion-check" aria-hidden="true"><StageIcon status={state}/></span>
      <strong>{stage.name}</strong>
      {state!=='pending'&&<small>{state==='passed'?'Пройдено':state==='skipped'?'Пропущено':'Поточний етап'}</small>}
    </li>;
  })}</ol>;
}
function limits(frames) {
  let xmin=-1.6,xmax=1.6,ymin=-1.6,ymax=1.35;
  for (const frame of frames) for (const [x,y] of Object.values(frame)) {
    xmin=Math.min(xmin,x-.24); xmax=Math.max(xmax,x+.24);
    ymin=Math.min(ymin,y-.24); ymax=Math.max(ymax,y+.24);
  }
  return [xmin,ymin,xmax-xmin,ymax-ymin];
}
function Skeleton({track,frame,view,selection,onSelect,onDrag,points,mode}) {
  const svg=useRef(null);
  const active=useRef(null);
  const bounds=limits(track.frames);
  const dots=points||track.frames[frame]||{};
  const isSelected=key=>selection.includes(key);
  const label=viewLabels[viewKeys[view]];
  function select(event,joint) {
    event.preventDefault();
    if (mode==='accent') { onSelect?.(joint); return; }
    if (mode==='drag') {
      event.currentTarget.setPointerCapture(event.pointerId);
      active.current={joint,pointer:event.pointerId};
    }
  }
  function move(event) {
    if (!active.current||active.current.pointer!==event.pointerId||!svg.current) return;
    const matrix=svg.current.getScreenCTM()?.inverse();
    if (!matrix) return;
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix);
    const x=Math.min(bounds[0]+bounds[2]-.05,Math.max(bounds[0]+.05,p.x));
    const y=Math.min(bounds[1]+bounds[3]-.05,Math.max(bounds[1]+.05,p.y));
    onDrag?.(active.current.joint,[x,y]);
  }
  const [x,y,w,h]=bounds;
  return <svg ref={svg} className="motion-skeleton" data-view={viewKeys[view]} viewBox={bounds.join(' ')}
    aria-label={'Скелет · '+label} role={mode?'group':'img'} onPointerMove={move} onPointerUp={()=>{active.current=null;}} onPointerCancel={()=>{active.current=null;}}>
    <path className="motion-axis" d={'M 0 '+y+' V '+(y+h)+' M '+x+' 0 H '+(x+w)}/>
    {edges.filter(([a,b])=>dots[a]&&dots[b]).map(([a,b])=><line className={SPINE.includes(a)&&SPINE.includes(b)?'motion-spine':undefined} key={a+'-'+b}
      x1={dots[a][0]} y1={dots[a][1]} x2={dots[b][0]} y2={dots[b][1]}/>)}
    {Object.entries(dots).map(([joint,[cx,cy]])=><g key={joint} className={isSelected(joint)?'motion-joint selected':'motion-joint'}
      role={mode?'button':undefined} tabIndex={mode?0:undefined} aria-label={mode?jointLabel(joint):undefined}
      onPointerDown={mode?event=>select(event,joint):undefined} onKeyDown={mode?event=>{
        if (mode==='accent'&&[' ','Enter'].includes(event.key)) { event.preventDefault();onSelect?.(joint); }
        const steps={ArrowLeft:[-.04,0],ArrowRight:[.04,0],ArrowUp:[0,-.04],ArrowDown:[0,.04]};
        const step=steps[event.key];
        if (mode==='drag'&&step) { event.preventDefault();onDrag?.(joint,[cx+step[0],cy+step[1]]); }
      }:undefined}>
      {mode&&<circle className="motion-hit" r=".095" cx={cx} cy={cy}/>}
      <circle className="motion-dot" r={isSelected(joint)?'.055':'.033'} cx={cx} cy={cy}/>
    </g>)}
  </svg>;
}
function TrackPanel({track,view,frame,status,mode,selected,onSelect,onDrag,onPoints,accents}) {
  const pins=(accents||track.accents||[]).filter(note=>note.frame===frame).flatMap(note=>note.joints);
  return <article className="motion-track" data-view={viewKeys[view]}>
    <header><h3>{viewLabels[viewKeys[view]]}</h3><span>{status||track.duration.toFixed(1)+' с'}</span></header>
    <Skeleton track={track} view={view} frame={frame} points={onPoints} mode={mode} onSelect={onSelect} onDrag={onDrag}
      selection={[...pins,...selected]}/>
  </article>;
}
export function SkeletonPlayer({tracks,title='Еталон руху',children,workbench,autoPlay=false}) {
  const [frame,setFrame]=useState(0);
  const [playing,setPlaying]=useState(autoPlay);
  const label=useId();
  const duration=tracks[0].duration;
  const frameTimes=tracks[0].frameTimes;
  useEffect(()=>{
    if (!playing) return;
    const next=frameTimes?.[frame+1];
    const delay=next===undefined?duration/count:next-frameTimes[frame];
    const timer=setTimeout(()=>setFrame((frame+1)%(count+1)),Math.max(50,delay*1000));
    return ()=>clearTimeout(timer);
  },[playing,duration,frameTimes,frame]);
  function seek(value) {setPlaying(false);setFrame(value);}
  return <section className="motion-player" aria-labelledby={label}>
    <div className="motion-section-head"><h2 id={label}>{title}</h2>{workbench&&<span className="motion-subtle">Повторів на ракурс · {tracks[0].repeatCount??3}</span>}</div>
    {workbench?.tools({frame,seek,playing,setPlaying})}
    <div className="motion-views">
      {tracks.map((track,view)=><TrackPanel track={track} view={view} key={view} frame={frame} selected={[]} {...workbench?.track({view,frame,playing})}/>)}
    </div>
    <div className="motion-transport">
      <button className={outline} type="button" aria-label={playing?'Пауза':'Програти обидва еталони'} onClick={()=>setPlaying(value=>!value)}>{playing?<Pause size={18}/>:<Play size={18}/>}</button>
      <label><span>Хід повтору</span><input aria-label="Хід повтору" type="range" min={0} max={count} step={1} value={frame} onChange={e=>seek(Number(e.target.value))}/></label>
      <output>{Math.round(100*frame/count)}%</output>
    </div>
    {children?.({frame,seek})}
  </section>;
}
