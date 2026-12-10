import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Rotate3D, Square, Volume2 } from 'lucide-react';
import { ReferenceSkeleton } from './ReferenceSkeleton';
import { viewKeys, viewLabels } from './MotionViews';
import { referenceIntro, referenceJointsAt } from './reference-annotations';
import { demonstrationTrack, startingPoseTrack } from './reference-demonstration';
import { enableReferenceAudio, speakReferenceRule } from './reference-speech';
import { mirrorBodyWords, startingPositions } from '../../server/reference-options.js';
import { tempoAnnouncement, tempoDurationFactor } from '../../server/exercise-tempo.js';
import { jointAccommodation, withoutAbsentTrack } from '../../server/limb-accommodations.js';

const outline='button button-outline button-small';
const primary='button button-dark button-small';
const posePause=1500;

function wait(ms,signal) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}

function timeAt(track,frame) {
  return track.frameTimes?.[frame]??track.duration*frame/Math.max(1,track.frames.length-1);
}

function RulePlay({label,onClick}) {
  return <button type="button" className={outline} aria-label={label} title={label} onClick={onClick}><Play size={15}/></button>;
}

export function ReferenceIntroduction({exercise,autoSpeak=false,fullExercise=false,silentPreview=false,sessionDemo=false,onReading,onFinished}) {
  const {tracks,rules,stages,description,initial}=useMemo(()=>{
    const filtered=exercise.accommodations?{...exercise,views:exercise.views?.map(track=>track&&({...track,
      accents:track.accents?.filter(note=>note.joints.every(joint=>!jointAccommodation(joint,exercise.accommodations))),
    }))}:exercise;
    const intro=referenceIntro(filtered);
    return fullExercise?{...intro,tracks:(exercise.views??[]).flatMap((track,view)=>track?.frames?.length?[{...track,view}]:[])}:intro;
  },[exercise,fullExercise]);
  const overview=useMemo(()=>exercise.startingPosition?tracks.map(track=>withoutAbsentTrack(
    startingPoseTrack(track.view,exercise.startingPosition),exercise.accommodations)):[],[exercise.startingPosition,exercise.accommodations,tracks]);
  const models=useMemo(()=>tracks.map(track=>withoutAbsentTrack(demonstrationTrack(track),exercise.accommodations)),[tracks,exercise.accommodations]);
  const source=tracks.find(track=>track.frames.length>1);
  const playlist=exercise.exerciseType==='static'&&fullExercise?stages.filter(stage=>stage.holdSeconds>0).map(stage=>({scope:'pose',frame:stage.frame,view:stage.entries[0]?.view??tracks[0]?.view,visibleViews:[...new Set(stage.entries.flatMap(entry=>entry.visibleViews??[]))],holdSeconds:stage.holdSeconds,label:[stage.name,stage.intro?.label,...stage.entries.map(entry=>entry.label)].filter(Boolean).join('. ')})):fullExercise&&source?[{scope:'interval',frame:0,endFrame:source.frames.length-1,view:source.view,
    visibleViews:tracks.map(track=>track.view),fullMotion:true,label:sessionDemo?
      [exercise.exerciseType==='static'?'Статична вправа. Утримуйте позу протягом указаного часу.':tempoAnnouncement(exercise.tempo),'Подивіться, як виконувати вправу.',mirrorBodyWords(description?.label??'')].filter(Boolean).join(' '):null},
    ...(sessionDemo?[]:rules)]:rules;
  const [rule,setRule]=useState(null);
  const [frame,setFrame]=useState(initial);
  const [motion,setMotion]=useState(null);
  const [rotating,setRotating]=useState(false);
  const [phase,setPhase]=useState('idle');
  const [silent,setSilent]=useState(false);
  const [message,setMessage]=useState('');
  const playback=useRef(null),fullVoiceRuns=useRef(0),finished=useRef(onFinished),reading=useRef(onReading);
  finished.current=onFinished;
  reading.current=onReading;
  const playing=phase!=='idle';
  const useOverview=rule?.view===undefined&&overview.length>0;
  const visible=useOverview?overview:rule?.view===undefined?models:models.filter(track=>rule.visibleViews.includes(track.view));

  function stop() {
    playback.current?.abort();
    playback.current=null;
    setPhase('idle');setSilent(false);setMotion(null);
  }

  async function play(items,{audio=true,full=false,automatic=false}={}) {
    stop();setMessage('');
    if (!items.length) {if(full)finished.current?.();return;}
    const run=new AbortController();
    const {signal}=run;
    playback.current=run;
    reading.current?.();
    let withVoice=!silentPreview&&audio&&(!full||fullVoiceRuns.current<2);
    let counted=false;
    setSilent(!withVoice);
    try {
      for (const item of items) {
        signal.throwIfAborted();
        const track=exercise.views?.[item.view];
        const interval=item.scope==='interval';
        setRule(item);setFrame(item.frame);setPhase(withVoice?'preparing':'playing');
        function startMotion(duration) {
          if (interval) setMotion({from:item.frame,to:item.endFrame,track,duration});
        }
        if (item.fullMotion) {
          const duration=(timeAt(track,item.endFrame)-timeAt(track,0))*(sessionDemo?tempoDurationFactor(exercise.tempo):1);
          setPhase('playing');startMotion(duration);
          await Promise.all([
            wait(Math.max(45,1000*duration),signal),
            withVoice&&item.label?speakReferenceRule(item.label,signal,()=>{
              if (!counted) {fullVoiceRuns.current++;counted=true;}
            }).catch(error=>{
              signal.throwIfAborted();setSilent(true);
              if (error.name==='NotAllowedError') setMessage('Увімкніть звук кнопкою озвучення.');
            }):null,
          ]);
          setMotion(null);setFrame(item.endFrame);
          continue;
        }
        let narrated=false;
        if (withVoice) {
          try {
            await speakReferenceRule(item.label,signal,duration=>{
              if (full&&!counted) {fullVoiceRuns.current++;counted=true;}
              setPhase('speaking');startMotion(duration);
            });
            narrated=true;
          } catch(error) {
            signal.throwIfAborted();
            if (automatic&&!counted&&error.name==='NotAllowedError') {
              setMessage('Натисніть «Озвучити правила», щоб увімкнути звук.');
            }
            withVoice=false;setSilent(true);
          }
        }
        if (!narrated) {
          setPhase('playing');setFrame(item.frame);
          startMotion();
          await wait(interval?Math.max(45,1000*(timeAt(track,item.endFrame)-timeAt(track,item.frame))):
            Math.max(1200,Math.min(9000,item.label.length*45)),signal);
        }
        if (interval) {
          setMotion(null);setFrame(item.endFrame);
        } else if (item.scope==='pose') {
          setPhase('hold');
          await wait(item.holdSeconds>0?item.holdSeconds*1000:posePause,signal);
        }
      }
      if (full) finished.current?.();
    } finally {
      if (playback.current===run) stop();
    }
  }

  function begin(items,options) {
    if (!silentPreview&&options?.audio!==false) enableReferenceAudio();
    play(items,options).catch(()=>{});
  }

  useEffect(()=>{
    if (silentPreview) return ()=>playback.current?.abort();
    if (autoSpeak||fullExercise) play(playlist,{audio:autoSpeak,full:true,automatic:true}).catch(()=>{});
    else {stop();finished.current?.();}
    return ()=>playback.current?.abort();
  },[autoSpeak,fullExercise,silentPreview]);

  useEffect(()=>{
    if (!motion) return;
    const {track,from,to}=motion;
    const start=timeAt(track,from),end=timeAt(track,to);
    const duration=motion.duration>0?motion.duration*1000:Math.max(45,(end-start)*1000);
    const started=performance.now();
    let current=from,animation;
    function tick(now) {
      const progress=Math.min(1,(now-started)/duration);
      const time=start+(end-start)*progress;
      while (current<to&&timeAt(track,current+1)<=time+0.00001) current++;
      setFrame(progress===1?to:current);
      if (progress<1) animation=requestAnimationFrame(tick);
    }
    animation=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(animation);
  },[motion]);

  const status={preparing:'Готуємо озвучення…',speaking:'Триває озвучення',hold:'Пауза · утримуйте позу'}[phase];
  return <section className="reference-introduction" aria-label="Демонстрація перед вправою">
    <div className="motion-section-head reference-intro-heading"><div><h2>{silentPreview?'Попередній перегляд вправи':'Перед вправою'}</h2>
      {exercise.name&&<p>{exercise.displayName??exercise.name}</p>}
      {exercise.startingPosition&&<small className="motion-subtle">Вихідне положення · {startingPositions[exercise.startingPosition]}</small>}</div>
      <div className="reference-tools">
        {!!playlist.length&&<button type="button" className={primary} onClick={()=>playing?stop():begin(playlist,{full:true})}>
          {playing?<Square size={16}/>:silentPreview?<Play size={16}/>:<Volume2 size={16}/>}
          {playing?'Зупинити показ':silentPreview?'Переглянути без звуку':fullVoiceRuns.current<2?'Озвучити правила':'Повторити без звуку'}</button>}
        {!silentPreview&&!!tracks.length&&!playing&&fullVoiceRuns.current<2&&<button type="button" className={outline} onClick={()=>begin(playlist,{full:true,audio:false})}>
          <Play size={16}/>Показати без звуку</button>}
        {!!visible.length&&<button type="button" className={outline} aria-pressed={rotating} onClick={()=>setRotating(value=>!value)}>
          <Rotate3D size={16}/>Поворот</button>}
      </div>
    </div>
    <div className="reference-review-layout reference-intro-layout" data-session={sessionDemo}>
      <div className="reference-intro-stage">
        {rule?.fullMotion&&playing&&<p className="motion-subtle">Повне виконання вправи</p>}
        {silent&&<p className="reference-silent" role="status">Показ без звуку</p>}
        {!!visible.length?<div className="motion-views" data-single={visible.length===1}>{visible.map(track=>
          <ReferenceSkeleton key={track.view} track={track} view={track.view} frame={useOverview?0:frame}
            rotating={rotating} selectedPointsOnly={!rule?.fullMotion&&(!silentPreview||Boolean(rule))} joints={rule?.cues?.find(cue=>cue.view===track.view)?.joints??[]}/>)}</div>:
          <p className="motion-subtle">Ракурс з’явиться, коли лікар позначить на ньому точки відстеження.</p>}
        {rotating&&<small className="motion-subtle">Перетягніть скелет для повороту. Для осі Z перетягніть кнопку Z або утримуйте Shift.</small>}
      </div>
      <aside className="motion-edit-card reference-intro-rules" aria-label="Правила виконання">
        <h3>Правила виконання</h3>
        {description&&<p className="reference-intro-description">{description.label}</p>}
        {stages.map(stage=><section key={stage.frame} className="reference-intro-phase">
          <div className="reference-intro-card-head"><h4>{stage.name}</h4>
            <RulePlay label={(silentPreview?'Переглянути етап · ':'Озвучити етап · ')+stage.name} onClick={()=>begin(stage.intro?[stage.intro,...stage.entries]:stage.entries)}/></div>
          {stage.intro&&<p>{stage.intro.label}</p>}
          <ol>{stage.entries.map(item=>{
            const title=item.scope==='interval'?'Відрізок':item.frame<=stage.from?'Початок':item.frame===stage.frame?'Кінець':'Ключова поза';
            return <li key={[item.view,item.scope,item.frame,item.endFrame].join('-')} data-active={rule===item||
              rule?.view===item.view&&rule?.scope===item.scope&&rule?.frame===item.frame&&rule?.endFrame===item.endFrame}>
              <div className="reference-intro-card-head"><strong>{title}</strong>
                <RulePlay label={`${silentPreview?'Переглянути':'Озвучити'} · ${title} · ${stage.name} · кадр ${item.frame}`} onClick={()=>begin([item])}/></div>
              {item.cues.map(cue=><p key={cue.view}>{item.cues.length>1&&<strong>{viewLabels[viewKeys[cue.view]]} — </strong>}{cue.label}</p>)}
            </li>;
          })}</ol>
        </section>)}
        {!sessionDemo&&<div className="reference-intro-status" role="status" data-state={phase}>{message||status}</div>}
      </aside>
      {sessionDemo&&<div className="reference-intro-status" role="status" data-state={phase}>{message||status}</div>}
    </div>
  </section>;
}

