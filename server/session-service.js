import { prunePatientLibrary } from './library-removal.js';
import { discardMedia } from './media.js';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { actor, call, fail, internalHeaders, listen, openDb, requireLink, serviceApp, serviceUrl, transaction } from './service.js';
import { recordings } from './recordings.js';
import { archiveJson, sendVideo } from './media.js';
import { advanceLive, beginLive, configurePlan, dates, frontPhases, liveReport, newLive, offlineReport, planSettingKeys, validateFragments } from './training.js';
import { addLegacyReliability, advanceStages, interruptedStages, legacyOfflineReliability, liveViews, referenceEvidence, reportAssessment, requiredLiveViews, resolveStageHelp, stageSnapshot, startStages, validateViewFragments, viewPhases, viewReport } from './stage-training.js';
import { resultReliability } from './result-reliability.js';
import { offlinePlanViews } from './offline-views.js';
import { exerciseEntry, numberedExerciseNames, reportEntry, restsBefore } from './complex-sequence.js';
import { withoutAbsentPoints } from './limb-accommodations.js';

const app = serviceApp('sessions');
const db = openDb('sessions', `
  CREATE TABLE IF NOT EXISTS assignments (
    id TEXT PRIMARY KEY, doctor TEXT NOT NULL, patient TEXT NOT NULL, day TEXT NOT NULL,
    plan TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS assignments_patient_day ON assignments(patient,day);
  CREATE INDEX IF NOT EXISTS assignments_doctor_patient_day ON assignments(doctor,patient,day);
  CREATE TABLE IF NOT EXISTS offline_drafts (
    assignment TEXT PRIMARY KEY REFERENCES assignments(id),
    draft TEXT NOT NULL, updated TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rest_days (
    doctor TEXT NOT NULL, patient TEXT NOT NULL, day TEXT NOT NULL,
    PRIMARY KEY(doctor,patient,day)
  );
  CREATE INDEX IF NOT EXISTS rest_days_patient_day ON rest_days(patient,day);
  CREATE TABLE IF NOT EXISTS training (
    id TEXT PRIMARY KEY, assignment TEXT NOT NULL REFERENCES assignments(id), mode TEXT NOT NULL,
    status TEXT NOT NULL, state TEXT NOT NULL, report TEXT, created TEXT NOT NULL, ended TEXT,
    archived INTEGER NOT NULL DEFAULT 0, error TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS training_in_progress ON training(assignment)
    WHERE status IN ('active','queued');
  CREATE INDEX IF NOT EXISTS training_by_assignment ON training(assignment,status);
  CREATE TABLE IF NOT EXISTS training_feedback (
    session TEXT NOT NULL REFERENCES training(id), exercise TEXT NOT NULL, error_index INTEGER NOT NULL,
    hint TEXT NOT NULL, carry INTEGER NOT NULL, saved TEXT NOT NULL, PRIMARY KEY(session,exercise,error_index)
  );
`);
if (!db.prepare('PRAGMA table_info(assignments)').all().some(column=>column.name==='removed'))
  db.exec('ALTER TABLE assignments ADD COLUMN removed TEXT');
if (!db.prepare('PRAGMA table_info(training)').all().some(column=>column.name==='plan'))
  db.exec('ALTER TABLE training ADD COLUMN plan TEXT');
db.exec('CREATE TABLE IF NOT EXISTS removed_report_archives(id TEXT PRIMARY KEY)');
app.post('/internal/library-removal',(req,res)=>{
  const {doctor,exercises=[],complexes=[]}=req.body??{};
  if(typeof doctor!=='string'||!doctor||![exercises,complexes].every(ids=>Array.isArray(ids)&&ids.every(id=>typeof id==='string'))) fail(400,'Перевірте запит видалення.');
  res.json(prunePatientLibrary(db,{doctor,exercises,complexes}));
});
const media = recordings(db,app,'sessions','sessions');
const now = () => new Date().toISOString();
const unpack = row => ({...row,plan:JSON.parse(row.plan)});
const assignmentStatus = `
  EXISTS(SELECT 1 FROM training t WHERE t.assignment=a.id AND t.status IN ('active','queued')) AS inProgress,
  EXISTS(SELECT 1 FROM training t WHERE t.assignment=a.id) AS hasSessions,
  (SELECT json_group_array(DISTINCT COALESCE(json_extract(e.value,'$.entryId'),json_extract(e.value,'$.exercise'))) FROM training t,
    json_each(t.report,'$.exercises') e
    WHERE t.assignment=a.id AND t.status='completed' AND
    json_extract(e.value,'$.counted') >= json_extract(e.value,'$.target')) AS completedExercises`;
