import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Laptop, Video } from 'lucide-react';
import { api } from './api';
import { cameraAnalysisHealth, capture, connectCamera, trackedOverlayJoints } from './camera-utils';
import { cameraFrameLight } from './camera-lighting';
import { viewKeys, viewLabels } from './MotionViews';
import { projectStageTarget, stageAngleBounds } from '../../server/reference-options.js';
import { jointAccommodation, withoutAbsentPoints } from '../../server/limb-accommodations.js';

const outline='button button-outline button-small';
const fresh=()=>({image:null,time:0,source:null,receivedAt:0});
const replace=(items,index,value)=>items.map((item,i)=>i===index?value:item);
const readyFrame=({receivedAt})=>Date.now()-receivedAt<2500;
const sameSource=(a,b)=>a?.deviceId===b?.deviceId&&a?.label===b?.label&&a?.width===b?.width&&a?.height===b?.height;
const orientation=(width,height)=>width&&height?(width>=height?'landscape':'portrait'):'';

function frameLighting(source,context,previous) {
  if (!source||(source.tagName==='VIDEO'?source.readyState<2:!source.complete||!source.naturalWidth)) return null;
  try {
    context.drawImage(source,0,0,16,12);
    return cameraFrameLight(context.getImageData(0,0,16,12).data,16,12,previous);
  } catch {return null;}
}

