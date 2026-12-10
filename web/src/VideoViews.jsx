import { useEffect, useState } from 'react';
import { Check, Film } from 'lucide-react';
import { viewLabels, viewKeys } from './MotionViews';

const outline='button button-outline button-small';
export const emptyRepeat=()=>({start:'',end:''});
export function CutTimeline({video,ranges}) {
  const [duration,setDuration]=useState(0),[time,setTime]=useState(0);
  useEffect(()=>{
    const sync=()=>{const player=video.current;setDuration(Number.isFinite(player?.duration)?player.duration:0);setTime(player?.currentTime||0);};
    sync();
    const handle=e=>{if(e.target===video.current)sync();};
    document.addEventListener('durationchange',handle,true);document.addEventListener('timeupdate',handle,true);
    return ()=>{document.removeEventListener('durationchange',handle,true);document.removeEventListener('timeupdate',handle,true);};
  },[video]);
  if(!duration)return null;
  return <div className="cut-timeline"><div className="cut-strip">{ranges.map((item,i)=>{
    if(item.start===''||item.end==='')return null;
    return <button type="button" key={i} title={'Перейти до фрагмента '+(i+1)} style={{left:item.start/duration*100+'%',width:(item.end-item.start)/duration*100+'%'}}
      onClick={()=>{video.current.currentTime=Number(item.start);}}>{i+1}
      {item.fractions?.map((f,j)=><i key={j} style={{left:f*100+'%'}}/>)}</button>;
  })}</div><label>Кадр · {time.toFixed(2)} с<input type="range" min="0" max={duration} step=".01" value={time} onChange={e=>{video.current.currentTime=Number(e.target.value);setTime(Number(e.target.value));}}/></label></div>;
}
export function RecordingCard({view,video,file,url,children,onFile,disabled}) {
  const [src,setSrc]=useState(null);
  useEffect(()=>{
    if (!file) { setSrc(null); return; }
    const object=URL.createObjectURL(file);
    setSrc(object);
    return ()=>URL.revokeObjectURL(object);
  },[file]);
  const Icon=src||url?Check:Film;
  return <article className="motion-recording" data-view={viewKeys[view]}>
    <header><h3>{viewLabels[viewKeys[view]]}</h3><Icon size={20} aria-hidden="true"/></header>
    {onFile&&<label className="motion-upload">Відео MP4 або WebM<input type="file" accept="video/mp4,video/webm,.mp4,.webm"
        disabled={disabled} onChange={e=>onFile(e.target.files[0]||null)}/></label>}
    {src||url?<video ref={video} controls playsInline preload="metadata" src={src||url} aria-label={viewLabels[viewKeys[view]]}
      onLoadedMetadata={event=>{
        const player=event.currentTarget;
        if (player.duration!==Infinity) return;
        // A live WebM recording can omit duration metadata. Seek to the end to read it.
        player.addEventListener('seeked',()=>{player.currentTime=0;},{once:true});
        player.currentTime=1e9;
      }}/>:
      <div className="motion-video-empty"><Icon size={26}/><span>Додайте відео цього ракурсу</span></div>}
    {children}
  </article>;
}
export function RepeatRange({value,onChange,video,max=3600,disabled}) {
  return <div className="motion-range">
    {['start','end'].map((key,i)=><div key={key}><label>{i?'Кінець, с':'Початок, с'}
      <input required type="number" min="0" max={max} step=".01" value={value[key]} disabled={disabled}
        onChange={e=>onChange({...value,[key]:e.target.value})}/></label>
      <button type="button" className={outline} disabled={disabled}
        onClick={()=>onChange({...value,[key]:Number((video.current?.currentTime||0).toFixed(2))})}>З кадру</button></div>)}
  </div>;
}
