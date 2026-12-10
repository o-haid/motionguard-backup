export const SPINE = ['hip', 'spine_01', 'spine_02', 'spine_03', 'spine_04', 'spine_05', 'neck', 'neck_02', 'neck_03'];
export const EDGES = [['left_shoulder', 'right_shoulder'], ['left_hip', 'right_hip']];
for (const side of ['left', 'right']) {
  for (const chain of [
    ['neck', `${side}_shoulder`, `${side}_elbow`, `${side}_wrist`],
    ['hip', `${side}_hip`, `${side}_knee`, `${side}_ankle`, `${side}_heel`, `${side}_foot_front`],
  ]) for (let i = 1; i < chain.length; i++) EDGES.push([chain[i - 1], chain[i]]);
}
let captureCanvas;
export function sessionFrameProfile(view,limited) {
  if (view==='side') return {maxSize:768,quality:.78,interval:limited?125:64};
  return limited?{maxSize:512,quality:.56,interval:180}:{maxSize:640,quality:.66,interval:105};
}

export function trackedOverlayJoints(target,accents) {
  return target?Object.keys(target.offsets):[...new Set(accents.flatMap(note=>note.joints))];
}

export function cameraAnalysisHealth(previous,message,now) {
  if (message) {
    const failedSince=previous.failedSince??now;
    return {failedSince,good:0,message:now-failedSince>=1200?message:previous.message};
  }
  const good=Math.min(2,(previous.good??0)+1);
  return {failedSince:null,good,message:good===2?'':previous.message};
}

export function capture(video, {maxSize=960, quality=0.85}={}) {
  if (!video?.videoWidth || video.readyState < 2 || video.seeking) return null;
  const scale = Math.min(1, maxSize / Math.max(video.videoWidth, video.videoHeight));
  const width=Math.round(video.videoWidth*scale), height=Math.round(video.videoHeight*scale);
  const canvas = captureCanvas ??= document.createElement('canvas');
  if (canvas.width!==width) canvas.width=width;
  if (canvas.height!==height) canvas.height=height;
  canvas.getContext('2d').drawImage(video,0,0,width,height);
  return canvas.toDataURL('image/jpeg', quality);
}
export function cameraBinding(video, stream) {
  const track=stream?.getVideoTracks()[0], settings=track?.getSettings()||{};
  return Object.fromEntries(Object.entries({deviceId:settings.deviceId,label:track?.label,
    facingMode:settings.facingMode,width:video?.videoWidth,height:video?.videoHeight,
    zoom:settings.zoom,focusMode:settings.focusMode}).filter(([,value])=>value!==undefined));
}
export function download(name, value, type = 'application/json') {
  const href = URL.createObjectURL(new Blob([value], { type }));
  const anchor = document.createElement('a');
  anchor.href = href; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
export function connectCamera(session, role, handlers) {
  const url = new URL('/camera-socket', window.location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = new URLSearchParams({ id: session.id, role, token: session[`${role}Token`] });
  const ws = new WebSocket(url);
  let clock = null;
  let bestRtt = Infinity;
  ws.onopen = () => { handlers.open?.(); ping(); };
  function ping() {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', clientTime: Date.now() }));
  }
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type === 'pong') {
      const rtt = Date.now() - message.clientTime;
      if (rtt <= bestRtt) {
        bestRtt = rtt;
        clock = message.serverTime - (message.clientTime + rtt / 2);
      }
      handlers.clock?.({ rtt, offset: clock });
    } else handlers.message?.(message);
  };
  ws.onclose = () => handlers.close?.();
  ws.onerror = () => handlers.error?.();
  const timer = setInterval(ping, 1500);
  return {
    ws,
    time: () => clock === null ? null : Date.now() + clock,
    close: () => { clearInterval(timer); ws.close(); },
  };
}
