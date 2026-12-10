let audioContext;

function context() {
  const AudioContext=window.AudioContext||window.webkitAudioContext;
  if (!AudioContext) throw new Error('Audio unavailable');
  audioContext??=new AudioContext();
  return audioContext;
}

// Call from the button's click handler before awaiting synthesis or a network response.
export function enableReferenceAudio() {
  try {context().resume().catch(()=>{});}
  catch { /* A local system voice can still work. */ }
}

function systemSpeech(synthesis,voice,text,signal,onStart) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const next=new SpeechSynthesisUtterance(text);
    next.lang='uk-UA';next.voice=voice;
    let timer;
    function finish(error,cancel=false) {
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      next.onstart=next.onend=next.onerror=null;
      if (cancel) synthesis.cancel();
      if (error) reject(error);else resolve();
    }
    const abort=()=>finish(signal.reason,true);
    signal.addEventListener('abort',abort,{once:true});
    next.onstart=()=>{
      clearTimeout(timer);
      timer=setTimeout(()=>finish(new Error('System voice did not finish'),true),10_000+text.length*200);
      onStart?.();
    };
    next.onend=()=>finish();
    next.onerror=()=>finish(new Error('System voice unavailable'));
    timer=setTimeout(()=>finish(new Error('System voice did not start'),2400),2400);
    try {synthesis.speak(next);} catch(error) {finish(error);}
  });
}

async function serverSpeech(text,signal,onStart,hasLocalVoice=false) {
  signal.throwIfAborted();
  const audio=context();
  if (audio.state!=='running') {
    if (navigator.userActivation?.hasBeenActive===false) throw new DOMException('Enable audio','NotAllowedError');
    let timeout;
    try {await Promise.race([audio.resume(),new Promise((_,reject)=>{
      timeout=setTimeout(()=>reject(new DOMException('Enable audio','NotAllowedError')),1200);
    })]);} finally {clearTimeout(timeout);}
  }
  const response=await fetch('/api/speech/uk',{method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(12_000)]),headers:{
    'Content-Type':'application/json','X-MotionGuard-Client':'web',
  },body:JSON.stringify({text,hasLocalVoice})});
  if (response.status===204) return false;
  if (!response.ok) throw new Error('Server audio unavailable');
  const buffer=await audio.decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  await new Promise((resolve,reject)=>{
    const source=audio.createBufferSource();
    source.buffer=buffer;
    function finish() {
      signal.removeEventListener('abort',abort);
      source.disconnect();
    }
    const abort=()=>{source.onended=null;source.stop();finish();reject(signal.reason);};
    source.onended=()=>{finish();resolve();};
    source.connect(audio.destination);
    signal.addEventListener('abort',abort,{once:true});
    try {source.start();onStart?.(buffer.duration);} catch(error) {finish();reject(error);}
  });
  return true;
}

export async function speakReferenceRule(text,signal,onStart) {
  const synthesis=window.speechSynthesis;
  const voice=synthesis?.getVoices().find(item=>item.localService&&/^uk(?:-|_|$)/i.test(item.lang));
  const hasLocalVoice=Boolean(voice&&window.SpeechSynthesisUtterance);
  let deferredToLocal=false;
  try {
    if (await serverSpeech(text,signal,onStart,hasLocalVoice)) return;
    deferredToLocal=true;
  } catch(error) {
    signal.throwIfAborted();
    if (!hasLocalVoice||error.name==='NotAllowedError') throw error;
  }
  try {await systemSpeech(synthesis,voice,text,signal,onStart);}
  catch(error) {
    signal.throwIfAborted();
    if (!deferredToLocal) throw error;
    await serverSpeech(text,signal,onStart);
  }
}