export function ReferenceStageExample({exercise,index,accents,once=false}) {
  const models=useMemo(()=>exercise.views.map(track=>track?.frames?.length?
    withoutAbsentTrack(demonstrationTrack(track),exercise.accommodations):null),[exercise.views,exercise.accommodations]);
  const tracks=models.flatMap((track,view)=>accents[view]?.length&&track?[{track,view}]:[]);
  const lead=tracks[0]?.track;
  const from=lead?.phases?.[index-1]?.frame??0;
  const to=lead?.phases?.[index]?.frame??from;
  const isStatic=exercise.exerciseType==='static';
  const [frame,setFrame]=useState(isStatic?to:from);
  const factor=tempoDurationFactor(exercise.tempo);
  useEffect(()=>{
    if (!lead||isStatic||from===to||once&&frame===to) return;
    const next=frame<to?frame+1:from;
    const delay=next===from?1500:Math.max(25,(timeAt(lead,next)-timeAt(lead,frame))*1000*factor);
    const timer=setTimeout(()=>setFrame(next),delay);
    return ()=>clearTimeout(timer);
  },[frame,from,to,lead?.duration,once,factor,isStatic]);
  const progress=to>from?Math.max(0,Math.min(1,(frame-from)/(to-from))):1;
  return <div className="motion-views" data-single={tracks.length===1}>{tracks.map(({track,view})=>{
    const start=track.phases?.[index-1]?.frame??0;
    const end=track.phases?.[index]?.frame??start;
    const current=Math.min(track.frames.length-1,Math.round(start+(end-start)*progress));
    return <ReferenceSkeleton key={view} track={track} view={view} frame={current}
      selectedPointsOnly joints={referenceJointsAt(accents[view],current)}/>;
  })}</div>;
}