function StageOverlay({pose,target,accents,passed,showBounds,accommodations,lighting}) {
  const points=withoutAbsentPoints(pose.points,accommodations);
  const guide=projectStageTarget(target,points);
  const goals=guide?.points??{};
  const joints=trackedOverlayJoints(target,accents);
  const ordered=Object.entries(goals).map(([joint,[x,y]])=>{
    const point=points[joint];
    return {joint,x,y,point,optional:target.optionalJoints?.includes(joint),offset:point?Math.hypot(point[0]-x,point[1]-y):0};
  }).sort((a,b)=>b.offset-a.offset);
  const rings=ordered.filter((point,index)=>!ordered.slice(0,index).some(other=>
    other.optional===point.optional&&Math.hypot(other.x-point.x,other.y-point.y)<2));
  return <svg className="session-pins" aria-hidden="true" data-passed={passed} data-lighting={lighting} viewBox={'0 0 '+pose.size.join(' ')}>
    <g className="session-target">
      {rings.map(({joint,x,y,optional,point,offset})=><g key={joint} data-optional={optional||undefined}
        data-aligned={Boolean(point)&&offset<=guide.radius||undefined}>
        <circle className="session-ring-outline" cx={x} cy={y} r={Math.max(4,guide.radius)}/>
        <circle cx={x} cy={y} r={Math.max(4,guide.radius)}/>
      </g>)}
    </g>
    {showBounds&&target?.angles?.map((rule,index)=>{
      const bounds=stageAngleBounds(rule,points);
      if (!bounds) return null;
      const [x,y]=bounds.origin;
      return <g className="session-angle-bounds" key={index} data-optional={rule.optional||undefined}>
        {bounds.limits.map(([a,b],i)=><line key={i} x1={x} y1={y} x2={a} y2={b}/>)}
        <line className="session-angle-center" x1={x} y1={y} x2={bounds.center[0]} y2={bounds.center[1]}/>
      </g>;
    })}
    {joints.map(joint=>{
      const point=points[joint];
      return point&&<circle key={joint} className={jointAccommodation(joint,accommodations)==='optional'?'session-optional-dot':undefined}
        cx={point[0]} cy={point[1]} r="5"/>;
    })}
  </svg>;
}
function remember(view,name) {
  api('/profile/cameras',{method:'POST',body:{view,name:String(name||'Камера пристрою').slice(0,160)}}).catch(()=>{});
}
export function LiveCameras({training,frontEnabled=true,sideEnabled=true,captureRef,keepStreams=false,visibleViews}) {
  const videoFront=useRef(null), videoSide=useRef(null);
  const frontImage=useRef(null), sideImage=useRef(null);
  const images=[frontImage,sideImage];
  const videos=[videoFront,videoSide];
  const pairing=useRef([null,null]), mounted=useRef(false);
  const remote=useRef([fresh(),fresh()]);
  const painted=useRef([null,null]);
  const paintQueue=useRef([0,0]);
  const streams=useRef([null,null]), generations=useRef([0,0]);
  const openingView=useRef(null);
  const [devices,setDevices]=useState([]);
  const [selected,setSelected]=useState(['','']);
  const [local,setLocal]=useState([false,false]);
  const [opening,setOpening]=useState([false,false]);
  const [remoteViews,setRemoteViews]=useState(()=>[fresh(),fresh()]);
  const [qr,setQr]=useState([null,null]);
  const [localName,setLocalName]=useState(['','']);
  const [localOrientation,setLocalOrientation]=useState(['','']);
  const [confirmed,setConfirmed]=useState([false,false]);
  const [copied,setCopied]=useState([false,false]);
  const [error,setError]=useState('');
  const [analysisErrors,setAnalysisErrors]=useState(['','']);
  const [poses,setPoses]=useState([null,null]);
  const wakeTracking=useRef(null);
  const [lighting,setLighting]=useState([null,null]);
  const lightingRef=useRef([null,null]);
  const lightSamples=useRef([[],[]]);
  const options=useRef(training);
  options.current=training;
  useImperativeHandle(captureRef,()=>({
    stream: index=>streams.current[index],
    remoteFrame: index=>({element:images[index].current, fresh:readyFrame(remote.current[index])}),
  }));
  function enumerate() {
    navigator.mediaDevices?.enumerateDevices().then(items=>{
      if (mounted.current) setDevices(items.filter(item=>item.kind==='videoinput'&&item.deviceId));
    }).catch(()=>{});
  }
  function stop(view) {
    generations.current[view]++;
    streams.current[view]?.getTracks().forEach(track=>track.stop());
    streams.current[view]=null;
    if (videos[view].current) videos[view].current.srcObject=null;
    setLocal(current=>current.map((value,index)=>index===view?false:value));
    setOpening(current=>current.map((value,index)=>index===view?false:value));
    setConfirmed(items=>replace(items,view,false));
    setLocalOrientation(items=>replace(items,view,''));
    resetLighting(view);
    setPoses(items=>replace(items,view,null));
  }
  async function open(view) {
    if (openingView.current!==null||streams.current[view]||streams.current[1-view]) return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) { setError('Камера доступна через HTTPS або локально на цьому пристрої.');return; }
    openingView.current=view;
    setOpening(values=>values.map((value,index)=>index===view?true:value));
    const generation=++generations.current[view];
    try {
      const deviceId=selected[view];
      const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{
        ...(deviceId?{deviceId:{exact:deviceId}}:{facingMode:{ideal:view===0?'user':'environment'}}),
        width:{ideal:960},height:{ideal:720},frameRate:{ideal:keepStreams&&view===1?20:12},
      }});
      if (!mounted.current||generation!==generations.current[view]) {stream.getTracks().forEach(track=>track.stop());return;}
      const track=stream.getVideoTracks()[0], other=streams.current[1-view]?.getVideoTracks()[0];
      if (other&&track.getSettings().deviceId===other.getSettings().deviceId) {
        stream.getTracks().forEach(track=>track.stop()); throw new Error('Оберіть іншу камеру або підключіть інший пристрій.');
      }
      streams.current[view]=stream;
      const player=videos[view].current;
      player.srcObject=stream;
      await player.play();
      if (!mounted.current||generation!==generations.current[view]) return;
      track.onended=()=>stop(view);
      setLocal(values=>values.map((value,index)=>index===view?true:value));
      setLocalName(items=>replace(items,view,track.label||'Камера цього пристрою'));
      readOrientation(view,player);
      remember(viewKeys[view],track.label);
      enumerate();
    } catch (reason) {
      if (generation!==generations.current[view]) return;
      stop(view);
      setError(reason.name==='NotAllowedError'?'Дозвольте камеру в браузері.':reason.message);
    } finally {
      if (openingView.current===view) openingView.current=null;
      if (mounted.current&&generation===generations.current[view]) setOpening(values=>values.map((value,index)=>index===view?false:value));
    }
  }
  function readOrientation(view,player) {
    const next=orientation(player.videoWidth,player.videoHeight);
    if (next) setLocalOrientation(items=>items[view]===next?items:replace(items,view,next));
  }
  function resetLighting(view) {
    lightingRef.current[view]=null;
    lightSamples.current[view]=[];
    setLighting(items=>items[view]===null?items:replace(items,view,null));
  }
  function paintRemote(view) {
    if (paintQueue.current[view]) return;
    paintQueue.current[view]=requestAnimationFrame(()=>{
      paintQueue.current[view]=0;
      const image=images[view].current, frame=remote.current[view];
      if (!image||!frame.image||painted.current[view]===frame||!image.complete) return;
      painted.current[view]=frame;
      image.src=frame.image;
    });
  }
  function clearRemote(view) {
    cancelAnimationFrame(paintQueue.current[view]);
    paintQueue.current[view]=0;
    painted.current[view]=null;
    remote.current[view]=fresh();
    setRemoteViews(items=>replace(items,view,remote.current[view]));
    setConfirmed(items=>replace(items,view,false));
    if (!streams.current[view]) {
      resetLighting(view);
      setPoses(items=>replace(items,view,null));
    }
  }
  function release(view) {
    const current=pairing.current[view];
    pairing.current[view]=null;
    current?.connection?.close();
    if (current?.id) api('/cameras/session/'+current.id,{method:'DELETE'}).catch(()=>{});
  }
  function disconnect(view) {
    release(view);
    clearRemote(view);
    setQr(items=>replace(items,view,null));
    setCopied(items=>replace(items,view,false));
  }
  async function pair(view) {
    setError('');
    if (location.protocol!=='https:') {setError('Для іншого пристрою відкрийте MotionGuard через HTTPS. Локально можна обрати камери цього комп’ютера.');return;}
    disconnect(view);
    const pending={};
    pairing.current[view]=pending;
    setQr(items=>replace(items,view,{pending:true}));
    try {
      const created=await api('/cameras/session',{method:'POST',body:{view:viewKeys[view],...(keepStreams?{mode:'session'}:{})}});
      if (pairing.current[view]!==pending) {api('/cameras/session/'+created.id,{method:'DELETE'}).catch(()=>{});return;}
      pending.id=created.id;
      const url=new URL('/camera',location.origin);
      url.hash=new URLSearchParams({id:created.id,token:created.phoneToken,view:viewKeys[view],
        ...(keepStreams?{mode:'session'}:{})}).toString();
      const code=await QRCode.toDataURL(url.href,{width:208,margin:1});
      if (pairing.current[view]!==pending) return;
      let saved=false;
      pending.connection=connectCamera(created,'host',{
        open:()=>{if(pairing.current[view]===pending)setQr(items=>replace(items,view,{code,url:url.href}));},
        message:message=>{
          if (pairing.current[view]!==pending) return;
          if (message.type==='status'&&!message.connected) {clearRemote(view);saved=false;}
          if (message.type==='frame'&&message.time>=remote.current[view].time) {
            const previous=remote.current[view];
            const frame={image:message.image,time:message.time,source:message.source,receivedAt:Date.now()};
            remote.current[view]=frame;
            if (!previous.image||!sameSource(previous.source,frame.source)) setRemoteViews(items=>replace(items,view,frame));
            paintRemote(view);
            if (!previous.image&&view===1) wakeTracking.current?.();
            if (!saved) {saved=true;remember(viewKeys[view],frame.source?.label||'Камера іншого пристрою');}
          }
        },
        close:()=>{
          if (pairing.current[view]!==pending) return;
          disconnect(view);
          setError('З’єднання з камерою завершилося. Створіть нове посилання.');
        },
      });
    } catch (reason) {
      if(pairing.current[view]===pending) {disconnect(view);setError(reason.message);}
    }
  }

  useEffect(()=>{
    mounted.current=true;
    enumerate();
    navigator.mediaDevices?.addEventListener?.('devicechange',enumerate);
    return ()=>{
      mounted.current=false;
      paintQueue.current.forEach(id=>cancelAnimationFrame(id));
      streams.current.forEach(stream=>stream?.getTracks().forEach(track=>track.stop()));
      release(0);release(1);
      navigator.mediaDevices?.removeEventListener?.('devicechange',enumerate);
    };
  },[]);
  const remoteReady=remoteViews.map(frame=>Boolean(frame.image));
  const formats=remoteViews.map((frame,index)=>local[index]?localOrientation[index]:orientation(frame.source?.width,frame.source?.height));
  const enabled=[...(frontEnabled?[0]:[]),...(sideEnabled?[1]:[])];
  const required=enabled.filter(index=>!training.requiredViews||training.requiredViews.includes(viewKeys[index]));
  const ready=required.every(index=>(local[index]||remoteReady[index])&&
    (!captureRef||confirmed[index]===(formats[index]||'unknown')));
  useEffect(()=>{
    if (remoteReady[0]) paintRemote(0);
    if (remoteReady[1]) paintRemote(1);
  },[remoteReady[0],remoteReady[1],local[0],local[1]]);
  useEffect(()=>{
    if (!keepStreams) return;
    const canvas=document.createElement('canvas');
    canvas.width=16;canvas.height=12;
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if (!context) return;
    const timer=setInterval(()=>{
      for (const index of enabled) {
        const before=lightingRef.current[index];
        const brightness=frameLighting(streams.current[index]?videos[index].current:images[index].current,context,before);
        if (!brightness) continue;
        const samples=lightSamples.current[index];
        samples.push(brightness);
        if (samples.length>3) samples.shift();
        if (before!==brightness&&(!before||samples.filter(sample=>sample===brightness).length>=2)) {
          lightingRef.current[index]=brightness;
          setLighting(items=>replace(items,index,brightness));
        }
      }
    },training.active?350:140);
    return ()=>clearInterval(timer);
  },[keepStreams,frontEnabled,sideEnabled,training.active]);
  useEffect(()=>{
    const timer=setInterval(()=>{
      remote.current.forEach((frame,index)=>{
        if (frame.image&&Date.now()-frame.receivedAt>(keepStreams?5500:2500)) clearRemote(index);
      });
    },500);
    return ()=>clearInterval(timer);
  },[keepStreams]);
  useEffect(()=>{
    if(!sideEnabled&&!keepStreams){stop(1);disconnect(1);}
  },[sideEnabled,keepStreams]);
  useEffect(()=>{
    if(!frontEnabled&&!keepStreams){stop(0);disconnect(0);}
  },[frontEnabled,keepStreams]);
  useEffect(()=>{options.current.ready(ready);},[ready,frontEnabled,sideEnabled,training.index]);

  const tracking=training.active||(training.previewPose&&sideEnabled);
  useEffect(()=>{
    if (!tracking||!enabled.length) return;
    const controller=new AbortController();
    let timer,turn=0;
    const lastRemote=[null,null];
    const analysisHealth=[{message:''},{message:''}];
    const analysisStage=[null,null];
    function updateAnalysis(view,message) {
      const key=options.current.stageKey;
      if (analysisStage[view]!==key) {
        analysisStage[view]=key;
        analysisHealth[view]={message:''};
      }
      const before=analysisHealth[view];
      const next=cameraAnalysisHealth(before,message,performance.now());
      analysisHealth[view]=next;
      if (before.message!==next.message) setAnalysisErrors(errors=>replace(errors,view,next.message));
    }
    async function tick() {
      timer=null;
      const current=options.current;
      const required=enabled.filter(i=>current.attempts?.some(attempt=>attempt.view===viewKeys[i]&&attempt.evaluated));
      const indices=current.active?(required.length?required:enabled):[1];
      const started=performance.now();
      const index=indices.map((_,shift)=>indices[(turn+shift)%indices.length]).find(view=>{
        const video=videos[view].current,frame=remote.current[view];
        return streams.current[view]?video?.videoWidth&&video.readyState>=2:
          frame.image&&frame!==lastRemote[view]&&readyFrame(frame);
      });
      if (index===undefined) {timer=setTimeout(tick,current.active?25:125);return;}
      turn=(indices.indexOf(index)+1)%indices.length;
      try {
        const captureOptions=index===1?{maxSize:800,quality:.78}:{maxSize:720,quality:.75};
        const stream=streams.current[index], paired=pairing.current[index];
        const frame=!stream?remote.current[index]:
          {image:capture(videos[index].current,captureOptions),time:Date.now()};
        if (frame.image) {
          if (!stream) lastRemote[index]=frame;
          const result=await api('/cameras/process',{method:'POST',signal:controller.signal,body:{
            operation:'pose',view:viewKeys[index],frames:[frame.image],
            ...(current.active?{trainingId:current.id,exerciseIndex:current.index,capturedAt:frame.time}:{}),
          }});
          if (!controller.signal.aborted) {
            if (stream===streams.current[index]&&(stream||paired===pairing.current[index]&&
              remote.current[index].image&&sameSource(frame.source,remote.current[index].source))) {
              setPoses(items=>replace(items,index,{points:result.poses?.[0]||{},size:result.sizes?.[0],stamp:Date.now(),
                exerciseIndex:current.index,stageKey:current.stageKey}));
            }
            if (current.active&&result.training) {
              if (options.current.stageKey===current.stageKey) updateAnalysis(index,'');
              current.onResult(result.training);
            }
          }
        }
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (current.active&&options.current.active&&options.current.stageKey===current.stageKey)
          updateAnalysis(index,reason.message);
      }
      const interval=options.current.active?(indices.includes(1)?65:150):350;
      if (!controller.signal.aborted) timer=setTimeout(tick,Math.max(5,interval-(performance.now()-started)));
    }
    wakeTracking.current=()=>{
      if (timer===null||timer===undefined) return;
      clearTimeout(timer);
      void tick();
    };
    void tick();
    return ()=>{wakeTracking.current=null;controller.abort();clearTimeout(timer);};
  },[tracking,training.id,frontEnabled,sideEnabled]);
  useEffect(()=>{if (training.active) wakeTracking.current?.();},[training.active]);
  useEffect(()=>{
    setAnalysisErrors(current=>current.some(Boolean)?['','']:current);
  },[training.active,training.stageKey]);

  if (!enabled.length&&!keepStreams) return null;
  const displayed=keepStreams?[0,1]:enabled;
  const analysisMessage=training.active&&enabled.filter(index=>analysisErrors[index])
    .map(index=>`${viewLabels[viewKeys[index]]} · ${analysisErrors[index]}`).join(' ');
  return <section className="motion-camera-section" data-practice={training.active} data-ready={ready}>
    <div className="motion-section-head"><h3>Камери сесії</h3></div>
    {(error||analysisMessage)&&<p className="work-alert camera-session-alert" role={error?'alert':'status'}>{error||analysisMessage}</p>}
    <div className="motion-views" data-single={(visibleViews?.length??enabled.length)===1}>{displayed.map(index=>{
      const key=viewKeys[index];
      const attempt=training.attempts?.find(item=>item.view===key);
      return <article className="motion-recording" data-view={key} data-connected={local[index]||remoteReady[index]}
        key={key} hidden={!enabled.includes(index)||Boolean(visibleViews&&!visibleViews.includes(key))}>
      <header><h3>{viewLabels[key]}</h3><Video size={20}/></header>
      <div className="session-feed"><video ref={videos[index]} muted playsInline hidden={!local[index]}
        onResize={e=>readOrientation(index,e.currentTarget)}/>
      {!local[index]&&remoteReady[index]&&<img ref={images[index]} className="motion-camera-image" alt={viewLabels[key]}
        onLoad={()=>paintRemote(index)} onError={()=>paintRemote(index)}/>}
      {training.active&&attempt?.evaluated&&poses[index]?.size&&poses[index].exerciseIndex===training.index&&
        (index===1||poses[index].stageKey===training.stageKey)&&Date.now()-poses[index].stamp<(index===1?1500:2400)&&
        <StageOverlay pose={poses[index]} target={training.targets?.[index]} accents={training.accents[index]}
          passed={attempt.status==='passed'&&!training.paused} showBounds={training.showBounds} accommodations={training.accommodations}
          lighting={lighting[index]??'unknown'}/>}</div>
      {!local[index]&&!remoteReady[index]&&<div className="motion-video-empty"><Video size={24}/><span>{qr[index]?'Очікуємо зображення з іншого пристрою':'Камеру вимкнено'}</span></div>}
      {devices.length>1&&!local[index]&&!local[1-index]&&!opening[1-index]&&!qr[index]&&<label>Камера<select value={selected[index]} onChange={e=>{const value=e.target.value;setSelected(list=>replace(list,index,value));}}>
        <option value="">За замовчуванням</option>{devices.map((item,i)=><option key={item.deviceId} value={item.deviceId}>{item.label||'Камера '+(i+1)}</option>)}
      </select></label>}
      {(local[index]||remoteReady[index])&&<p className="camera-source-status">
        <strong>{local[index]?localName[index]:remoteViews[index].source?.label||'Камера іншого пристрою'}</strong>
        {formats[index]&&<> · {formats[index]==='portrait'?'Вертикальний кадр':'Горизонтальний кадр'}</>}
        {captureRef&&formats[index]==='portrait'&&<small>Для горизонтального кадру зніміть блокування орієнтації на телефоні й поверніть його до запису.</small>}
      </p>}
      <div className="work-actions">
        {!qr[index]&&(local[index]||!local[1-index]&&!opening[1-index])&&<button type="button" className={outline} disabled={opening[index]} onClick={()=>local[index]?stop(index):open(index)}>
          {opening[index]?'Відкриваємо…':local[index]?'Вимкнути камеру':'Увімкнути камеру'}</button>}
        {!local[index]&&!opening[index]&&<button type="button" className={outline} onClick={()=>qr[index]?disconnect(index):pair(index)}>
          <Laptop size={16}/>{qr[index]?'Від’єднати пристрій':'Підключити інший пристрій'}</button>}
        {captureRef&&(local[index]||remoteReady[index])&&<button type="button" className={outline}
          disabled={confirmed[index]===(formats[index]||'unknown')}
          onClick={()=>setConfirmed(items=>replace(items,index,formats[index]||'unknown'))}>
          {confirmed[index]===(formats[index]||'unknown')?'Кадр підтверджено':'Підтвердити кадр'}
        </button>}
      </div>
      {!remoteReady[index]&&qr[index]?.url&&<div className="motion-qr">
        <img src={qr[index].code} alt={'QR-код · '+viewLabels[key]}/>
        <p>Відскануйте QR телефоном або відкрийте посилання на іншому ноутбуці.</p>
        <button type="button" className={outline} onClick={async()=>{
          try {await navigator.clipboard.writeText(qr[index].url);setCopied(items=>replace(items,index,true));}
          catch {setError('Скопіюйте адресу з поля посилання.');}
        }}>{copied[index]?'Скопійовано':'Скопіювати посилання'}</button>
        <label>Посилання камери<input readOnly value={qr[index].url} onFocus={e=>e.currentTarget.select()}/></label>
      </div>}
    </article>;})}</div>
  </section>;
}
