import { randomUUID } from 'node:crypto';
import { call, fail, number, serviceUrl } from './service.js';
import { discardMedia, sendVideo, uploadVideo } from './media.js';

export function recordings(db, app, service, prefix) {
  db.exec(`CREATE TABLE IF NOT EXISTS recordings (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, object_key TEXT NOT NULL, type TEXT NOT NULL
  );`);
  const find = (id) => db.prepare('SELECT id,owner,object_key AS key,type FROM recordings WHERE id=?').get(id);
  function owned(id, owner) {
    const entry = typeof id === 'string' && find(id);
    if (!entry || entry.owner !== owner) fail(404,'Відеозапис не знайдено.');
    return entry;
  }
  async function upload(req,res,owner) {
    const item = await uploadVideo(req,prefix);
    const id = randomUUID();
    try { db.prepare('INSERT INTO recordings VALUES (?,?,?,?)').run(id,owner,item.key,item.type); }
    catch(error) { await discardMedia(item.key); throw error; }
    res.status(201).json({id,type:item.type,bytes:item.bytes});
  }
  app.get('/internal/recordings/:id', async (req,res) => {
    const item = find(req.params.id);
    if (!item) fail(404,'Відеозапис не знайдено.');
    await sendVideo(req,res,item);
  });
  async function analysisInput(body, owner, windows) {
    const {videoIds, calibrationId} = body;
    if (!Array.isArray(videoIds) || videoIds.length < 1 || videoIds.length > 2 || new Set(videoIds).size !== videoIds.length)
      fail(400,'Виберіть один або два різні відеозаписи.');
    const inputs = videoIds.map(id => owned(id,owner));
    let calibration;
    if (inputs.length === 2) {
      if (typeof calibrationId !== 'string' || !/^[a-f0-9]{64}$/.test(calibrationId)) fail(400,'Виберіть збережене калібрування двох камер.');
      ({calibration} = await call('cameras',`/internal/calibrations/${calibrationId}/${owner}`));
    }
    return {urls:inputs.map(item => `${serviceUrl(service)}/internal/recordings/${item.id}`),
      extensions:inputs.map(item => item.type === 'video/webm' ? 'webm' : 'mp4'),
      windows,calibration,offset:number(body.offset ?? 0,-600,600)};
  }
  function separateInput(videoIds, owner, viewWindows) {
    if (!Array.isArray(videoIds) || videoIds.length < 1 || videoIds.length > 2 ||
        videoIds.length!==viewWindows.length || new Set(videoIds).size!==videoIds.length)
      fail(400,'Додайте окремі записи для вибраних ракурсів.');
    const inputs=videoIds.map(id=>owned(id,owner));
    return {urls:inputs.map(item=>`${serviceUrl(service)}/internal/recordings/${item.id}`),
      extensions:inputs.map(item=>item.type==='video/webm'?'webm':'mp4'),viewWindows};
  }
  return {find,owned,upload,analysisInput,separateInput};
}
