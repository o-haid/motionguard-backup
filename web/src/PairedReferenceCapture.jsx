import { useEffect, useRef, useState } from 'react';
import { LiveCameras } from './LiveCameras';

const button = 'button button-dark button-small';
const outline = 'button button-outline button-small';
const limit = 180_000;

function remoteVideo(sources,index) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  const {element} = sources.remoteFrame(index);
  if (!element?.complete || !element.naturalWidth || !context || !canvas.captureStream)
    throw new Error('Дочекайтеся зображення з іншого пристрою, щоб почати запис.');
  canvas.width = element.naturalWidth;
  canvas.height = element.naturalHeight;
  function draw() {
    const {element} = sources.remoteFrame(index);
    if (!element?.complete || !element.naturalWidth) return;
    const scale = Math.min(canvas.width / element.naturalWidth, canvas.height / element.naturalHeight);
    const width = element.naturalWidth * scale, height = element.naturalHeight * scale;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(element, (canvas.width-width)/2, (canvas.height-height)/2, width, height);
  }
  draw();
  const stream = canvas.captureStream(12);
  const timer = setInterval(draw, 85);
  return {stream, close:()=>{
    clearInterval(timer);
    stream.getTracks().forEach(track=>track.stop());
  }};
}

function recorderFor(stream, mimeType, view) {
  const recorder = new MediaRecorder(stream, {mimeType, videoBitsPerSecond:1_500_000});
  const chunks = [];
  const result = new Promise((resolve,reject)=>{
    recorder.ondataavailable = event=>{ if(event.data.size) chunks.push(event.data); };
    recorder.onerror = ()=>reject(new Error('Запис однієї з камер перервався.'));
    recorder.onstop = ()=>{
      if(!chunks.length) return reject(new Error('Камера не зберегла запис.'));
      const type = recorder.mimeType.split(';')[0];
      resolve(new File(chunks, `reference-${view}.${type.endsWith('mp4')?'mp4':'webm'}`, {type}));
    };
  });
  return {recorder, result};
}

export default function PairedReferenceCapture({onRecorded, onCancel}) {
  const dialog = useRef(null);
  const sources = useRef(null);
  const take = useRef(null);
  const [side,setSide] = useState(true);
  const [ready,setReady] = useState(false);
  const [studio,setStudio] = useState(false);
  const [state,setState] = useState('idle');
  const [seconds,setSeconds] = useState(0);
  const [error,setError] = useState('');
  const busy = state!=='idle';

  useEffect(()=>{
    dialog.current.show();
    return ()=>{
      const active = take.current;
      if (!active) return;
      take.current = null;
      clearInterval(active.timer);
      active.recorders.forEach(({recorder})=>{if(recorder.state!=='inactive')recorder.stop();});
      active.remote.forEach(feed=>feed.close());
    };
  },[]);

  function enterStudio() {
    setError('');
    dialog.current.close();
    dialog.current.showModal();
    setStudio(true);
  }
  function leaveStudio() {
    dialog.current.close();
    dialog.current.show();
    setStudio(false);
  }
  function finish(reason,discard=false) {
    const active = take.current;
    if (!active || active.finishing) return;
    active.finishing = true;
    active.error = reason;
    active.discard = discard;
    clearInterval(active.timer);
    setState('saving');
    active.recorders.forEach(({recorder})=>{if(recorder.state!=='inactive')recorder.stop();});
  }
  function start() {
    setError('');
    const camera = sources.current;
    const views = side?[0,1]:[0];
    const local = views.map(index=>camera?.stream(index));
    const live = stream=>stream?.getVideoTracks().some(track=>track.readyState==='live');
    const feedsReady = ()=>views.every(index=>local[index]?live(local[index]):camera?.remoteFrame(index).fresh);
    if (!ready || !feedsReady()) {
      setError('Перевірте, чи всі вибрані камери ввімкнені.');return;
    }
    const mimeType = window.MediaRecorder && ['video/mp4','video/webm;codecs=vp8','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));
    if (!mimeType) {setError('Цей браузер не підтримує запис відео.');return;}
    const active = {recorders:[],remote:[],timer:null,finishing:false};
    try {
      active.recorders = views.map(index=>{
        let stream=local[index];
        if (!stream) {
          const feed=remoteVideo(camera,index);
          active.remote.push(feed);
          stream=feed.stream;
        }
        return recorderFor(stream,mimeType,index?'side':'front');
      });
      take.current = active;
      const started = performance.now();
      void Promise.all(active.recorders.map(item=>item.result)).then(files=>{
        if (take.current!==active) return;
        if (active.error) setError(active.error);
        else if (!active.discard) onRecorded(files);
      }).catch(error=>{
        if (take.current===active) {finish(error.message);setError(error.message);}
      }).finally(()=>{
        clearInterval(active.timer);
        active.remote.forEach(feed=>feed.close());
        if (take.current===active) {take.current=null;setState('idle');}
      });
      active.recorders.forEach(({recorder})=>recorder.start(400));
      setSeconds(0);
      setState('recording');
      active.timer=setInterval(()=>{
        const elapsed=performance.now()-started;
        setSeconds(Math.floor(elapsed/1000));
        if (!feedsReady())
          finish('Одна з камер перестала передавати зображення. Підключіть її повторно й запишіть дубль.');
        else if (elapsed>=limit) finish();
      },250);
    } catch (error) {
      if (take.current===active) {finish(error.message);take.current=null;}
      active.remote.forEach(feed=>feed.close());
      setState('idle');setError(error.message);
    }
  }
  return <dialog ref={dialog} className={studio?'reference-studio':'reference-setup'} aria-labelledby="reference-camera-title"
    onCancel={event=>{event.preventDefault();if(!busy)leaveStudio();}}>
    <h2 id="reference-camera-title">{studio?'Запис еталона':'Підключіть камери'}</h2>
    {studio?<div className="reference-record-state" data-recording={state==='recording'}>
      <span role="status">{state==='recording'?'Триває запис':state==='saving'?'Завершуємо запис…':'Камери готові до запису'}</span>
      {state==='recording'&&<output aria-label="Тривалість запису">
        {String(Math.floor(seconds/60)).padStart(2,'0')}:{String(seconds%60).padStart(2,'0')}
      </output>}
    </div>:
      <>
        <p>Перевірте, що з кожної камери видно потрібний ракурс і весь рух поміщається в кадрі.</p>
        <label className="work-checkbox"><input type="checkbox" checked={side} onChange={e=>setSide(e.target.checked)}/> Додати бічний ракурс</label>
      </>}
    <LiveCameras captureRef={sources} sideEnabled={side} training={{active:false,accents:[[],[]],ready:setReady}}/>
    {error&&<p className="work-alert" role="alert">{error}</p>}
    <div className="work-actions">
      {studio?<>
        {state==='recording'?<>
          <button type="button" className={button} onClick={()=>finish()}>Завершити запис</button>
          <button type="button" className={outline} onClick={()=>finish(undefined,true)}>Скинути запис</button>
        </>:
          <button type="button" className={button} disabled={!ready||busy} onClick={start}>{busy?'Зберігаємо…':'Почати запис'}</button>}
        <button type="button" className={outline} disabled={busy} onClick={leaveStudio}>До камер</button>
      </>:<>
        <button type="button" className={button} disabled={!ready} onClick={enterStudio}>До вікна запису</button>
        <button type="button" className={outline} onClick={onCancel}>Закрити</button>
      </>}
    </div>
  </dialog>;
}
