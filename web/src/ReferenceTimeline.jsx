import { useEffect, useId, useRef, useState } from 'react';
import { GripHorizontal, MousePointer2, Plus, Scissors, Trash2, Undo2 } from 'lucide-react';
import { viewKeys, viewLabels } from './MotionViews';
import { markOfflineBoundary, moveOfflineTrack, offlineBoundaryTargets, offlineStageClip } from './offline-timeline';

const initialRepeats=3;
const maxRepeats=12;
const step=.25;
const blank=count=>Array(count+2).fill(null);
const seconds=value=>Number(value.toFixed(2));
const timeLabel=value=>Number.isFinite(value)?value.toFixed(2)+' с':'—';
const stageLabel=stage=>stage===0?'Етап 0 · Вихідне положення':`Етап ${stage}`;
const outline='button button-outline button-small';

export function offlineRepeats(rows,duration) {
  const length=rows.findLastIndex(row=>row.some(time=>time!==null))+1;
  if (!length) return [];
  const marked=rows.slice(0,length);
  if (!(duration>0)||!marked.every((row,index)=>row.every(time=>Number.isFinite(time))&&
    row[0]>=0&&row.at(-1)<=duration+.0001&&row.at(-1)<=3600&&
    row.at(-1)-row[0]+.0001>=.6&&(!index||row[0]>=marked[index-1].at(-1))&&
    row.slice(1).every((time,i)=>time>row[i]))) return null;
  return marked.map(row=>({start:row[0],end:row.at(-1),cuts:row.slice(1,-1)}));
}