const assignmentReports = `(SELECT json_group_array(json_object('id',id,'exercises',json(exercises))) FROM (
  SELECT t.id,(SELECT json_group_array(COALESCE(json_extract(e.value,'$.entryId'),json_extract(e.value,'$.exercise'))) FROM json_each(t.report,'$.exercises') e
    WHERE json_extract(e.value,'$.counted') >= json_extract(e.value,'$.target')) AS exercises
  FROM training t WHERE t.assignment=a.id AND t.status IN ('completed','interrupted') AND t.report IS NOT NULL
  ORDER BY (t.status='completed') DESC,COALESCE(t.ended,t.created) DESC,t.rowid DESC
)) AS completedReports`;
function assignmentSummary(row) {
  return {...unpack(row),completedExercises:JSON.parse(row.completedExercises),inProgress:!!row.inProgress,hasSessions:!!row.hasSessions};
}
function assignment(id) {
  const row = db.prepare('SELECT * FROM assignments WHERE id=?').get(id);
  if (!row) fail(404,'Призначення не знайдено.');
  return unpack(row);
}
async function currentPlans(doctor,items,summary=false) {
  const linked=items.filter(item=>item.plan.id).map(({id,plan})=>({
    id,complex:plan.id,overrides:plan.assignmentConfigurations,settings:plan.configurations,
    ...(plan.assignmentConfigurations?{}:{legacy:plan.exercises.map(exercise=>Object.fromEntries(
      ['id','entryId','version',...planSettingKeys].map(key=>[key,exercise[key]])))}),
  }));
  return linked.length?call('exercises','/internal/assigned-complexes',{method:'POST',body:{doctor,items:linked,summary}}):{};
}
async function currentPlan(item) {
  return (await currentPlans(item.doctor,[item]))[item.id]??item.plan;
}
const planKey=plan=>createHash('sha256').update(JSON.stringify(plan)).digest('hex');
async function canRead(user,item) {
  if (user.role === 'patient' && user.id === item.patient) return;
  if (user.role === 'doctor' && user.id === item.doctor) return requireLink(user.id,item.patient);
  fail(404,'Призначення не знайдено.');
}
function training(id) {
  const row = db.prepare('SELECT * FROM training WHERE id=?').get(id);
  if (!row) fail(404,'Сесію не знайдено.');
  return { ...row,state:JSON.parse(row.state),plan:row.plan?JSON.parse(row.plan):null,report:row.report ? JSON.parse(row.report) : null };
}
function sessionAssignment(row) {
  const item=assignment(row.assignment);
  return row.plan?{...item,plan:row.plan}:item;
}
function reportFor(row,exercises,status) {
  if (row.state.measureReliability) exercises=exercises.map(exercise=>({...exercise,reliability:exercise.reliability??resultReliability()}));
  return {status,model:'SpinePose v2 small',mode:row.mode,startedAt:row.created,finishedAt:now(),exercises,
    needsAttention:exercises.some(exercise=>exercise.reliability?.score<60),
    assessment:reportAssessment(exercises,{missingAsZero:status==='interrupted'})};
}
function finish(row, report, state = row.state) {
  db.prepare("UPDATE training SET status=?,report=?,state=?,ended=? WHERE id=? AND status IN ('active','queued')")
    .run(report.status,JSON.stringify(report),JSON.stringify(state),report.finishedAt,row.id);
}
function publicTraining(row,plan,progress = null) {
  const current = row.mode==='live' && row.status==='active' ? plan.exercises[row.state.index] : null;
  const rest=row.state.restUntil?restsBefore(plan,row.state.index)[row.state.restPosition??0]:null;
  const live=row.mode==='live'&&row.status==='active'&&(current||rest);
  const planar = current && (row.state.stage==='demo' || !row.state.calibrationId) && !!frontPhases(current);
  const views=current?(row.state.keyStages?.views??liveViews(current)):[];
  return {id:row.id,assignment:row.assignment,mode:row.mode,status:row.status,created:row.created,ended:row.ended,error:row.error,
    report:row.report,videoIds:row.state.videoIds||[],videoViews:row.state.viewIndices,stageNotices:row.state.stageNotices||[],progress,archived:!!row.archived,
    live:live ? {current:current&&{...current,displayName:numberedExerciseNames(plan.exercises).get(exerciseEntry(current))},
      activeViews:row.state.activeViews,index:row.state.index,stage:row.state.stage,phase:current?.phases?.[row.state.phase]?.name,
      planar,frontEnabled:views.includes('front'),sideEnabled:views.includes('side'),
      requiredViews:current?requiredLiveViews(current,views):[],
      needsSide:planar && !!current.sidePlanarPhases?.[row.state.phase],
      hints:row.state.hints,trial:row.state.trial,
      correct:row.state.repeats.filter(r=>r.correct).length,attempts:row.state.repeats.length,
      keyStages:stageSnapshot(row.state,current),restUntil:row.state.restUntil??null,
      rest,revision:row.state.revision||0} : null};
}
const archivePending = new Set();
async function archive(row) {
  if (!row.report || row.archived || archivePending.has(row.id) || !process.env.OCI_BUCKET) return;
  archivePending.add(row.id);
  try {
    await archiveJson(`reports/${row.id}.json`,row.report);
    const current=db.prepare('SELECT report FROM training WHERE id=?').get(row.id);
    if(!current) await discardMedia(`reports/${row.id}.json`);
    else if(current.report===JSON.stringify(row.report)) db.prepare('UPDATE training SET archived=1 WHERE id=?').run(row.id);
  } catch(error) { console.error('Report archive retry pending:',error.name); }
  finally { archivePending.delete(row.id); }
}
function startRest(state,plan,position,now) {
  state.restPosition=position;
  const step=restsBefore(plan,state.index)[position];
  state.restUntil=step?now+step.restSeconds*1000:null;
}
function saveLive(row,plan) {
  row.state.revision=(row.state.revision||0)+1;
  if (row.state.index===plan.exercises.length&&!row.state.restUntil)
    finish(row,reportFor(row,liveReport(row.state,plan),'completed'));
  else db.prepare("UPDATE training SET state=? WHERE id=? AND status='active'").run(JSON.stringify(row.state),row.id);
  return training(row.id);
}
function updateLive(row,item,points = null,frameTime = Date.now(),sidePoints=null,view,frameEvidence,poses) {
  if (row.status!=='active' || row.mode!=='live') return row;
  const now=Date.now();
  if (row.state.restUntil) {
    if (row.state.restUntil>now) return row;
    startRest(row.state,item.plan,(row.state.restPosition??0)+1,now);
    return saveLive(row,item.plan);
  }
  const current = item.plan.exercises[row.state.index];
  if (!current || row.state.stage==='demo' || row.state.keyStages?.helpId) return row;
  if (row.state.keyStages) advanceStages(row.state,current,now,view,points,frameTime,frameEvidence?.[0]);
  else {
    if (frameEvidence&&frameTime>(row.state.clock??0)) {
      const stats=row.state.legacyReliability??={};
      addLegacyReliability(stats,current,row.state.phase,row.state.calibrationId?3:2,poses??[points,sidePoints],frameEvidence);
    }
    advanceLive(row.state,current,points,frameTime,sidePoints);
    if (current!==item.plan.exercises[row.state.index]&&row.state.legacyReliability) {
      row.state.results.at(-1).reliability=resultReliability(row.state.legacyReliability);
      delete row.state.legacyReliability;
    }
  }
  if (current!==item.plan.exercises[row.state.index]) startRest(row.state,item.plan,0,now);
  return saveLive(row,item.plan);
}
async function settle(row,item) {
  if (row.status !== 'queued') return {row:updateLive(row,item),progress:null};
  const job = await call('analysis',`/jobs/${row.id}`);
  if (job.status === 'done') {
    const exercises=row.state.viewFragments?viewReport(item.plan,row.state.viewFragments,job.result,row.state.viewIndices):
      offlineReport(item.plan,row.state.fragments,job.result).map((entry,index)=>({...entry,
        reliability:legacyOfflineReliability(item.plan.exercises[index],index,row.state.fragments,job.result)}));
    const report = reportFor(row,exercises,'completed');
    finish(row,report);
  } else if (job.status === 'failed' || job.status === 'cancelled') {
    db.prepare("UPDATE training SET status=?,error=?,ended=? WHERE id=? AND status='queued'")
      .run(job.status,job.error,now(),row.id);
  }
  return {row:training(row.id),progress:job.progress};
}
app.get('/api/training/assignments', async (req,res) => {
  const user = actor(req);
  const [start,end] = dates(req.query.from,req.query.to);
  let rows;
  if (user.role === 'doctor') {
    if (typeof req.query.patient !== 'string') fail(400,'Оберіть пацієнта.');
    await requireLink(user.id,req.query.patient);
    rows = db.prepare(`SELECT a.*, ${assignmentStatus}, ${assignmentReports} FROM assignments a WHERE removed IS NULL AND doctor=? AND patient=? AND day BETWEEN ? AND ? ORDER BY day,created`)
      .all(user.id,req.query.patient,start,end);
  } else rows = db.prepare(`SELECT a.*, ${assignmentStatus}, ${assignmentReports} FROM assignments a WHERE removed IS NULL AND patient=? AND day BETWEEN ? AND ? ORDER BY day,created`).all(user.id,start,end);
  const items=rows.map(assignmentSummary);
  const restDays=user.role==='doctor'?
    db.prepare('SELECT day FROM rest_days WHERE doctor=? AND patient=? AND day BETWEEN ? AND ? ORDER BY day').all(user.id,req.query.patient,start,end):
    db.prepare('SELECT DISTINCT day FROM rest_days WHERE patient=? AND day BETWEEN ? AND ? ORDER BY day').all(user.id,start,end);
  const byDoctor=Map.groupBy(items,item=>item.doctor);
  await Promise.all([...byDoctor].map(async ([doctor,assignments])=>{
    const plans=await currentPlans(doctor,assignments,true);
    for (const item of assignments) if (plans[item.id]) {
      item.plan=plans[item.id];item.categoryColor=item.plan.categoryColor;
    }
  }));
  const withReports=items.map(({completedReports,...item})=>{
    const reports=JSON.parse(completedReports);
    const matches=reports.find(report=>item.plan.exercises.every(exercise=>report.exercises.includes(exerciseEntry(exercise))))??
      reports.find(report=>item.plan.exercises.some(exercise=>report.exercises.includes(exerciseEntry(exercise))))??reports[0];
    return {...item,reportId:matches?.id??null};
  });
  const reportIds=withReports.flatMap(item=>item.reportId?[item.reportId]:[]);
  const scores=new Map(db.prepare(`SELECT id,status,json_extract(report,'$.assessment') AS assessment,
    CASE WHEN json_type(report,'$.assessment') IS NULL OR status='interrupted' THEN json_extract(report,'$.exercises') END AS legacy
    FROM training WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(reportIds)).map(row=>{
    const stored=row.assessment&&JSON.parse(row.assessment);
    const assessment=stored?.overall!=null?stored:reportAssessment(JSON.parse(row.legacy??'[]'),{missingAsZero:row.status==='interrupted'});
    return [row.id,assessment.overall];
  }));
  res.json({items:withReports.map(item=>({...item,score:scores.get(item.reportId)??null})),restDays:restDays.map(row=>row.day)});
});
app.put('/api/training/rest-days',async(req,res)=>{
  const {id:doctor}=actor(req,'doctor');
  const {patient,day,rest}=req.body??{};
  if (typeof patient!=='string'||typeof rest!=='boolean') fail(400,'Перевірте позначку відпочинку.');
  dates(day);
  await requireLink(doctor,patient);
  if (rest) db.prepare('INSERT OR IGNORE INTO rest_days VALUES (?,?,?)').run(doctor,patient,day);
  else db.prepare('DELETE FROM rest_days WHERE doctor=? AND patient=? AND day=?').run(doctor,patient,day);
  res.json({day,rest});
});
app.get('/api/training/reminders', (req,res) => {
  const user=actor(req,'patient');
  const [today]=dates(req.query.today);
  const items=db.prepare(`WITH upcoming AS (
    SELECT a.id,a.day,json_extract(a.plan,'$.name') AS name, ${assignmentStatus}
    FROM assignments a WHERE removed IS NULL AND patient=? AND day<=?
    AND EXISTS(SELECT 1 FROM json_each(a.plan,'$.exercises') p WHERE NOT EXISTS(
      SELECT 1 FROM training t,json_each(t.report,'$.exercises') e
      WHERE t.assignment=a.id AND t.status='completed'
      AND COALESCE(json_extract(e.value,'$.entryId'),json_extract(e.value,'$.exercise'))=
        COALESCE(json_extract(p.value,'$.entryId'),json_extract(p.value,'$.id'))
      AND json_extract(e.value,'$.counted')>=json_extract(e.value,'$.target')))
  ) SELECT id,day,name,COUNT(*) OVER() AS total FROM upcoming WHERE inProgress=0 ORDER BY day DESC LIMIT 10`).all(user.id,today);
  res.json({items:items.map(({id,day,name})=>({id,day,name})),total:items[0]?.total||0});
});
app.post('/api/training/assignments', async (req,res) => {
  const {id:doctor} = actor(req,'doctor');
  const {patient,complex,from,to,configurations} = req.body||{};
  if (typeof patient !== 'string' || typeof complex !== 'string') fail(400,'Оберіть пацієнта й комплекс.');
  const [start,end] = dates(from,to);
  await requireLink(doctor,patient);
  const plan = {...configurePlan(await call('exercises','/internal/complex',{method:'POST',body:{id:complex,doctor}}),configurations),
    assignmentConfigurations:configurations??{}};
  await requireLink(doctor,patient);
  const items=[];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let time=Date.parse(start); time<=Date.parse(end); time+=86400000) {
      const day = new Date(time).toISOString().slice(0,10);
      const duplicate = db.prepare(`SELECT id FROM assignments WHERE removed IS NULL AND doctor=? AND patient=? AND day=?
        AND json_remove(plan,'$.categoryColor','$.categoryColors')=json_remove(?,'$.categoryColor','$.categoryColors')`).get(doctor,patient,day,JSON.stringify(plan));
      if (duplicate) { items.push({id:duplicate.id,day}); continue; }
      const id=randomUUID();
      db.prepare('INSERT INTO assignments(id,doctor,patient,day,plan,created) VALUES (?,?,?,?,?,?)').run(id,doctor,patient,day,JSON.stringify(plan),now());
      items.push({id,day});
    }
    db.exec('COMMIT');
  } catch(error) { db.exec('ROLLBACK'); throw error; }
  res.status(201).json({items});
});
app.patch('/api/training/assignments/:id', async (req,res) => {
  const user=actor(req,'doctor');
  const initial=assignment(req.params.id);
  await canRead(user,initial);
  const latest=await currentPlan(initial);
  transaction(db,()=>{
    if (db.prepare('SELECT 1 FROM training WHERE assignment=?').get(req.params.id))
      fail(409,'У призначення вже є сесії. Для іншого навантаження створіть наступне призначення.');
    const item=assignment(req.params.id);
    if (item.removed) fail(404,'Призначення видалено.');
    if (planKey(item.plan)!==planKey(initial.plan)) fail(409,'Налаштування змінились. Відкрийте призначення повторно.');
    const overrides={...latest.assignmentConfigurations,...req.body?.configurations};
    for (const [id,settings] of Object.entries(req.body?.configurations??{}))
      overrides[id]={...latest.assignmentConfigurations?.[id],...settings};
    const plan={...configurePlan(latest,req.body?.configurations),assignmentConfigurations:overrides};
    db.prepare('UPDATE assignments SET plan=? WHERE id=?').run(JSON.stringify(plan),item.id);
  });
  res.json({ok:true});
});
app.delete('/api/training/assignments/:id', async (req,res)=>{
  const item=assignment(req.params.id);
  await canRead(actor(req,'doctor'),item);
  db.prepare('UPDATE assignments SET removed=? WHERE id=? AND removed IS NULL').run(now(),item.id);
  res.json({ok:true});
});
app.get('/api/training/assignments/:id', async (req,res) => {
  const item=assignment(req.params.id);
  await canRead(actor(req),item);
  if (item.removed) fail(404,'Призначення видалено.');
  const row=req.query.session?training(req.query.session):null;
  if (row&&row.assignment!==item.id) fail(404,'Сесію не знайдено.');
  const plan=row?sessionAssignment(row).plan:await currentPlan(item);
  res.json({item:{...item,plan},planKey:planKey(plan)});
});
app.get('/api/training/assignments/:id/reference/:video', async (req,res) => {
  const item=assignment(req.params.id);
  await canRead(actor(req),item);
  const row=req.query.session?training(req.query.session):null;
  if (row&&row.assignment!==item.id) fail(404,'Сесію не знайдено.');
  const plan=row?sessionAssignment(row).plan:await currentPlan(item);
  const videoId=req.params.video;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(videoId) ||
    !plan.exercises.some(exercise=>exercise.videoIds?.includes(videoId))) fail(404,'Еталон не знайдено.');
  const range=req.get('Range');
  const answer=await fetch(new URL(`/internal/recordings/${videoId}`,serviceUrl('exercises')),{
    redirect:'error',
    headers:{...internalHeaders(),...(range?{Range:range}:{})},signal:AbortSignal.timeout(180000),
  });
  for (const header of ['content-type','content-length','content-range','accept-ranges'])
    if (answer.headers.has(header)) res.set(header,answer.headers.get(header));
  res.status(answer.status);
  if (answer.body) await pipeline(Readable.fromWeb(answer.body),res);
  else res.end();
});
const getOfflineDraft=db.prepare('SELECT draft,updated FROM offline_drafts WHERE assignment=?');
function offlineDraftAssignment(req) {
  const patient=actor(req,'patient').id;
  const item=assignment(req.params.id);
  if (item.patient!==patient||item.removed) fail(404,'Призначення не знайдено.');
  return item;
}
app.get('/api/training/assignments/:id/offline-draft', (req,res)=>{
  const item=offlineDraftAssignment(req);
  const saved=getOfflineDraft.get(item.id);
  res.set('Cache-Control','private, no-store');
  res.json({draft:saved?{...JSON.parse(saved.draft),updated:saved.updated}:null});
});
app.put('/api/training/assignments/:id/offline-draft', async (req,res)=>{
  const item=offlineDraftAssignment(req);
  const plan=await currentPlan(item);
  const key=planKey(plan);
  const {videoIds,offsets,markings}=req.body??{};
  if (req.body?.planKey!==key) fail(409,'Комплекс оновлено. Відкрийте його повторно, щоб зберегти чернетку.');
  const viewIndices=req.body?.viewIndices??offlinePlanViews(plan);
  const allowed=offlinePlanViews(plan);
  if (!Array.isArray(viewIndices)||!viewIndices.length||new Set(viewIndices).size!==viewIndices.length||viewIndices.some(view=>!allowed.includes(view)))
    fail(400,'Перевірте ракурси записів.');
  const viewCount=viewIndices.length;
  const isTime=value=>Number.isFinite(value)&&value>=0&&value<=3600;
  if (!Array.isArray(videoIds)||videoIds.length!==viewCount||new Set(videoIds).size!==viewCount||
      !Array.isArray(offsets)||offsets.length!==viewCount||!offsets.every(isTime)||
      !Array.isArray(markings)||markings.length!==viewCount) fail(400,'Перевірте відео та зсув доріжок.');
  videoIds.forEach(video=>media.owned(video,item.patient));
  const entries=new Map(plan.exercises.map(exercise=>[exerciseEntry(exercise),exercise]));
  if (!markings.every((track,view)=>track&&typeof track==='object'&&!Array.isArray(track)&&
      Object.entries(track).every(([entry,rows])=>{
        const exercise=entries.get(entry);
        const phases=exercise?(viewPhases(exercise,viewIndices[view])??[]).filter(Boolean).length:0;
        return exercise&&Array.isArray(rows)&&rows.length===exercise.repetitions&&
          rows.every(row=>Array.isArray(row)&&row.length===phases+1&&row.every(time=>time===null||phases>0&&isTime(time)));
      }))) fail(400,'Перевірте розмітку вправ у чернетці.');
  offlineDraftAssignment(req);
  const draft={videoIds,offsets,markings,viewIndices,planKey:key};
  const updated=now();
  db.prepare(`INSERT INTO offline_drafts VALUES (?,?,?) ON CONFLICT(assignment)
    DO UPDATE SET draft=excluded.draft,updated=excluded.updated`).run(item.id,JSON.stringify(draft),updated);
  res.json({draft:{...draft,updated}});
});
app.get('/api/training/assignments/:id/offline-draft/video/:video', async (req,res)=>{
  const item=offlineDraftAssignment(req);
  const saved=getOfflineDraft.get(item.id);
  if (!saved||!JSON.parse(saved.draft).videoIds.includes(req.params.video)) fail(404,'Відео чернетки не знайдено.');
  res.set('Cache-Control','private, no-store');
  await sendVideo(req,res,media.owned(req.params.video,item.patient));
});
app.post('/api/training/media', (req,res) => media.upload(req,res,actor(req,'patient').id));
app.post('/api/training/sessions', async (req,res) => {
  const user=actor(req,'patient');
  const body=req.body||{};
  if (typeof body.assignment !== 'string' || !['live','offline'].includes(body.mode)) fail(400,'Оберіть комплекс і тип сесії.');
  const item=assignment(body.assignment);
  await canRead(user,item);
  if (item.removed) fail(404,'Призначення видалено.');
  const findActive=()=>db.prepare("SELECT id,mode FROM training WHERE assignment=? AND status IN ('active','queued')").get(item.id);
  const inProgress=findActive();
  if (inProgress?.mode===body.mode) return res.json({id:inProgress.id});
  if (inProgress) fail(409,'Завершіть або скасуйте поточну сесію цього комплексу.');
  const plan=await currentPlan(item);
  const {accommodations}=await call('accounts','/internal/relationship',{method:'POST',body:{doctor:item.doctor,patient:item.patient}});
  const fresh=assignment(item.id);
  if (fresh.removed) fail(404,'Призначення видалено.');
  if (planKey(fresh.plan)!==planKey(item.plan)||body.planKey&&body.planKey!==planKey(plan))
    fail(409,'Комплекс оновлено. Відкрийте його повторно.');
  const active=findActive();
  if (active?.mode===body.mode) return res.json({id:active.id});
  if (active) fail(409,'Для комплексу вже є активна сесія.');
  if (plan.ready===false) fail(409,'Підготуйте відеоеталони для всіх вправ комплексу.');
  if (Object.keys(accommodations??{}).length) {
    plan.accommodations=accommodations;
    plan.exercises=plan.exercises.map(exercise=>({...exercise,accommodations}));
  }
  const assignmentBeforeUpload=item.plan;
  item.plan=plan;
  const id=randomUUID();
  if (body.mode==='live') {
    if (item.plan.exercises.some(exercise=>!viewPhases(exercise,0))) fail(409,'Підготуйте фронтальний 2D-еталон для кожної вправи.');
    db.prepare("INSERT INTO training(id,assignment,mode,status,state,created,plan) VALUES (?,?,'live','active',?,?,?)")
      .run(id,item.id,JSON.stringify({...newLive(),measureReliability:true}),now(),JSON.stringify(plan));
  } else {
    const viewFragments=body.views===undefined?null:validateViewFragments(body.views,item.plan,body.viewIndices);
    const fragments=viewFragments?null:validateFragments(body.fragments,item.plan);
    const input=viewFragments ? media.separateInput(body.videoIds,user.id,viewFragments.map(track=>track.map(x=>[x.start,x.end])))
      : await media.analysisInput(body,user.id,fragments.map(x=>[x.start,x.end]));
    if (fragments) {
      const dimension=body.videoIds.length===2?3:2;
      if (fragments.some(x=>{
        const exercise=item.plan.exercises[x.exercise];
        return exercise.dimension!==dimension && !(dimension===2 && exercise.planarPhases);
      })) fail(400,'Для вибраних вправ потрібен еталон зі співставним ракурсом.');
    }
    if (db.prepare("SELECT 1 FROM training WHERE assignment=? AND status IN ('active','queued')").get(item.id)) fail(409,'Для комплексу вже є активна сесія.');
    const fresh=assignment(item.id);
    if (fresh.removed) fail(404,'Призначення видалено.');
    if (planKey(fresh.plan)!==planKey(assignmentBeforeUpload)) fail(409,'Лікар оновив призначення. Відкрийте його повторно.');
    const state={fragments,viewFragments,viewIndices:viewFragments?body.viewIndices:undefined,videoIds:body.videoIds,offset:input.offset,measureReliability:true};
    db.prepare("INSERT INTO training(id,assignment,mode,status,state,created,plan) VALUES (?,?,'offline','queued',?,?,?)")
      .run(id,item.id,JSON.stringify(state),now(),JSON.stringify(plan));
    try { await call('analysis','/jobs',{method:'POST',body:{id,...input,frameEvidence:true}}); }
    catch(error) { db.prepare("DELETE FROM training WHERE id=? AND status='queued'").run(id); throw error; }
  }
  res.status(201).json({id});
});
app.get('/api/training/sessions', async (req,res) => {
  const user=actor(req);
  const patient=user.role==='patient' ? user.id : req.query.patient;
  if (user.role==='doctor' && patient===undefined) {
    const {people}=await call('accounts','/internal/relationship/patients',{method:'POST',body:{doctor:user.id}});
    const names=new Map(people.map(person=>[person.id,person.name]));
    const items=db.prepare(`SELECT t.id,t.mode,t.status,t.created,t.ended,a.day,a.patient,json_extract(COALESCE(t.plan,a.plan),'$.name') AS name,
      COALESCE(json_extract(t.report,'$.needsAttention'),0) AS needsAttention
      FROM training t JOIN assignments a ON a.id=t.assignment WHERE a.doctor=?
      AND a.patient IN (SELECT value FROM json_each(?)) ORDER BY t.created DESC LIMIT 10`).all(user.id,JSON.stringify([...names.keys()]));
    return res.json({items:items.map(item=>({...item,patientName:names.get(item.patient)}))});
  }
  if (typeof patient !== 'string') fail(400,'Оберіть пацієнта.');
  if (user.role==='doctor') await requireLink(user.id,patient);
  const items=db.prepare(`SELECT t.id,t.mode,t.status,t.created,t.ended,a.day,json_extract(COALESCE(t.plan,a.plan),'$.name') AS name,
    COALESCE(json_extract(t.report,'$.needsAttention'),0) AS needsAttention
    FROM training t JOIN assignments a ON a.id=t.assignment
    WHERE a.patient=? AND (?='patient' OR a.doctor=?) ORDER BY CASE WHEN ?='doctor' THEN needsAttention ELSE 0 END DESC,t.created DESC LIMIT 100`)
    .all(patient,user.role,user.id,user.role);
  res.json({items});
});
app.get('/api/training/sessions/:id', async (req,res) => {
  const initial=training(req.params.id), item=sessionAssignment(initial);
  const patientName=await canRead(actor(req),item);
  const {row,progress}=await settle(training(initial.id),item);
  const data=publicTraining(row,item.plan,progress);
  if (data.report) {
    const names=numberedExerciseNames(item.plan.exercises);
    const missingAsZero=row.status==='interrupted';
    const exercises=missingAsZero&&!data.report.exercises.length?liveReport(newLive(),item.plan):data.report.exercises;
    data.report={...data.report,assessment:missingAsZero?reportAssessment(exercises,{missingAsZero}):
      data.report.assessment??reportAssessment(exercises),
      exercises:exercises.map(result=>{
      const exercise=item.plan.exercises.find(entry=>exerciseEntry(entry)===reportEntry(result));
      const evidence=(frame,phase,view)=>referenceEvidence(exercise,phase,view,frame);
      const stages=result.stages?.map(stage=>stage.views?
        {...stage,views:stage.views.map(view=>({...view,evidence:evidence(view.evidence,stage.name,view.view)}))}:
        {...stage,evidence:evidence(stage.evidence,stage.name,stage.view)});
      const errors=result.errors.map(error=>{
        const stage=stages?.find(stage=>stage.name===error.phase&&stage.repeat===error.repeat&&
          (!error.view||stage.view===error.view||stage.views?.some(view=>view.view===error.view))&&stage.status!=='passed');
        return {...error,evidence:evidence(error.evidence,error.phase,error.view)??stage?.evidence,
          views:stage?.views?.filter(view=>!error.view||view.view===error.view)};
      });
      const assessment=reportAssessment([result],{missingAsZero});
      return {...result,displayName:names.get(reportEntry(result)),stages,errors,quality:assessment.quality,assessment};
    })};
    data.feedback=db.prepare('SELECT exercise,error_index AS errorIndex,hint,carry FROM training_feedback WHERE session=?').all(row.id);
  }
  const previousFeedback=db.prepare(`SELECT json_extract(x.value,'$.exercise') AS exercise,f.hint, json_extract(e.value,'$.hint') AS description
    FROM training_feedback f JOIN training t ON t.id=f.session JOIN assignments a ON a.id=t.assignment
    JOIN json_each(t.report,'$.exercises') x ON COALESCE(json_extract(x.value,'$.entryId'),json_extract(x.value,'$.exercise'))=f.exercise
    JOIN json_each(x.value,'$.errors') e ON e.key=f.error_index
    WHERE a.doctor=? AND a.patient=? AND f.carry=1 AND f.saved<=?
    AND NOT EXISTS(SELECT 1 FROM training next JOIN assignments p ON p.id=next.assignment
      JOIN json_each(COALESCE(next.plan,p.plan),'$.exercises') y ON json_extract(y.value,'$.id')=json_extract(x.value,'$.exercise')
      WHERE p.doctor=a.doctor AND p.patient=a.patient AND next.id<>t.id AND next.created>=f.saved AND next.created<?)
    ORDER BY f.saved DESC LIMIT 100`).all(item.doctor,item.patient,row.created,row.created);
  if (data.live?.current) data.live.feedback=previousFeedback.filter(entry=>entry.exercise===data.live.current.id);
  if (data.report) data.previousFeedback=previousFeedback;
  res.json({...data,planName:item.plan.name,day:item.day,patient:item.patient,patientName});
});
app.put('/api/training/sessions/:id/feedback', async (req,res)=>{
  const user=actor(req,'doctor'), row=training(req.params.id);
  await canRead(user,assignment(row.assignment));
  const {exercise,errorIndex,hint,carry}=req.body??{};
  const result=row.report?.exercises.find(item=>reportEntry(item)===exercise);
  if (!Number.isInteger(errorIndex)||!result?.errors[errorIndex]) fail(404,'Помилку не знайдено.');
  if (typeof hint!=='string'||hint.length>1000||typeof carry!=='boolean') fail(400,'Перевірте підказку та позначку.');
  db.prepare(`INSERT INTO training_feedback(session,exercise,error_index,hint,carry,saved) VALUES (?,?,?,?,?,?)
    ON CONFLICT(session,exercise,error_index) DO UPDATE SET hint=excluded.hint,carry=excluded.carry,saved=excluded.saved`)
    .run(row.id,exercise,errorIndex,hint.trim(),Number(carry),now());
  res.json({exercise,errorIndex,hint:hint.trim(),carry});
});
app.get('/api/training/sessions/:id/video/:video', async (req,res) => {
  const row=training(req.params.id), item=assignment(row.assignment);
  await canRead(actor(req),item);
  if (!row.state.videoIds?.includes(req.params.video)) fail(404,'Відеозапис не знайдено.');
  await sendVideo(req,res,media.owned(req.params.video,item.patient));
});
app.get('/api/training/sessions/:id/skeleton', async (req,res) => {
  const row=training(req.params.id), item=sessionAssignment(row);
  await canRead(actor(req),item);
  if (row.mode!=='offline' || row.status!=='completed') fail(404,'Скелетні кадри недоступні.');
  const job=await call('analysis',`/jobs/${row.id}`,{timeout:30000});
  const visible=points=>withoutAbsentPoints(points,item.plan.accommodations);
  if (job.result.views) return res.json({views:job.result.views.map(view=>({...view,
    samples:view.samples.map(sample=>({time:sample.time,points:visible(sample.points),approx3d:visible(sample.approx3d)})),
  }))});
  res.json({sizes:job.result.sizes,offset:row.state.offset || 0,
    approximate:job.result.dimension===2 ? visible(job.result.samples.find(x=>Object.keys(x.approx3d||{}).length)?.approx3d) : null,
    samples:job.result.samples.map(x=>({time:x.time,poses:(x.poses || [x.points]).map(visible)}))});
});
app.post('/api/training/sessions/:id/begin', async (req,res) => {
  const user=actor(req,'patient'), initial=training(req.params.id), item=sessionAssignment(initial);
  await canRead(user,item);
  const row=training(req.params.id);
  if (row.mode!=='live' || row.status!=='active') fail(409,'Сесія не активна.');
  if (row.state.restUntil||row.state.stage!=='demo'||(req.body?.exerciseIndex!==undefined&&req.body.exerciseIndex!==row.state.index))
    return res.json(publicTraining(row,item.plan));
  if (row.state.index===0&&row.state.restPosition===undefined&&restsBefore(item.plan,0).length) {
    startRest(row.state,item.plan,0,Date.now());
    return res.json(publicTraining(saveLive(row,item.plan),item.plan));
  }
  if (req.body?.activeViews!==undefined) {
    const views=req.body.activeViews;
    if (!Array.isArray(views)||!views.length||views.length>2||new Set(views).size!==views.length||views.some(view=>!['front','side'].includes(view)))
      fail(400,'Оберіть хоча б один ракурс.');
    row.state.activeViews=views;
    db.prepare('UPDATE training SET state=? WHERE id=?').run(JSON.stringify(row.state),row.id);
  }
  if (req.body?.prepareOnly===true) return res.json(publicTraining(row,item.plan));
  if (req.body?.separate===true||item.plan.exercises[row.state.index]?.views||item.plan.accommodations) {
    const state=startStages(row.state,item.plan.exercises[row.state.index],Date.now(),req.body?.guided===true);
    state.revision=(row.state.revision||0)+1;
    db.prepare('UPDATE training SET state=? WHERE id=?').run(JSON.stringify(state),row.id);
    return res.json(publicTraining(training(row.id),item.plan));
  }
  const {calibrationId}=req.body||{};
  const planar=!!frontPhases(item.plan.exercises[row.state.index]);
  if (!planar) {
    if (typeof calibrationId !== 'string' || !/^[a-f0-9]{64}$/.test(calibrationId)) fail(400,'Спочатку відкалібруйте дві камери.');
    await call('cameras',`/internal/calibrations/${calibrationId}/${user.id}`);
  }
  const fresh=training(row.id);
  if (fresh.status!=='active' || fresh.state.index!==row.state.index) fail(409,'Вправа вже змінилася.');
  const state=beginLive(fresh.state,item.plan.exercises[fresh.state.index]);
  state.calibrationId=planar?null:calibrationId;
  db.prepare('UPDATE training SET state=? WHERE id=?').run(JSON.stringify(state),row.id);
  res.json(publicTraining(training(row.id),item.plan));
});
app.post('/api/training/sessions/:id/stage-ready', async (req,res) => {
  const user=actor(req,'patient'), item=sessionAssignment(training(req.params.id));
  await canRead(user,item);
  const row=training(req.params.id);
  const active=row.state.keyStages;
  const {exerciseIndex,stageIndex,repeat}=req.body??{};
  if (row.mode==='live'&&row.status==='active'&&active?.awaitingCue&&row.state.index===exerciseIndex&&
      active.index===stageIndex&&active.repeats.length+1===repeat) {
    active.awaitingCue=false;
    active.started=Date.now();
    return res.json(publicTraining(saveLive(row,item.plan),item.plan));
  }
  res.json(publicTraining(row,item.plan));
});
app.post('/api/training/sessions/:id/stage-help', async (req,res) => {
  const user=actor(req,'patient'), item=sessionAssignment(training(req.params.id));
  await canRead(user,item);
  const {exerciseIndex,id,choice}=req.body??{};
  if (!Number.isInteger(exerciseIndex)||!Number.isInteger(id)||!['retry','example','skip'].includes(choice))
    fail(400,'Оберіть дію для підказки.');
  const row=training(req.params.id);
  const now=Date.now();
  if (row.mode==='live'&&row.status==='active'&&row.state.index===exerciseIndex&&
      resolveStageHelp(row.state,item.plan.exercises[exerciseIndex],id,choice,now)) {
    if (row.state.index!==exerciseIndex) startRest(row.state,item.plan,0,now);
    return res.json(publicTraining(saveLive(row,item.plan),item.plan));
  }
  res.json(publicTraining(row,item.plan));
});
app.post('/internal/live-sample', (req,res) => {
  const {id,patient,paired,points,sidePoints,calibrationId,capturedAt,exerciseIndex,view,frameEvidence,poses}=req.body||{};
  if (typeof id !== 'string') fail(400,'Вкажіть сесію.');
  const row=training(id), item=sessionAssignment(row);
  if (item.patient!==patient || row.mode!=='live') fail(404,'Сесію не знайдено.');
  if (row.status!=='active' || row.state.stage==='demo' || (exerciseIndex!==undefined && exerciseIndex!==row.state.index)) {
    return res.json(publicTraining(row,item.plan));
  }
  if (row.state.keyStages&&!row.state.keyStages.views.includes(view)) fail(409,'Оберіть ракурс поточного етапу.');
  if (row.state.calibrationId ? !paired || calibrationId!==row.state.calibrationId : !!calibrationId) {
    fail(409,'Кадри не відповідають режиму поточної вправи.');
  }
  res.json(publicTraining(updateLive(row,item,points,capturedAt,sidePoints,view,frameEvidence,poses),item.plan));
});
app.post('/api/training/sessions/:id/stop', async (req,res) => {
  const user=actor(req,'patient'), row=training(req.params.id), item=sessionAssignment(row);
  await canRead(user,item);
  if (row.status==='queued') {
    finish(row,reportFor(row,liveReport(newLive(),item.plan),'interrupted'));
    await call('analysis',`/jobs/${row.id}`,{method:'DELETE'}).catch(()=>{});
  }
  if (row.status==='active') {
    const report=liveReport(row.state,item.plan);
    if (row.state.keyStages) report[row.state.index]=interruptedStages(row.state,item.plan.exercises[row.state.index]);
    else if (report[row.state.index]&&row.state.legacyReliability) report[row.state.index].reliability=resultReliability(row.state.legacyReliability);
    finish(row,reportFor(row,report,'interrupted'));
  }
  res.json(publicTraining(training(row.id),item.plan));
});
let sweeping=false;
setInterval(async () => {
  if (sweeping) return;
  sweeping=true;
  try {
    for(const entry of db.prepare('SELECT id FROM removed_report_archives LIMIT 20').all()) {
      try {await discardMedia(`reports/${entry.id}.json`);db.prepare('DELETE FROM removed_report_archives WHERE id=?').run(entry.id);} catch { /* Retry cloud deletion. */ }
    }
    for (const entry of db.prepare("SELECT id FROM training WHERE status IN ('queued','active') ORDER BY created LIMIT 50").all()) {
      const row=training(entry.id);
      try { await settle(row,sessionAssignment(row)); } catch { /* Retry on the next pass. */ }
    }
    for (const entry of db.prepare('SELECT id FROM training WHERE report IS NOT NULL AND archived=0 LIMIT 10').all())
      await archive(training(entry.id));
  } finally { sweeping=false; }
},5000).unref();
listen(app,'sessions');
