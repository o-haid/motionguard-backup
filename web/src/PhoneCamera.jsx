import React, { useEffect, useRef, useState } from 'react';
import { capture, connectCamera, cameraBinding, sessionFrameProfile } from './camera-utils';
import './cameras.css';

export default function PhoneCamera() {
  const video = useRef(null);
  const resources = useRef({});
  const generation = useRef(0);
  const [status, setStatus] = useState('Готово до підключення');
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [devices, setDevices] = useState([]);
  const [device, setDevice] = useState('');
  const [name, setName] = useState('');
  const [portrait, setPortrait] = useState(false);
  const [session] = useState(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    return { id:hash.get('id'),phoneToken:hash.get('token'),view:hash.get('view')==='front'?'front':'side',
      live:hash.get('mode')==='session' };
  });
  async function loadDevices() {
    const cameras=await navigator.mediaDevices?.enumerateDevices().catch(()=>[]);
    setDevices((cameras||[]).filter(item=>item.kind==='videoinput'&&item.deviceId));
  }
  function stop() {
    generation.current++;
    const current = resources.current;
    resources.current = {};
    clearInterval(current.timer);
    current.stream?.getTracks().forEach(track => track.stop());
    current.connection?.close();
    if (video.current) video.current.srcObject=null;
    setActive(false);
  }
  useEffect(() => { void loadDevices(); return stop; }, []);
  async function start() {
    setError(''); setBusy(true);
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Відкрийте посилання через HTTPS у Safari або Chrome, щоб дозволити камеру.');
      if (!session.id || !session.phoneToken) throw new Error('Відкрийте актуальне посилання камери з кабінету.');
      stop();
      const requested=generation.current;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        ...(device?{deviceId:{exact:device}}:{facingMode:{ideal:session.view==='front'?'user':'environment'}}),
        width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: session.live&&session.view==='side'?20:15 },
      } }).catch(reason=>{
        if (reason.name==='NotAllowedError'||reason.name==='SecurityError') throw new Error(
          'Браузер заблокував доступ до камери. На iPad відкрийте це посилання напряму в Safari. У меню біля адреси оберіть «Параметри вебсайту» → «Камера» → «Дозволити». Оновіть сторінку й натисніть «Увімкнути камеру».');
        if (reason.name==='NotReadableError') throw new Error('Камера недоступна. Закрийте інші програми або вкладки, які її використовують, і спробуйте ще раз.');
        if (reason.name==='NotFoundError'||reason.name==='OverconstrainedError') throw new Error('Камеру не знайдено. Оберіть «За замовчуванням» і підключіться повторно.');
        throw reason;
      });
      if (generation.current!==requested) {stream.getTracks().forEach(track=>track.stop());return;}
      const track=stream.getVideoTracks()[0];
      resources.current.stream = stream;
      video.current.muted = true;
      video.current.srcObject = stream;
      await video.current.play();
      if (generation.current!==requested) return;
      setName(track.label||'Камера за замовчуванням');
      setDevice(track.getSettings().deviceId||device);
      void loadDevices();
      const pending=new Map();
      const frameWindow=session.view==='side'?2:1;
      let sequence=0,lastSent=0,latency=0;
      const connection = connectCamera(session, 'phone', {
        open: () => setStatus('З’єднання встановлено.'),
        clock: () => setStatus('Камера передає зображення'),
        message: message=>{
          if(!session.live||message.type!=='ack') return;
          const frame=message.sequence??pending.keys().next().value;
          const sent=pending.get(frame);
          if (sent===undefined) return;
          pending.delete(frame);
          const sample=performance.now()-sent;
          latency=latency?latency*.7+sample*.3:sample;
        },
        close: () => {
          if (resources.current.connection !== connection) return;
          stop(); setStatus('Відключено. Можна підключитися повторно.');
        },
        error: () => setError('З’єднання недоступне. Перевірте QR-код і мережу.'),
      });
      resources.current.connection = connection;
      resources.current.timer = setInterval(() => {
        const time = connection.time();
        if (time === null || connection.ws.readyState !== WebSocket.OPEN || connection.ws.bufferedAmount > 0) return;
        const now=performance.now();
        const oldest=pending.values().next().value;
        const limited=latency>200||(oldest!==undefined&&now-oldest>700);
        const profile=session.live?sessionFrameProfile(session.view,limited):{maxSize:672,quality:.68};
        for (const [frame,sent] of pending) if (now-sent>=1200) pending.delete(frame);
        if (session.live&&(pending.size>=frameWindow||now-lastSent<profile.interval)) return;
        const image=capture(video.current,profile);
        if (!image) return;
        if (session.live) {lastSent=now;pending.set(++sequence,now);}
        connection.ws.send(JSON.stringify({ type: 'frame', time, image, source:cameraBinding(video.current,stream),
          ...(session.live?{sequence}:{}) }));
      }, session.live?(session.view==='side'?16:20):85);
      stream.getVideoTracks()[0].onended = () => { stop(); setStatus('Камера зупинена браузером. Підключіться повторно.'); };
      setActive(true);
    } catch (reason) { stop(); setError(reason.message); }
    finally { setBusy(false); }
  }
  return <main className="phone-camera"><a className="camera-brand" href="/camera">MotionGuard</a>
    <h1>{session.view==='front'?'Фронтальна камера':'Бічна камера'}</h1>
    <p>Оберіть камеру цього пристрою й залишайте сторінку відкритою під час запису.</p>
    <div className="phone-preview">
      <video ref={video} muted playsInline autoPlay onResize={e=>setPortrait(e.currentTarget.videoHeight>e.currentTarget.videoWidth)}/>
    </div><p role="status">{status}</p>
    {active&&<p>{name}{portrait?' · Вертикальний кадр':''}</p>}
    {active&&portrait&&<p>Для горизонтального кадру зніміть блокування книжкової орієнтації й поверніть телефон.</p>}
    {error && <p className="camera-error" role="alert">{error}</p>}
    {devices.length>0&&<label className="phone-device">Камера<select value={device} disabled={active||busy} onChange={e=>setDevice(e.target.value)}>
      <option value="">За замовчуванням</option>
      {devices.map((item,index)=><option key={item.deviceId} value={item.deviceId}>{item.label||`Камера ${index+1}`}</option>)}
    </select></label>}
    <button className="button button-dark" disabled={busy} onClick={active ? stop : start}>
      {busy ? 'Підключаємо…' : active ? 'Вимкнути камеру' : 'Увімкнути камеру'}</button>
  </main>;
}