function useSource(file,url) {
  const [object,setObject]=useState(null);
  useEffect(()=>{
    if (!file) return;
    const src=URL.createObjectURL(file);
    setObject({file,src});
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  return file?(object?.file===file?object.src:null):url;
}

function useFilmFrames(src,duration) {
  const [preview,setPreview]=useState(null);
  useEffect(()=>{
    if (!src||duration<=0) return;
    const reader=document.createElement('video');
    const canvas=document.createElement('canvas');
    canvas.width=104;canvas.height=58;
    const context=canvas.getContext('2d');
    if (!context) return;
    const thumbnails=[];
    const count=6;
    function next() {
      reader.currentTime=duration*(thumbnails.length+.5)/count;
    }
    reader.onseeked=()=>{
      try {
        const scale=Math.max(canvas.width/reader.videoWidth,canvas.height/reader.videoHeight);
        const width=reader.videoWidth*scale,height=reader.videoHeight*scale;
        context.drawImage(reader,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
        thumbnails.push(canvas.toDataURL('image/webp',.68));
        if (thumbnails.length<count) next();
        else {setPreview({src,thumbnails});reader.removeAttribute('src');reader.load();}
      } catch {
        reader.removeAttribute('src');reader.load();
      }
    };
    reader.preload='auto';reader.muted=true;reader.playsInline=true;
    reader.onloadeddata=next;
    reader.src=src;
    return ()=>{reader.onloadeddata=null;reader.onseeked=null;reader.removeAttribute('src');reader.load();};
  },[src,duration]);
  return preview&&preview.src===src?preview.thumbnails:[];
}

function initialMarks(exercise) {
  const cuts=exercise.stageCuts?.[0];
  const isStatic=exercise.exerciseType==='static';
  const count=cuts?.[0]?cuts[0].length+(isStatic?0:exercise.stageZero?0:1):(isStatic?1:3);
  const offset=exercise.viewOffsets?.[0]??0;
  const rows=exercise.windows?.[0]?.map(([start,end],i)=>{
    const middle=cuts?.[i]??Array.from({length:count-1},(_,j)=>start+(end-start)*(j+1)/count);
    const edges=[start,...middle,end].map(time=>seconds(time+offset));
    if (!exercise.stageZero&&!isStatic) edges.splice(1,0,null);
    if (isStatic&&exercise.stageZero) edges.shift();
    return edges;
  });
  return {count:isStatic&&exercise.stageZero?count-1:count,rows:rows??Array.from({length:initialRepeats},()=>blank(count))};
}

function filmedParts(rows,offset=0) {
  return rows.flatMap((row,repeat)=>row.slice(1).flatMap((end,index)=>
    end!==null&&row[index]!==null?[{repeat,stage:index,start:seconds(row[index]+offset),end:seconds(end+offset)}]:[]));
}

export function ReferenceTimeline({exercise,files,urls,live,disabled,onFile,onAnalyze,onReset,marking}) {
  const initial=useRef(initialMarks(exercise)).current;
  const id=useId();
  const [stageCount,setStageCount]=useState(initial.count);
  const [exerciseType,setExerciseType]=useState(exercise.exerciseType??'dynamic');
  const [holdDurations,setHoldDurations]=useState(exercise.holdDurations??Array(6).fill(10));
  const [referenceRows,setReferenceRows]=useState(initial.rows);
  const isStatic=(marking?.exerciseType??exerciseType)==='static';
  const modeMarks=useRef({});
  const rows=marking?.rows??referenceRows;
  const setRows=setReferenceRows;
  const [referenceOffsets,setReferenceOffsets]=useState(()=>[0,1].map(view=>exercise.viewOffsets?.[(exercise.viewIndices??[0,1]).indexOf(view)]??0));
  const offsets=marking?.offsets??referenceOffsets;
  const setOffsets=marking?.onOffsets??setReferenceOffsets;
  const [durations,setDurations]=useState([0,0]);
  const [open,setOpen]=useState(0);
  const [tool,setTool]=useState('cursor');
  const [armed,setArmed]=useState(null);
  const [selected,setSelected]=useState(null);
  const [cursor,setCursor]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [history,setHistory]=useState([]);
  const [message,setMessage]=useState('');
  const [mediaErrors,setMediaErrors]=useState(['','']);
  const players=useRef([]);
  const drag=useRef(null);
  const boundaryDrag=useRef(null);
  const frame=useRef(0);
  const stageElapsed=useRef(0);
  const playSequence=useRef(0);
  const front=useSource(files[0],urls[0]);
  const side=useSource(files[1],urls[1]);
  const sources=[front,side];
  useEffect(()=>{
    const cleanups=[front,side].map((src,view)=>{
      setDurations(current=>current.map((value,index)=>index===view?0:value));
      setMediaErrors(current=>current.map((value,index)=>index===view?'':value));
      if (!src) return ()=>{};
      const probe=document.createElement('video');
      probe.preload='auto';probe.muted=true;probe.playsInline=true;
      function readDuration() {
        const duration=Number.isFinite(probe.duration)?probe.duration:probe.seekable.length?probe.seekable.end(probe.seekable.length-1):0;
        if (duration>0) {
          setDurations(current=>current.map((value,index)=>index===view?duration:value));
          marking?.onDuration(view,duration);
        }
      }
      probe.onloadedmetadata=()=>{
        readDuration();
        if (probe.duration===Infinity) probe.currentTime=1e9;
      };
      probe.ondurationchange=readDuration;
      probe.onloadeddata=readDuration;
      probe.onseeked=readDuration;
      probe.onerror=()=>setMediaErrors(current=>current.map((value,index)=>index===view?
        'Браузер не зміг прочитати відео. Використайте MP4 з кодеком H.264 або WebM. Перевірте, що файл відкривається у цьому браузері.':value));
      probe.src=src;
      return ()=>{
        probe.onloadedmetadata=null;probe.ondurationchange=null;probe.onloadeddata=null;probe.onseeked=null;probe.onerror=null;
        probe.removeAttribute('src');probe.load();
      };
    });
    return ()=>cleanups.forEach(cleanup=>cleanup());
  },[front,side]);
  const thumbnails=[useFilmFrames(front,durations[0]),useFilmFrames(side,durations[1])];
  const active=marking?.active??[0,1].filter(view=>files[view]||urls[view]);
  const edited=marking?.edited??active;
  const available=edited.length>0&&edited.every(view=>!!sources[view]&&durations[view]>0);
  const lower=Math.max(...edited.map(view=>offsets[view]??0));
  const upper=Math.min(...edited.map(view=>(offsets[view]??0)+durations[view]),3600);
  const span=Math.max(1,Math.ceil(Math.max(...active.map(view=>(offsets[view]??0)+durations[view])))+(live||marking?0:2));
  const ticks=Array.from({length:7},(_,i)=>span*i/6);
  const trackParts=view=>filmedParts(marking.trackRows[view],offsets[view]);
  const parts=marking?trackParts(marking.view):filmedParts(rows);
  const canAnalyze=!marking&&available&&(!isStatic||holdDurations.slice(0,stageCount+1).every(value=>Number.isFinite(value)&&value>=1&&value<=3600))&&rows.every((row,index)=>
    row[0]!==null&&row[0]>=lower-.0001&&(!index||row[0]>=rows[index-1].at(-1))&&
    row.at(-1)!==null&&row.at(-1)<=upper+.0001&&row.at(-1)-row[0]+.0001>=.6&&row.at(-1)-row[0]<=60&&
    row.slice(1).every((time,i)=>time!==null&&row[i]!==null&&time-row[i]>=step-.0001));
  const selectedView=selected?.view??marking?.view;
  const activePart=selected&&(!marking||selected.entry===marking.entry)&&(marking&&selectedView!==marking.view?trackParts(selectedView):parts)
    .find(part=>part.repeat===selected.repeat&&part.stage===selected.stage);
  const previewClips=marking&&activePart?active.map(view=>offlineStageClip(marking.trackRows,marking.trackPhases,view,selected)):null;
  const openRepeat=rows[open]?open:0;
  const labelStage=(index,view=marking?.view)=>isStatic?`Утримання ${index+1}`:marking?marking.trackPhases[view][index]?.name:stageLabel(index);

  function pause() {
    playSequence.current++;
    cancelAnimationFrame(frame.current);
    players.current.forEach(video=>video?.pause());
    setPlaying(false);
  }
  useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);
  useEffect(()=>{
    if (marking) {setArmed(null);setMessage('');}
  },[marking?.modeView,marking?.view]);
  useEffect(()=>{
    if (!marking?.entry) return;
    pause();setOpen(0);setHistory([]);setSelected(null);setArmed(null);setMessage('');
  },[marking?.entry]);

  function seek(time,clearSelection=true) {
    const next=seconds(Math.max(0,Math.min(span,time)));
    setCursor(next);
    if (clearSelection) {setSelected(null);stageElapsed.current=0;}
    for (const view of active) {
      const video=players.current[view];
      if (video&&video.readyState>=1&&durations[view]>0)
        video.currentTime=Math.max(0,Math.min(durations[view],next-(offsets[view]??0)));
    }
  }
  useEffect(()=>{
    if (!marking||!available) return;
    if (activePart) setCursor(Math.min(activePart.end,activePart.start+stageElapsed.current));
    else seek(cursor,false);
  },[available,offsets]);

  function selectPart(part,view) {
    setOpen(part.repeat);
    setSelected({...part,view,entry:marking?.entry});
    stageElapsed.current=0;
    if (!marking) {seek(part.start,false);return;}
    setCursor(part.start);
    for (const track of active) {
      const clip=offlineStageClip(marking.trackRows,marking.trackPhases,track,{...part,view});
      const video=players.current[track];
      if (clip&&video?.readyState>=1) video.currentTime=clip.start;
    }
  }

  function noteChange() {
    setHistory(stack=>[...stack.slice(-29),{rows,offsets,stageCount,open:openRepeat,trackRows:marking?.trackRows}]);
  }

  function changeFile(view,event) {
    modeMarks.current={};
    pause();
    onFile(view,event.target.files[0]??null);
    setDurations(previous=>previous.map((value,index)=>index===view?0:value));
    setRows(Array.from({length:initialRepeats},()=>blank(stageCount)));
    setSelected(null);setArmed(null);setOpen(0);setHistory([]);setMessage('');
  }

  function setDuration(view,video) {
    if (Number.isFinite(video.duration)&&video.duration>0) {
      setDurations(current=>current.map((value,index)=>index===view?video.duration:value));
      marking?.onDuration(view,video.duration);
    }
  }

  function markAt(time,target=armed,remember=true) {
    if (disabled) return;
    if (!target) {setMessage(isStatic?'Оберіть контрольну точку під потрібним повтором.':'Оберіть межу етапу під потрібним повтором.');return;}
    if (!available) {setMessage('Дочекайтеся зчитування тривалості вибраних відеодоріжок.');return;}
    const {repeat,slot}=target;
    if (marking) {
      const source=target.view??marking.view;
      if (!edited.includes(source)) return;
      const targets=offlineBoundaryTargets(marking.trackPhases,edited,source,slot);
      if (targets.length!==edited.length) {
        setMessage('Межі цього етапу відрізняються між ракурсами. Розмітьте їх окремо.');
        return;
      }
      const next=markOfflineBoundary(marking.trackRows,durations,offsets,targets,repeat,time);
      if (!next) {
        setMessage('Виберіть кадр між сусідніми межами в межах потрібних відеодоріжок.');
        return;
      }
      if (remember) noteChange();
      marking.onChange(next);
      setSelected(null);
      setMessage('');
      return true;
    }
    const row=rows[repeat];
    const prior=slot?row[slot-1]:repeat?(rows[repeat-1].at(-1)??Infinity):lower;
    const following=row.slice(slot+1).find(boundary=>boundary!==null);
    const nextRepeat=rows[repeat+1]?.[0]??upper;
    const min=slot?(prior===null?Infinity:prior+step):Math.max(lower,prior);
    const max=Math.min(upper,following===undefined?nextRepeat:following-step);
    if (time<min-.0001||time>max+.0001) {
      setMessage(isStatic?'Між сусідніми контрольними точками має бути щонайменше 0,25 с.':'Оберіть кадр між сусідніми межами, де є всі записи. Етап має тривати щонайменше 0,25 с.');
      return;
    }
    if (remember) noteChange();
    setRows(current=>current.map((item,i)=>i===repeat?item.map((value,j)=>j===slot?time:value):item));
    setSelected(slot?{repeat,stage:slot-1}:null);
    setMessage('');
    return true;
  }

  function laneClick(event,view) {
    if (disabled) return;
    const bounds=event.currentTarget.closest('.reference-lane').getBoundingClientRect();
    const sourceOffset=offsets[view]??0;
    const keyboard=event.detail===0&&!event.nativeEvent?.pointerType&&event.clientX===0&&event.clientY===0;
    const time=keyboard?cursor:seconds(Math.max(0,(event.clientX-bounds.left)/bounds.width*span));
    if (tool==='cut') {
      if (!edited.includes(view)) {setMessage('Оберіть доріжку в полі «Нарізка доріжок».');return;}
      if (!armed) {setMessage(isStatic?'Спочатку виберіть контрольну точку під потрібним повтором.':'Спочатку виберіть етап під потрібним повтором.');return;}
      if (time<sourceOffset||time>sourceOffset+durations[view]) {setMessage('Поставте межу безпосередньо на відеодоріжці.');return;}
      pause();seek(time);markAt(time);
      return;
    }
    pause();
    const part=keyboard?null:(marking?trackParts(view):parts).find(item=>time>=item.start&&time<item.end);
    if (part) {
      selectPart(part,view);
    } else seek(time);
  }
  function enableCut() {
    pause();setTool('cut');setSelected(null);setMessage('');
    if (!armed) {
      const slot=rows[openRepeat].findIndex(value=>value===null);
      setArmed({repeat:openRepeat,slot:slot<0?0:slot,view:marking?.view});
    }
  }
  function moveBoundary(event,target) {
    if (!boundaryDrag.current) return;
    const {left,width}=boundaryDrag.current;
    const time=seconds((event.clientX-left)/width*span);
    if (markAt(time,target,false)) seek(time,false);
  }

  function shiftStart(event,view) {
    if (live||disabled||!marking&&tool!=='cursor'||event.button!==0) return;
    const lane=event.currentTarget.closest('.reference-lane');
    drag.current={x:event.clientX,view,offsets,scale:span/lane.getBoundingClientRect().width,moved:false};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function shiftMove(event) {
    const move=drag.current;
    if (!move) return;
    const delta=event.clientX-move.x;
    if (!move.moved) {
      if(Math.abs(delta)<4)return;
      pause();noteChange();move.moved=true;
    }
    if (marking) {
      setOffsets(moveOfflineTrack(move.offsets,durations[move.view],move.view,delta*move.scale));
      return;
    }
    const next=seconds(Math.max(0,Math.min(3600-durations[move.view],(move.offsets[move.view]??0)+delta*move.scale)));
    setOffsets(current=>[0,1].map(view=>view===move.view?next:current[view]??0));
  }
  function shiftKey(event,view) {
    if(live||disabled||!marking&&tool!=='cursor'||!['ArrowLeft','ArrowRight'].includes(event.key))return;
    event.preventDefault();pause();noteChange();
    const delta=event.key==='ArrowRight'?.1:-.1;
    if (marking) {
      setOffsets(moveOfflineTrack(offsets,durations[view],view,delta));
      return;
    }
    const next=seconds(Math.max(0,Math.min(3600-durations[view],(offsets[view]??0)+delta)));
    setOffsets(current=>[0,1].map(index=>index===view?next:current[index]??0));
  }

  function play() {
    if (playing) {pause();return;}
    if (marking) {if (activePart) playOfflineStage();return;}
    if (!activePart) return;
    const from=cursor>=activePart.start&&cursor<activePart.end?cursor:activePart.start;
    seek(from,false);
    const started=performance.now();
    const clips=active.flatMap(view=>{
      const video=players.current[view];
      const start=activePart.start-(offsets[view]??0);
      const end=Math.min(activePart.end,durations[view]+(offsets[view]??0))-(offsets[view]??0);
      const position=start+from-activePart.start;
      if (!video||position<0||position>=end) return [];
      video.currentTime=position;
      video.play().catch(()=>{setMessage('Не вдалося відтворити запис.');pause();});
      return [{video,remaining:end-position,end}];
    });
    if (!clips.length) return;
    const length=Math.max(...clips.map(clip=>clip.remaining));
    setPlaying(true);
    function tick(now) {
      const elapsed=(now-started)/1000;
      setCursor(Math.min(activePart.end,from+elapsed));
      for (const clip of clips) {
        if (elapsed>=clip.remaining&&!clip.video.paused) {
          clip.video.pause();
          clip.video.currentTime=clip.end;
        }
      }
      if (elapsed>=length) {pause();return;}
      frame.current=requestAnimationFrame(tick);
    }
    frame.current=requestAnimationFrame(tick);
  }
  function playOfflineStage() {
    const clips=active.flatMap((view,index)=>{
      const clip=previewClips[index],video=players.current[view];
      return clip&&video?[{...clip,video,length:clip.end-clip.start}]:[];
    });
    const length=Math.max(0,...clips.map(clip=>clip.length));
    if (!length) return;
    const from=stageElapsed.current<length?stageElapsed.current:0;
    const started=performance.now();
    const sequence=++playSequence.current;
    setPlaying(true);
    for (const clip of clips) {
      clip.video.currentTime=Math.min(clip.end,clip.start+from);
      if (from>=clip.length) continue;
      clip.video.play().catch(()=>{
        if (sequence!==playSequence.current) return;
        pause();setMessage('Не вдалося відтворити фрагмент.');
      });
    }
    function tick(now) {
      const elapsed=stageElapsed.current=Math.min(length,from+(now-started)/1000);
      setCursor(Math.min(activePart.end,activePart.start+elapsed));
      for (const clip of clips) {
        const time=Math.min(clip.end,clip.start+elapsed);
        if (elapsed>=clip.length||clip.video.currentTime>=clip.end) {
          if (!clip.video.paused||clip.video.currentTime!==clip.end) {
            clip.video.pause();
            clip.video.currentTime=clip.end;
          }
        } else if (!clip.video.seeking&&Math.abs(clip.video.currentTime-time)>.25) clip.video.currentTime=time;
      }
      if (elapsed>=length) {pause();return;}
      frame.current=requestAnimationFrame(tick);
    }
    frame.current=requestAnimationFrame(tick);
  }

  function removeRepeat() {
    if(marking||disabled||rows.length<=1)return;
    noteChange();pause();
    const next=rows.filter((_,index)=>index!==openRepeat);
    setRows(next);setOpen(Math.min(openRepeat,next.length-1));
    setSelected(null);setArmed(null);stageElapsed.current=0;
    setMessage(`Повтор ${openRepeat+1} видалено. Дію можна скасувати кнопкою зі стрілкою назад.`);
  }

  function changeType(next) {
    if(next===exerciseType)return;
    pause();
    modeMarks.current[exerciseType]={rows:referenceRows,count:stageCount,holds:holdDurations};
    const saved=modeMarks.current[next],count=saved?.count??(next==='static'?1:3);
    setExerciseType(next);setStageCount(count);
    setRows(saved?.rows??Array.from({length:rows.length},()=>blank(count)));
    setHoldDurations(saved?.holds??Array(6).fill(10));
    setArmed(null);setSelected(null);setOpen(0);setHistory([]);setMessage('');setTool('cursor');
  }

  function setCount(count) {
    noteChange();pause();setStageCount(count);
    setRows(current=>current.map(row=>[row[0],...Array.from({length:count},(_,i)=>i<row.length-2?row[i+1]:null),row.at(-1)]));
    setArmed(null);setSelected(null);setMessage('');
  }

  function submit() {
    if(!canAnalyze||disabled)return;
    pause();
    const viewOffsets=active.map(view=>offsets[view]??0);
    const repeats=viewOffsets.map(offset=>rows.map(row=>({
      start:seconds(row[0]-offset),end:seconds(row.at(-1)-offset),cuts:row.slice(1,-1).map(time=>seconds(time-offset)),
    })));
    onAnalyze({repeats,viewOffsets,viewIndices:active,stageZero:!isStatic,exerciseType,holdDurations:holdDurations.slice(0,isStatic?stageCount+1:stageCount)});
  }

  return <section className="reference-workbench" data-static={exerciseType==='static'||marking?.exerciseType==='static'} data-offline={!!marking} aria-label="Нарізка запису">
    {!marking&&<div className="motion-section-head"><h2>Нарізка запису</h2><label>Тип вправи<select value={exerciseType} disabled={disabled} onChange={event=>changeType(event.target.value)}><option value="dynamic">Динамічна</option><option value="static">Статична</option></select></label><div className="reference-tools">
      {live?<button type="button" className={outline} onClick={onReset} disabled={disabled}>Скинути запис</button>:
        <div className="reference-files">{viewKeys.map((key,view)=><label key={key}>{viewLabels[key]}
          <input type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={event=>changeFile(view,event)} disabled={disabled}/>
        </label>)}</div>}
      </div>
    </div>}
    {active.map(view=>mediaErrors[view]&&<p key={view} className="work-alert" role="alert">{viewLabels[viewKeys[view]]} · {mediaErrors[view]}</p>)}
    <div className="reference-workspace">
      <section className="reference-repeat-bin" aria-label={isStatic?'Повтори та контрольні точки':'Повтори та етапи'}>
        {marking?.repeatHeader}
        <div className="reference-repeat-header">
          <h3>Повтори</h3>
          {marking?<small>{marking.trackPhases[marking.view].length} {isStatic?'утримань':'етапів'}</small>:<label>{isStatic?'Кількість контрольних точок':'Основних етапів'}<select value={isStatic?stageCount+2:stageCount} disabled={disabled} onChange={event=>setCount(Number(event.target.value)-(isStatic?2:0))}>
            {(isStatic?[2,3,4,5,6,7]:[1,2,3,4,5,6]).map(count=><option key={count}>{count}</option>)}
          </select></label>}
        </div>
        <div className="reference-repeat-list" role="group" aria-label="Вибір повтору">
          {rows.map((_,repeat)=><button type="button" key={repeat} className={outline} aria-pressed={openRepeat===repeat}
            aria-controls={id+'-stages'} onClick={()=>{pause();setOpen(repeat);setSelected(null);setArmed(null);setMessage('');if(rows[repeat][0]!==null)seek(rows[repeat][0]+(marking?offsets[marking.view]:0));}}>
            Повтор {repeat+1}
          </button>)}
          {!marking&&<button type="button" className="button button-small reference-repeat-add" disabled={disabled||rows.length>=maxRepeats}
            onClick={()=>{noteChange();setRows(current=>[...current,blank(stageCount)]);setOpen(rows.length);setArmed(null);setMessage('');}}>
            <Plus size={16} aria-hidden="true"/> Додати повтор
          </button>}
          {!marking&&<button type="button" className={outline} disabled={disabled||rows.length<=1} onClick={removeRepeat}
            title={rows.length<=1?'Для еталона потрібен хоча б один повтор':undefined}>
            <Trash2 size={16} aria-hidden="true"/> Видалити повтор {openRepeat+1}
          </button>}
        </div>
        <ol className="reference-stage-list" id={id+'-stages'} aria-label={`${isStatic?'Контрольні точки':'Етапи'} повтору ${openRepeat+1}`}>
          {rows[openRepeat].map((time,slot)=>{
            const preview=marking&&tool==='cursor'&&slot?parts.find(part=>part.repeat===openRepeat&&part.stage===slot-1):null;
            return <li key={slot}>
            <button type="button" className={outline} disabled={disabled||marking&&!edited.length}
              aria-pressed={preview?activePart?.repeat===openRepeat&&activePart?.stage===slot-1&&selectedView===marking.view:
                tool==='cut'&&armed?.repeat===openRepeat&&armed.slot===slot}
              onClick={()=>{pause();setMessage('');
                if(preview){selectPart(preview,marking.view);return;}
                setArmed({repeat:openRepeat,slot,view:marking?.view});setTool('cut');
                if(time!==null)seek(time+(marking?offsets[marking.view]:0));}}>
              <span>{isStatic?`◆ Точка ${slot+1}`:slot?(marking&&!preview?`Кінець · ${labelStage(slot-1)}`:labelStage(slot-1)):'Початок повтору'}</span>
              <span className="reference-stage-time">{timeLabel(time===null?null:time+(marking?offsets[marking.view]:0))}</span>
            </button>
          </li>;})}
        </ol>
        {!marking&&isStatic&&<div className="static-duration-fields"><p>Поставте контрольні точки на відеодоріжках. Задайте час утримання між сусідніми точками.</p>{Array.from({length:stageCount+1},(_,index)=><label key={index}>Точки {index+1}–{index+2} · утримання, с<input type="number" min="1" max="3600" disabled={disabled} value={holdDurations[index]??10} onChange={event=>setHoldDurations(current=>current.map((value,i)=>i===index?Number(event.target.value):value))}/></label>)}</div>}
        {marking&&<div className="work-actions">
          <button type="button" className={outline} disabled={disabled||!edited.some(view=>marking.trackRows[view][openRepeat].some(time=>time!==null))} onClick={()=>{
            noteChange();pause();
            marking.onChange(marking.trackRows.map((track,view)=>edited.includes(view)?
              track.map((row,index)=>index===openRepeat?row.map(()=>null):row):track));
            setArmed(null);setSelected(null);
          }}>Очистити повтор</button>
        </div>}
      </section>
      <section className="reference-timeline-panel" aria-label="Монтажна шкала">
        <div className="motion-section-head"><h3>Монтажна шкала</h3>
          <div className="reference-tools">
            <button type="button" className={outline} aria-pressed={tool==='cursor'} disabled={disabled}
              onClick={()=>{setTool('cursor');setMessage('');}}><MousePointer2 size={16}/> Курсор</button>
            <button type="button" className={outline} aria-pressed={tool==='cut'} disabled={disabled}
              onClick={enableCut}><Scissors size={16}/> Ножиці</button>
            <button type="button" className={outline} aria-label="Скасувати останню дію" disabled={disabled||!history.length}
              onClick={()=>{const previous=history.at(-1);pause();if(marking) marking.onChange(previous.trackRows);else setRows(previous.rows);setOffsets(previous.offsets);setStageCount(previous.stageCount);setOpen(previous.open??0);
                setHistory(history.slice(0,-1));setSelected(null);setArmed(null);setMessage('');}}><Undo2 size={16}/></button>
          </div>
        </div>
        <div className="reference-timeline">
          <label className="reference-track-name" htmlFor={id+'-playhead'}>Курсор <output>{timeLabel(cursor)}</output></label>
          <div className="reference-ruler">
            <div aria-hidden="true">{ticks.map((time,i)=><span key={i} style={{left:i/6*100+'%'}}>{Math.round(time)}</span>)}</div>
            <input aria-label="Курсор на часовій шкалі" id={id+'-playhead'} type="range" min="0" max={span} step=".01"
              value={Math.min(cursor,span)} disabled={disabled||!available} onChange={event=>{pause();seek(Number(event.target.value));}}/>
          </div>
          {active.map(view=><div className="reference-track-row" key={view}>
            <div className="reference-track-name"><strong>{view===0?'Фронтальний':'Бічний'}</strong>
              <small>{live?'Спільний старт':`Зсув +${timeLabel(offsets[view]??0)}`}</small></div>
            <div className="reference-lane" data-cut={tool==='cut'} data-view={viewKeys[view]}>
              <button type="button" className="reference-lane-target" disabled={disabled||!durations[view]}
                aria-label={`${viewLabels[viewKeys[view]]}. ${tool==='cut'?'Поставити межу':'Переглянути кадр'} в позиції курсора`}
                onClick={event=>laneClick(event,view)}/>
              {durations[view]>0&&<div className="reference-film" style={{left:(offsets[view]??0)/span*100+'%',width:durations[view]/span*100+'%'}}>
                <button type="button" className="reference-drag" data-drag-handle disabled={disabled}
                  aria-label={`Зсув: ${viewLabels[viewKeys[view]]}`}
                  onClick={event=>{if(tool==='cut')laneClick(event,view);}}
                  onPointerDown={event=>{if(tool!=='cut')shiftStart(event,view);}} onPointerMove={shiftMove}
                  onLostPointerCapture={()=>{drag.current=null;}}
                  onKeyDown={event=>shiftKey(event,view)}>
                  <GripHorizontal size={14}/>{files[view]?.name??viewLabels[viewKeys[view]]}
                </button>
                <button className="reference-film-target" type="button" disabled={disabled} onClick={event=>laneClick(event,view)}
                  aria-label={`${viewLabels[viewKeys[view]]}. ${tool==='cut'?'Поставити межу':'Переглянути кадр'} в позиції курсора`}>
                  {thumbnails[view].map((src,index)=><img key={index} alt="" src={src} draggable="false"/>)}
                </button>
              </div>}
              {(marking?trackParts(view):parts).map(part=><button key={`${part.repeat}-${part.stage}`} className="reference-part" type="button" disabled={disabled}
                aria-label={`Повтор ${part.repeat+1} · ${labelStage(part.stage,view)}`}
                aria-pressed={activePart?.repeat===part.repeat&&(marking?previewClips[active.indexOf(view)]?.stage===part.stage:activePart.stage===part.stage)}
                data-active={marking&&activePart?.repeat===part.repeat&&previewClips[active.indexOf(view)]?.stage===part.stage}
                style={{left:part.start/span*100+'%',width:(part.end-part.start)/span*100+'%'}}
                onClick={event=>{if(tool==='cut')return laneClick(event,view);pause();selectPart(part,view);}}>
                {isStatic?`◆ ${part.stage+1}–${part.stage+2}`:marking?labelStage(part.stage,view):`${part.repeat+1}·${part.stage}`}
              </button>)}
              {(marking?marking.trackRows[view]:rows).map((row,repeat)=>row.map((time,slot)=>{
                if (time===null) return null;
                const offset=offsets[view]??0;
                const position=marking?seconds(time+offset):time;
                if (position<offset||position>offset+durations[view]+.0001) return null;
                const key=`${repeat}-${slot}`,style={left:position/span*100+'%'};
                if (!marking||!edited.includes(view)||openRepeat!==repeat) return <i key={key} className="reference-boundary" style={style}/>;
                const target={repeat,slot,view};
                return <button key={key} type="button" className="reference-boundary reference-boundary-handle"
                  style={style} data-boundary-handle disabled={disabled||!available}
                  aria-label={`Повтор ${repeat+1} · ${slot?`Кінець · ${labelStage(slot-1,view)}`:'Початок'} · ${timeLabel(position)}`}
                  onPointerDown={event=>{
                    if (event.button!==0) return;
                    pause();noteChange();setArmed(target);
                    boundaryDrag.current=event.currentTarget.closest('.reference-lane').getBoundingClientRect();
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }} onPointerMove={event=>moveBoundary(event,target)}
                  onLostPointerCapture={()=>{boundaryDrag.current=null;}}
                  onKeyDown={event=>{
                    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
                    event.preventDefault();pause();setArmed(target);
                    const next=seconds(position+(event.key==='ArrowRight'?.1:-.1));
                    if(markAt(next,target))seek(next,false);
                  }}/>;
              }))}
              <i className="reference-needle" style={{left:Math.min(cursor,span)/span*100+'%'}}/>
            </div>
          </div>)}
        </div>
        <p className="motion-note" role="status">{message||(isStatic&&available?(tool==='cut'?(armed?`Повтор ${armed.repeat+1} · точка ${armed.slot+1}. Натисніть на відеодоріжці.`:'Оберіть контрольну точку під повтором.'):'Переміщуйте курсор або виберіть утримання для перегляду.') : !available?'Додайте записи й дочекайтеся їх завантаження.':tool==='cut'?
          (armed?`Повтор ${armed.repeat+1} · ${marking?(armed.slot?`кінець «${labelStage(armed.slot-1,armed.view)}»`:'початок'):
            armed.slot===1?'межа, з якої починається рух':armed.slot?`межа після етапу ${armed.slot-1}`:'початок у вихідному положенні'}. Натисніть на відеодоріжці.`:'Оберіть етап під потрібним повтором.'):
          marking?'Перетягніть назву відео, щоб зсунути його доріжку. Виберіть фрагмент для перегляду етапу.':'Перетягніть курсор на шкалі або виберіть готовий фрагмент.')}</p>
      </section>
    </div>
    <section className="reference-clip-preview" aria-label="Перегляд записів">
      <div className="motion-section-head">
        <h3>{activePart?`Повтор ${activePart.repeat+1} · ${labelStage(activePart.stage,selectedView)}`:marking?'Кадри на шкалі':'Кадр на шкалі'}</h3>
        <div className="reference-tools">
          {marking&&activePart&&<button type="button" className={outline} disabled={disabled}
            onClick={()=>{pause();seek(cursor);}}>До кадрів шкали</button>}
          {(!marking||activePart)&&<button type="button" className={outline} disabled={disabled||!activePart||(marking&&!available)}
            onClick={play}>{playing?'Пауза':marking?(isStatic?'Відтворити утримання':'Відтворити етап'):'Пуск'}</button>}
        </div>
      </div>
      <div className="motion-views" data-single={active.length===1}>{active.map((view,index)=>{
        const clip=previewClips?.[index];
        const local=cursor-offsets[view];
        const outside=marking&&durations[view]>0&&(activePart?!clip:local<0||local>durations[view]+.0001);
        return <figure key={view}>
        <figcaption>{viewLabels[viewKeys[view]]}{clip&&` · ${timeLabel(clip.start)} – ${timeLabel(clip.end)}`}</figcaption>
        {sources[view]&&<video key={sources[view]} ref={video=>{players.current[view]=video;}} src={sources[view]} muted playsInline preload="auto" hidden={outside}
          aria-label={viewLabels[viewKeys[view]]} onDurationChange={event=>setDuration(view,event.currentTarget)}
          onLoadedMetadata={event=>{
            const video=event.currentTarget;
            if(video.duration===Infinity) {
              video.addEventListener('seeked',()=>{if(video.isConnected)video.currentTime=0;},{once:true});
              video.currentTime=1e9;
            } else setDuration(view,video);
          }} />}
        {(!sources[view]||outside)&&<div className="motion-video-empty">{!sources[view]?'Додайте відео цього ракурсу':
          activePart?'Цей етап у ракурсі ще не розмічено':'За межами запису'}</div>}
      </figure>;})}</div>
    </section>
    {!marking&&<div className="work-actions"><button type="button" className="button button-dark button-small" onClick={submit}
      disabled={!canAnalyze||disabled}>Усереднити 2D-скелети</button></div>}
  </section>;
}
