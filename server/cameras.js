import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { actor, call, openDb, requiredText, fail } from './service.js';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const sessions = new Map();
const db = openDb('cameras', `CREATE TABLE IF NOT EXISTS calibrations (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, config TEXT NOT NULL, created TEXT NOT NULL
); CREATE TABLE IF NOT EXISTS camera_profiles (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL, created TEXT NOT NULL
);`);
const token = () => randomBytes(32).toString('hex');
const send = (socket, message) => {
  if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 1024 * 1024) socket.send(JSON.stringify(message));
};

function closeSession(id) {
  const session = sessions.get(id);
  session?.phone?.close(1000, 'Session ended');
  session?.host?.close(1000, 'Session ended');
  sessions.delete(id);
}

export function cameraRoutes(app) {
  const sweep = setInterval(() => {
    for (const [id, session] of sessions) if (session.expires < Date.now()) closeSession(id);
  }, 30000);
  sweep.unref();
  const requireUser = (req,_res,next) => { req.doctor = actor(req); next(); };
  app.get('/api/cameras/calibrations', requireUser, (req,res) => {
    res.json({items:db.prepare('SELECT id,config,created FROM calibrations WHERE owner=? ORDER BY rowid DESC LIMIT 30').all(req.doctor.id)
      .map(item=>({...item,config:JSON.parse(item.config)}))});
  });
  app.get('/api/cameras/profiles', requireUser, (req,res) => {
    res.json({items:db.prepare('SELECT id,name,config,created FROM camera_profiles WHERE owner=? ORDER BY rowid DESC LIMIT 100')
      .all(req.doctor.id).map(item=>({...item,profile:JSON.parse(item.config),config:undefined}))});
  });
  app.post('/api/cameras/profiles', requireUser, async (req,res) => {
    const name=requiredText(req.body?.name,80);
    const result=await call('analysis','/process',{method:'POST',body:{operation:'validate_intrinsics',profile:req.body?.profile}});
    const id=token(), created=new Date().toISOString();
    db.prepare('INSERT INTO camera_profiles VALUES (?,?,?,?,?)').run(id,req.doctor.id,name,JSON.stringify(result.profile),created);
    res.status(201).json({id,name,profile:result.profile,created});
  });
  app.get('/internal/calibrations/:id/:owner', (req,res) => {
    const entry = db.prepare('SELECT config FROM calibrations WHERE id=? AND owner=?').get(req.params.id,req.params.owner);
    if (!entry) return res.status(404).json({message:'Калібрування не знайдено.'});
    const calibration=JSON.parse(entry.config);
    if (calibration.method==='human-keypoints' && !calibration.verification?.passed) {
      return res.status(409).json({message:'Налаштування камер ще не пройшло перевірку на інших позах.'});
    }
    res.json({calibration});
  });
  app.post('/api/cameras/session', requireUser, (req, res) => {
    const view=req.body?.view??'side';
    if (!['front','side'].includes(view)) return res.status(400).json({message:'Виберіть ракурс камери.'});
    for (const [id, session] of sessions) if (session.owner === req.doctor.id && session.view===view) closeSession(id);
    const id = token();
    const entry = { owner:req.doctor.id,view,fastSide:view==='side'&&req.body?.mode==='session',
      hostToken:token(),phoneToken:token(),expires:Date.now()+2*3600000 };
    sessions.set(id, entry);
    res.json({ id, hostToken: entry.hostToken, phoneToken: entry.phoneToken, expires: entry.expires });
  });
  app.delete('/api/cameras/session/:id', requireUser, (req, res) => {
    if (sessions.get(req.params.id)?.owner !== req.doctor.id) return res.sendStatus(404);
    closeSession(req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/cameras/process', requireUser, async (req, res) => {
    const body = req.body || {};
    if (!['board','capture','calibrate','pose','validate','intrinsic_capture','intrinsic_calibrate',
      'human_capture','human_calibrate','verify_capture','verify_calibration','preflight'].includes(body.operation)) {
      return res.status(400).json({ message: 'Невідома операція.' });
    }
    let calibration = body.calibration;
    let frameTime;
    if (body.operation === 'pose' && body.trainingId) {
      if (!Array.isArray(body.frames) || body.frames.length < 1 || body.frames.length > 2) {
        fail(400,'Потрібен фронтальний кадр і, за наявності, бічний.');
      }
      frameTime=Date.now();
      if (body.view!==undefined) {
        if (!['front','side'].includes(body.view)||body.frames.length!==1||body.calibrationId||
            !Number.isFinite(body.capturedAt)||Math.abs(frameTime-body.capturedAt)>5000)
          fail(400,'Потрібен свіжий кадр одного ракурсу.');
        frameTime=Math.min(frameTime,body.capturedAt);
      }
      calibration=null;
    }
    if (frameTime !== undefined && body.calibrationId) {
      const stored = typeof body.calibrationId === 'string' && db.prepare('SELECT config FROM calibrations WHERE id=? AND owner=?')
        .get(body.calibrationId,req.doctor.id);
      if (!stored || !Array.isArray(body.frames) || body.frames.length !== 2) {
        return res.status(409).json({message:'Потрібні обидва ракурси та збережене калібрування.'});
      }
      if (!Number.isFinite(body.capturedAt) || Math.abs(Date.now()-body.capturedAt)>3500) {
        return res.status(409).json({message:'Кадр застарів. Перевірте синхронізацію камер.'});
      }
      frameTime=Math.min(Date.now(),body.capturedAt);
      calibration=JSON.parse(stored.config);
      if (calibration.method==='human-keypoints' && !calibration.verification?.passed) {
        return res.status(409).json({message:'Спочатку перевірте налаштування камер на інших позах.'});
      }
    }
    let profiles;
    if (body.operation==='human_calibrate') {
      if (!Array.isArray(body.profileIds) || body.profileIds.length!==2) fail(400,'Оберіть два профілі камер.');
      profiles=body.profileIds.map(id=>{
        const entry=typeof id==='string' && db.prepare('SELECT config FROM camera_profiles WHERE id=? AND owner=?').get(id,req.doctor.id);
        if (!entry) fail(404,'Профіль камери не знайдено.');
        return JSON.parse(entry.config);
      });
    }
    if (['preflight','verify_capture','verify_calibration'].includes(body.operation) && body.calibrationId) {
      const stored=db.prepare('SELECT config FROM calibrations WHERE id=? AND owner=?').get(body.calibrationId,req.doctor.id);
      if (!stored) fail(404,'Калібрування не знайдено.');
      calibration=JSON.parse(stored.config);
    }
    const operations = {operation:body.operation, frames:body.frames, samples:body.samples, calibration,
      profiles,baseline:body.baseline,expectedAngle:body.expectedAngle,measurement:body.measurement,bindings:body.bindings};
    if (body.operation==='pose'&&body.view==='side'&&body.frames?.length===1&&!calibration) operations.profile='live-side';
    if (frameTime!==undefined) operations.frameEvidence=true;
    const result = await call('analysis','/process',{method:'POST',body:operations,timeout:175000});
    if (['calibrate','validate','human_calibrate','verify_calibration'].includes(body.operation)) {
      const config = result.calibration || body.calibration;
      if (body.operation==='human_calibrate') config.profileIds=body.profileIds;
      const encoded = JSON.stringify(config);
      const previous = db.prepare('SELECT id FROM calibrations WHERE owner=? AND config=?').get(req.doctor.id,encoded);
      result.calibrationId = previous?.id || token();
      if (!previous) db.prepare('INSERT INTO calibrations VALUES (?,?,?,?)')
        .run(result.calibrationId,req.doctor.id,encoded,new Date().toISOString());
    }
    if (body.operation === 'pose' && typeof body.trainingId === 'string') {
      result.training = await call('sessions','/internal/live-sample',{
        method:'POST',body:{id:body.trainingId,patient:req.doctor.id,
          points:calibration ? result.points3d : result.poses[0],sidePoints:calibration ? null : result.poses[1],
          frameEvidence:result.frameEvidence,poses:calibration?result.poses:undefined,
          paired:body.frames.length===2,calibrationId:body.calibrationId,capturedAt:frameTime,exerciseIndex:body.exerciseIndex,view:body.view},
      });
    }
    delete result.frameEvidence;
    res.json(result);
  });
  return () => {
    clearInterval(sweep);
    for (const id of sessions.keys()) closeSession(id);
  };
}

export function cameraSockets(server, phoneOnly = false) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 600000 });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    const session = sessions.get(url.searchParams.get('id'));
    const role = url.searchParams.get('role');
    if (url.pathname !== '/camera-socket' || !session || session.expires <= Date.now() ||
        !['host', 'phone'].includes(role) || (phoneOnly && role !== 'phone') ||
        url.searchParams.get('token') !== session[`${role}Token`]) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return;
    }
    if (session[role]?.readyState === WebSocket.OPEN) {
      socket.write('HTTP/1.1 409 Conflict\r\n\r\n'); socket.destroy(); return;
    }
    sockets.handleUpgrade(req, socket, head, ws => {
      session[role] = ws;
      send(session.host, { type: 'status', connected: session.phone?.readyState === WebSocket.OPEN });
      let lastFrame = 0;
      ws.on('error', () => {});
      ws.on('message', raw => {
        let message;
        try { message = JSON.parse(raw); } catch { ws.close(1003); return; }
        if (session.expires <= Date.now()) { ws.close(1000); return; }
        if (message.type === 'ping') send(ws, { type: 'pong', clientTime: message.clientTime, serverTime: Date.now() });
        if (role === 'phone' && message.type === 'frame') {
          if (Date.now() - lastFrame >= (session.fastSide?55:75) && typeof message.image === 'string' &&
              message.image.startsWith('data:image/jpeg;base64,') && Number.isFinite(message.time) &&
              Math.abs(Date.now() - message.time) < 10000) {
            lastFrame = Date.now();
            const source=message.source && typeof message.source==='object' ? Object.fromEntries(
              Object.entries(message.source).filter(([key,value])=>['deviceId','label','facingMode','width','height','zoom','focusMode'].includes(key) &&
                ((typeof value==='string'&&value.length<=300)||(typeof value==='number'&&Number.isFinite(value))))) : {};
            if (session.host?.bufferedAmount === 0) send(session.host, { type: 'frame', image: message.image, time: message.time, source });
          }
          send(ws, { type: 'ack', sequence: Number.isSafeInteger(message.sequence)?message.sequence:undefined });
        }
      });
      ws.on('close', () => {
        if (session[role] === ws) session[role] = undefined;
        if (role === 'phone') send(session.host, { type: 'status', connected: false });
        if (role === 'host') closeSession(url.searchParams.get('id'));
      });
    });
  });
  return sockets;
}

export function startPhoneServer() {
  const mobile = express();
  mobile.disable('x-powered-by');
  mobile.use((_req, res, next) => { res.set('Referrer-Policy', 'no-referrer'); next(); });
  mobile.use('/assets', express.static(resolve('dist/assets')));
  mobile.get('/favicon.svg', (_req, res) => res.sendFile(resolve('dist/favicon.svg')));
  mobile.get('/camera', (_req, res) => res.sendFile(resolve('dist/index.html')));
  mobile.use((_req, res) => res.status(404).send('Camera endpoint only'));
  const server = mobile.listen(Number(process.env.CAMERA_PORT || 3002),process.env.MG_PHONE_HOST || '127.0.0.1');
  const sockets = cameraSockets(server, true);
  return () => {
    sockets.close(); server.close();
  };
}
