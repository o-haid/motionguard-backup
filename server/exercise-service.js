import { installLibraryDeletion } from './library-deletion-service.js';
import { randomUUID } from 'node:crypto';
import { actor, call, fail, integer, listen, number, openDb, requiredText, serviceApp, transaction } from './service.js';
import { exerciseDetails, exerciseInstruction, exerciseSettings, features, makeReference } from './motion.js';
import { averageViews, defaultStages, referenceCuts, referenceWindows, reviewedViews } from './planar-reference.js';
import { configurePlan, planSettingKeys } from './training.js';
import { recordings } from './recordings.js';
import { archiveJson, sendVideo } from './media.js';
import { librarySchema, seedAAOSLibrary, referenceReady, catalogMetadata } from './library-catalog.js';
import { startingPositions } from './reference-options.js';
import { exerciseEntry } from './complex-sequence.js';
import { librarySync } from './library-sync.js';

const app = serviceApp('exercises');
const db = openDb('exercises', librarySchema);
const synchronization=librarySync(db);
app.get('/api/library/sync',(req,res)=>res.json({items:synchronization.status(actor(req,'doctor').id)}));
app.post('/api/library/sync',(req,res)=>{synchronization.retry(actor(req,'doctor').id);res.json({ok:true});});
const media = recordings(db,app,'exercises','references');
const categoryDefaults={spine:'Спина',shoulder:'Плечовий пояс',knee:'Коліна'};
const categoryKey=value=>value.trim().toLocaleLowerCase('uk');
const categoryPalette=new Set(['rose','peach','sand','sage','blue','lavender']);
function categoriesOf(definition) {
  const primary=definition.category??categoryDefaults[definition.catalog?.slug]??'';
  return definition.categories??(primary?[primary]:[]);
}
function setCategoryColor(doctor,category,color) {
  if (color===null) db.prepare('DELETE FROM complex_category_colors WHERE doctor=? AND category=?').run(doctor,categoryKey(category));
  else db.prepare(`INSERT INTO complex_category_colors VALUES (?,?,?)
    ON CONFLICT(doctor,category) DO UPDATE SET color=excluded.color`).run(doctor,categoryKey(category),color);
}
const exercise = (id,doctor,version) => {
  const row = db.prepare(`SELECT e.id,v.version,v.definition FROM exercises e JOIN exercise_versions v ON e.id=v.exercise
    WHERE e.id=? AND e.doctor=? AND (? IS NULL OR v.version=?) ORDER BY v.version DESC LIMIT 1`).get(id,doctor,version??null,version??null);
  if (!row) fail(404,'Вправу або версію не знайдено.');
  const definition=JSON.parse(row.definition);
  return {id:row.id,version:row.version,...definition,referenceReady:referenceReady(definition)};
};
const complex = (id,doctor) => {
  const row = db.prepare(`SELECT c.id,v.version,v.definition FROM complexes c JOIN complex_versions v ON c.id=v.complex
    WHERE c.id=? AND c.doctor=? ORDER BY v.version DESC LIMIT 1`).get(id,doctor);
  if (!row) fail(404,'Комплекс не знайдено.');
  const definition=JSON.parse(row.definition);
  const latest=definition.exercises.map(item=>exercise(item.id,doctor));
  const pinned=configurePlan({exercises:latest.map((item,index)=>{
    const entry=definition.exercises[index];
    const source=item.referenceReady?item:exercise(item.id,doctor,entry.version);
    return {...source,...(entry.entryId?{entryId:entry.entryId}:{})};
  })},definition.configurations).exercises;
  const categories=categoriesOf(definition);
  const getColor=db.prepare('SELECT color FROM complex_category_colors WHERE doctor=? AND category=?');
  const categoryColors=Object.fromEntries(categories.map(name=>[name,getColor.get(doctor,categoryKey(name))?.color??null]));
  const category=categories[0]??'';
  return {id:row.id,version:row.version,...definition,
    categories,category,categoryColors,categoryColor:category?categoryColors[category]:null,
    exercises:pinned.map(item=>({id:item.id,...(item.entryId?{entryId:item.entryId}:{}),version:item.version,name:item.name,instruction:item.instruction,
      exerciseType:item.exerciseType,stages:item.stages,repetitions:item.repetitions,timeLimit:item.timeLimit,errorLimit:item.errorLimit,tempo:item.tempo,tempoTolerance:item.tempoTolerance,
      hintAttemptLimit:item.hintAttemptLimit,angleTolerance:item.angleTolerance,
      hasAngleAccents:[...(item.phases??[]),...(item.views??[]).flatMap(view=>view.phases??[])].some(phase=>phase?.criteria?.some(rule=>rule.joints?.length===3)),
      referenceReady:item.referenceReady,...catalogMetadata(item)})),
    ready:pinned.every(item=>item.referenceReady),readyCount:pinned.filter(item=>item.referenceReady).length,
    updatesAvailable:latest.some((item,index)=>item.version!==pinned[index].version),
    latestReady:latest.every(item=>item.referenceReady)};
};
const draft = (id,doctor) => {
  const row = db.prepare('SELECT * FROM drafts WHERE id=? AND doctor=?').get(id,doctor);
  if (!row) fail(404,'Чернетку не знайдено.');
  return row;
};
async function queueReference(doctor,exerciseId,config,input) {
  if(exerciseId) exercise(exerciseId,doctor);
  const id=randomUUID();
  db.prepare('INSERT INTO drafts VALUES (?,?,?,?,NULL)').run(id,doctor,exerciseId,JSON.stringify(config));
  try {await call('analysis','/jobs',{method:'POST',body:{id,...input}});}
  catch(error) {db.prepare('DELETE FROM drafts WHERE id=?').run(id);throw error;}
  return id;
}
function referenceTracks(result,config) {
  return averageViews(result,config.windows,config.stageCuts,config.stageZero).map((track,index)=>({...track,viewIndex:config.viewIndices?.[index]??index}));
}
function editableReview(tracks,review) {
  return {views:review?.views??tracks.map(()=>({edits:[],accents:[]})),
    stages:review?.stages??defaultStages(tracks[0]),keyFrames:review?.keyFrames??[]};
}
function saveReview(row,body,viewCount,version) {
  const config=JSON.parse(row.config);
  const {views,stages,keyFrames,name,instruction,startingPosition,mirror}=body??{};
  if (!Array.isArray(views)||views.length!==viewCount||views.some(view=>!view||
    !Array.isArray(view.accents)||view.accents.length>128||view.accents.some(note=>!note||!Number.isInteger(note.frame)||
      !Array.isArray(note.joints)||note.joints.some(joint=>typeof joint!=='string')||typeof (note.label??'')!=='string')||
    !Array.isArray(view.edits)||view.edits.length>600||view.edits.some(edit=>!edit||typeof edit.joint!=='string'||!Array.isArray(edit.point)||![2,3].includes(edit.point.length)||
      !edit.point.every(Number.isFinite))||
    (view.mirrorIntervals!==undefined&&(!Array.isArray(view.mirrorIntervals)||view.mirrorIntervals.some(range=>!range))))||
    !Array.isArray(stages)||!stages.length||stages.length>7||stages.some(stage=>!stage||!Number.isInteger(stage.frame)||typeof stage.name!=='string'||
      typeof (stage.description??'')!=='string'||stage.holdSeconds!==undefined&&(!Number.isFinite(stage.holdSeconds)||stage.holdSeconds<0||stage.holdSeconds>3600))||
    !Array.isArray(keyFrames)||keyFrames.length>23||!keyFrames.every(Number.isInteger)||typeof instruction!=='string'||typeof name!=='undefined'&&typeof name!=='string'||
    !Object.hasOwn(startingPositions,startingPosition)||typeof mirror!=='boolean') fail(400,'Перевірте дані чернетки.');
  const exerciseType=body.exerciseType??config.exerciseType??'dynamic';
  if (!['dynamic','static'].includes(exerciseType)) fail(400,'Оберіть тип вправи.');
  const reviewDraft={version,exerciseType,review:{views,stages,keyFrames},name:name??config.name,instruction,startingPosition,mirror};
  db.prepare('UPDATE drafts SET config=? WHERE id=?').run(JSON.stringify({...config,reviewDraft}),row.id);
}
function reviewedReference(config,tracks,body,sourceDraft) {
  const startingPosition=body?.startingPosition??config.startingPosition;
  const mirror=body?.mirror??config.mirror??false;
  if (startingPosition!==undefined&&!Object.hasOwn(startingPositions,startingPosition)) fail(400,'Оберіть вихідну позу.');
  if (typeof mirror!=='boolean') fail(400,'Перевірте налаштування віддзеркалення.');
  const previous=config.review;
  const keyFrames=body?.keyFrames??previous?.keyFrames??[];
  if (!Array.isArray(keyFrames)||keyFrames.length>23||new Set(keyFrames).size!==keyFrames.length) fail(400,'Перевірте ключові точки на шкалі.');
  const review={views:body?.views??previous?.views,stages:body?.stages??previous?.stages,
    keyFrames:keyFrames.map(frame=>integer(frame,1,23)).sort((a,b)=>a-b)};
  const exerciseType=body?.exerciseType??config.exerciseType??'dynamic';
  if (!['dynamic','static'].includes(exerciseType)) fail(400,'Оберіть тип вправи.');
  if (exerciseType==='static'&&review.stages.some((stage,index)=>(index>0||!config.stageZero)&&!(stage.holdSeconds>0&&stage.holdSeconds<=3600)))
    fail(400,'Укажіть тривалість кожного статичного утримання.');
  const reviewed=reviewedViews(tracks,review.views,review.stages,{mirror});
  if (exerciseType==='static'&&review.stages.some((stage,index)=>(index>0||!config.stageZero)&&!reviewed.some(track=>track.accents.some(note=>note.joints.length&&
    (note.scope==='interval'?note.frame<stage.frame&&note.endFrame>(review.stages[index-1]?.frame??0):note.frame===stage.frame)))))
    fail(400,'Позначте хоча б одну контрольну точку для кожного утримання.');
  const indices=config.viewIndices??tracks.map((_,index)=>index);
  const views=Array.from({length:Math.max(...indices)+1},(_,view)=>{
    const index=indices.indexOf(view);
    return index>=0?reviewed[index]:{...reviewed[0],frames:reviewed[0].frames.map(()=>({})),spatialFrames:undefined,accents:[],
      phases:reviewed[0].phases.map(phase=>({...phase,criteria:[]}))};
  });
  const instruction=exerciseInstruction(body?.instruction===undefined?config.instruction:body.instruction);
  return {...config,exerciseType,name:body?.name===undefined?config.name:requiredText(body.name),instruction,startingPosition,mirror,
    dimension:2,views,phases:views[0].phases,review,sourceDraft,status:'ready'};
}
async function publishedReference(id,doctor) {
  const {version,referenceReady:ready,id:exerciseId,...config}=exercise(id,doctor);
  if (!ready||!config.windows||!config.views?.length) fail(409,'Підготуйте відеоеталон вправи.');
  const sourceDraft=config.sourceDraft??db.prepare(`SELECT id FROM drafts WHERE doctor=? AND
    json_extract(published,'$.id')=? AND json_extract(published,'$.version')=?`).get(doctor,exerciseId,version)?.id;
  if (!sourceDraft) fail(409,'Початковий аналіз недоступний. Відкрийте нарізку, щоб переобробити записи.');
  let job;
  try {job=await call('analysis',`/jobs/${sourceDraft}`);}
  catch(error) {
    if (error.status!==404) throw error;
    fail(409,'Початковий аналіз недоступний. Відкрийте нарізку, щоб переобробити записи.');
  }
  if (job.status!=='done') fail(409,'Початковий аналіз еталона недоступний.');
  return {config,version,sourceDraft,tracks:referenceTracks(job.result,config)};
}
installLibraryDeletion(app,db,{exercise,complex});
app.get('/api/library', (req,res) => {
  const {id} = actor(req,'doctor');
  seedAAOSLibrary(db,id);
  res.json({
    exercises:db.prepare('SELECT id FROM exercises WHERE doctor=? ORDER BY created DESC').all(id).map(x=>exercise(x.id,id)),
    complexes:db.prepare('SELECT id FROM complexes WHERE doctor=? ORDER BY rowid DESC').all(id).map(x=>complex(x.id,id)),
    drafts:db.prepare('SELECT id,config FROM drafts WHERE doctor=? AND published IS NULL ORDER BY rowid DESC LIMIT 25').all(id)
      .map(x=>({id:x.id,name:JSON.parse(x.config).name})),
  });
});
app.post('/api/library/media', (req,res) => media.upload(req,res,actor(req,'doctor').id));
app.get('/api/library/media/:id', (req,res) => sendVideo(req,res,media.owned(req.params.id,actor(req,'doctor').id)));
app.get('/api/library/exercises/:id/reference',async(req,res)=>{
  const {id:doctor}=actor(req,'doctor');
  const {config,version,tracks,sourceDraft}=await publishedReference(req.params.id,doctor);
  const source=JSON.parse(draft(sourceDraft,doctor).config).reviewDraft;
  const settings=source?.version===version?source:config;
  res.json({version,tracks,name:settings.name,instruction:settings.instruction,review:editableReview(tracks,settings.review),
    exerciseType:settings.exerciseType??config.exerciseType,startingPosition:settings.startingPosition,mirror:settings.mirror,savedDraft:settings===source});
});
app.patch('/api/library/exercises/:id/reference',async(req,res)=>{
  const {id:doctor}=actor(req,'doctor');
  const {version,tracks,sourceDraft}=await publishedReference(req.params.id,doctor);
  if (req.body?.version!==version||exercise(req.params.id,doctor).version!==version)
    fail(409,'Еталон уже оновлено. Відкрийте актуальну версію перед редагуванням.');
  saveReview(draft(sourceDraft,doctor),req.body,tracks.length,version);
  res.json({ok:true});
});
app.post('/api/library/exercises/:id/reference',async(req,res)=>{
  const {id:doctor}=actor(req,'doctor');
  const id=req.params.id;
  const {config,version,tracks,sourceDraft}=await publishedReference(id,doctor);
  if (req.body?.version!==version) fail(409,'Еталон уже оновлено. Відкрийте актуальну версію перед редагуванням.');
  const definition=reviewedReference(config,tracks,req.body,sourceDraft);
  transaction(db,()=>{
    if (exercise(id,doctor).version!==version) fail(409,'Еталон уже оновлено. Відкрийте актуальну версію перед редагуванням.');
    db.prepare('INSERT INTO exercise_versions VALUES (?,?,?)').run(id,version+1,JSON.stringify(definition));
  });
  res.status(201).json({exercise:{id,version:version+1,...definition}});
});
app.post('/api/library/references', async (req,res) => {
  const {id:doctor} = actor(req,'doctor');
  const body = req.body || {};
  const previous=body.exercise ? exercise(body.exercise,doctor) : null;
  const windows=body.repeats===undefined?null:referenceWindows(body.repeats);
  const viewIndices=windows?(body.viewIndices??windows.map((_,index)=>index)):null;
  if (windows&&(!Array.isArray(viewIndices)||viewIndices.length!==windows.length||new Set(viewIndices).size!==viewIndices.length||viewIndices.some(view=>![0,1].includes(view))))
    fail(400,'Перевірте ракурс кожного запису.');
  const stageZero=body.stageZero===true;
  const settings=windows?exerciseDetails({repetitions:previous?.repetitions??5,errorLimit:previous?.errorLimit??10,
    tempo:previous?.tempo,tempoTolerance:previous?.tempoTolerance,instruction:previous?.instruction,...body},
    {requireInstruction:false}):exerciseSettings(body);
  const stageCuts=windows?referenceCuts(body.repeats,windows,stageZero):null;
  if (windows&&windows.flat().reduce((sum,[start,end])=>sum+(end-start),0)>1200)
    fail(400,'Сумарна тривалість позначених фрагментів має бути до 20 хв.');
  if (windows&&body.viewOffsets!==undefined&&(!Array.isArray(body.viewOffsets)||body.viewOffsets.length!==windows.length))
    fail(400,'Перевірте зсув кожної доріжки.');
  const viewOffsets=windows?(body.viewOffsets??windows.map(()=>0)).map(value=>number(value,0,3600)):null;
  const input=windows ? {...media.separateInput(body.videoIds,doctor,windows),referenceDepth:true}
    : await media.analysisInput(body,doctor,[[0,settings.phases.at(-1).end]]);
  const reviewSeed=windows&&previous?.review&&stageZero===(previous.stageZero===true)&&
    JSON.stringify(body.videoIds)===JSON.stringify(previous.videoIds)&&
    JSON.stringify(windows)===JSON.stringify(previous.windows)&&JSON.stringify(stageCuts)===JSON.stringify(previous.stageCuts??null)
    ?previous.review:null;
  const exerciseType=body.exerciseType??previous?.exerciseType??'dynamic';
  if (!['dynamic','static'].includes(exerciseType)) fail(400,'Оберіть тип вправи.');
  const config = {...catalogMetadata(previous),...settings,exerciseType,holdDurations:exerciseType==='static'?Array.from({length:6},(_,i)=>number(body.holdDurations?.[i]??10,1,3600)):undefined,videoIds:body.videoIds,startingPosition:previous?.startingPosition,mirror:previous?.mirror,
    ...(windows?{windows,stageCuts,stageZero,viewOffsets,viewIndices,reviewSeed,referenceDepth:true}:{offset:input.offset,calibrationId:body.calibrationId||null})};
  const id=await queueReference(doctor,body.exercise||null,config,input);
  res.status(202).json({id});
});
app.get('/api/library/references/:id', async (req,res) => {
  const {id:doctor} = actor(req,'doctor');
  const row = draft(req.params.id,doctor);
  if (row.published) return res.json({status:'published',exercise:JSON.parse(row.published)});
  const job = await call('analysis',`/jobs/${row.id}`);
  const config=JSON.parse(row.config);
  if (config.windows) {
    const tracks=job.status==='done'?referenceTracks(job.result,config):null;
    const saved=config.reviewDraft;
    const settings=saved??config;
    const review=tracks?editableReview(tracks,saved?.review??config.reviewSeed):null;
    if (review&&settings.exerciseType==='static') review.stages=review.stages.map((stage,index)=>({...stage,name:/^Етап/.test(stage.name)?(config.stageZero&&index===0?'Початкове положення':`Утримання ${index+(config.stageZero?0:1)}`):stage.name,holdSeconds:stage.holdSeconds??(config.stageZero&&index===0?0:config.holdDurations?.[index-(config.stageZero?1:0)]??10)}));
    return res.json({status:job.status,progress:job.progress,error:job.error,tracks,review,instruction:settings.instruction,name:settings.name,
      exerciseType:settings.exerciseType??config.exerciseType,startingPosition:settings.startingPosition,mirror:settings.mirror,savedDraft:!!saved,
      canReanalyze:job.status==='done'&&!config.referenceDepth});
  }
  res.json({status:job.status,progress:job.progress,error:job.error,
    preview:job.result ? job.result.samples.find(x=>Object.keys(x.points).length)?.points : null,
    dimension:job.result?.dimension});
});
app.patch('/api/library/references/:id',(req,res)=>{
  const row=draft(req.params.id,actor(req,'doctor').id);
  const {windows}=JSON.parse(row.config);
  if (row.published||!windows) fail(409,'Збереження розмітки для цієї чернетки недоступне.');
  saveReview(row,req.body,windows.length);
  res.json({ok:true});
});
app.post('/api/library/references/:id/reanalyze',async(req,res)=>{
  const {id:doctor}=actor(req,'doctor');
  const row=draft(req.params.id,doctor);
  const config=JSON.parse(row.config);
  if (row.published||!config.windows||config.referenceDepth) fail(409,'Для цієї чернетки повторний аналіз недоступний.');
  const input=media.separateInput(config.videoIds,doctor,config.windows);
  const id=await queueReference(doctor,row.exercise,{...config,referenceDepth:true},{...input,referenceDepth:true});
  res.status(202).json({id});
});
app.delete('/api/library/references/:id', async (req,res) => {
  const {id:doctor} = actor(req,'doctor');
  const row = draft(req.params.id,doctor);
  if (row.published) fail(409,'Версія вже опублікована.');
  await call('analysis',`/jobs/${row.id}`,{method:'DELETE'});
  db.prepare('DELETE FROM drafts WHERE id=? AND published IS NULL').run(row.id);
  res.json({ok:true});
});
app.post('/api/library/references/:id/publish', async (req,res) => {
  const {id:doctor} = actor(req,'doctor');
  const row = draft(req.params.id,doctor);
  if (row.published) return res.json({exercise:JSON.parse(row.published)});
  const job = await call('analysis',`/jobs/${row.id}`);
  if (job.status !== 'done') fail(409,'Дочекайтеся аналізу еталона.');
  const original = JSON.parse(row.config);
  const settings = req.body?.phases&&!original.windows ? {...original,...exerciseSettings({...original,...req.body})} : original;
  let definition;
  if (original.windows) {
    const {reviewSeed,reviewDraft,...reference}=settings;
    definition=reviewedReference({...reference,review:reviewDraft?.review??reviewSeed},referenceTracks(job.result,original),
      {...reviewDraft,...req.body},row.id);
  } else {
    if (settings.phases.at(-1).end > original.phases.at(-1).end) fail(400,'Подовження еталона потребує нового аналізу.');
    definition=makeReference(settings,job.result.samples.map(x=>({time:x.time,features:features(x.points)})),job.result.dimension);
  }
  definition.status='ready';
  if (job.result.dimension === 3) {
    try {
      definition.planarPhases=makeReference(settings,job.result.samples.map(x=>({time:x.time,features:features(x.poses?.[0])})),2).phases;
    } catch(error) { if (error.status!==422) throw error; }
    if (definition.planarPhases) {
      const side=job.result.samples.map(x=>({time:x.time,features:features(x.poses?.[1])}));
      definition.sidePlanarPhases=settings.phases.map(phase=>{
        try { return makeReference({...settings,phases:[phase]},side,2).phases[0]; }
        catch(error) { if (error.status!==422) throw error; return null; }
      });
    }
  }
  await archiveJson(`reference-analysis/${row.id}.json`,job.result);
  const published = transaction(db, () => {
    const latest = draft(row.id,doctor);
    if (latest.published) return JSON.parse(latest.published);
    const id = row.exercise || randomUUID();
    if (!row.exercise) db.prepare('INSERT INTO exercises VALUES (?,?,?)').run(id,doctor,new Date().toISOString());
    const {version} = db.prepare('SELECT COALESCE(MAX(version),0)+1 AS version FROM exercise_versions WHERE exercise=?').get(id);
    db.prepare('INSERT INTO exercise_versions VALUES (?,?,?)').run(id,version,JSON.stringify(definition));
    const result = {id,version,...definition};
    db.prepare('UPDATE drafts SET published=? WHERE id=?').run(JSON.stringify(result),row.id);
    return result;
  });
  res.status(201).json({exercise:published});
});
app.patch('/api/library/complex-categories/color',(req,res)=>{
  const {id:doctor}=actor(req,'doctor');
  const category=requiredText(req.body?.category,60),color=req.body?.color;
  if (color!==null&&!categoryPalette.has(color)) fail(400,'Оберіть колір із палітри категорії.');
  const definitions=db.prepare(`SELECT v.definition FROM complexes c JOIN complex_versions v ON v.complex=c.id
    WHERE c.doctor=? AND v.version=(SELECT MAX(version) FROM complex_versions WHERE complex=c.id)`).all(doctor);
  if (!definitions.some(row=>categoriesOf(JSON.parse(row.definition)).some(label=>categoryKey(label)===categoryKey(category))))
    fail(404,'Категорію не знайдено.');
  setCategoryColor(doctor,category,color);
  res.json({category,color});
});
app.post('/api/library/complexes', (req,res) => {
  const {id:doctor} = actor(req,'doctor');
  const body = req.body || {};
  const name = requiredText(body.name);
  if (!Array.isArray(body.exercises) || !body.exercises.length || body.exercises.length > 12) fail(400,'Оберіть від 1 до 12 вправ.');
  const exercises = body.exercises.map(id=>exercise(requiredText(id,80),doctor));
  const id = body.id || randomUUID();
  const previous=body.id ? complex(body.id,doctor) : null;
  const description=body.description ?? previous?.description ?? '';
  if (typeof description!=='string'||description.length>1000) fail(400,'Опис комплексу має містити до 1000 символів.');
  const categoryInput=body.categories??(body.category===undefined?previous?.categories??[]:
    typeof body.category==='string'&&!body.category.trim()?[]:[body.category]);
  if (!Array.isArray(categoryInput)||categoryInput.length>12) fail(400,'Додайте до 12 категорій.');
  const categories=[...new Map(categoryInput.map(value=>{
    const label=requiredText(value,60);
    return [categoryKey(label),label];
  })).values()];
  const category=categories[0]??'';
  const colors=body.categoryColors??(body.categoryColor===undefined?{}:{[category]:body.categoryColor});
  if (!colors||typeof colors!=='object'||Array.isArray(colors)||Object.entries(colors).some(([key,color])=>
    !categories.includes(key)||color!==null&&!categoryPalette.has(color))) fail(400,'Оберіть колір із палітри категорії.');
  const restSeconds=integer(body.restSeconds??previous?.restSeconds??0,0,600);
  let steps;
  const sameOrder=previous?.exercises.map(item=>item.id).join(',')===body.exercises.join(',');
  const requested=body.steps??(sameOrder?previous?.steps:undefined);
  if (requested!==undefined) {
    if (!Array.isArray(requested)||requested.length>24||
      JSON.stringify(requested.filter(step=>step?.exercise).map(step=>step.exercise))!==JSON.stringify(body.exercises))
      fail(400,'Перевірте порядок вправ і відпочинку.');
    steps=requested.map(step=>{
      if (step?.exercise) return {exercise:step.exercise,...(step.entryId!==undefined?{entryId:step.entryId}:{})};
      if (typeof step?.description!=='string'||step.description.length>500) fail(400,'Опис відпочинку має містити до 500 символів.');
      return {restSeconds:integer(step.restSeconds,1,600),description:step.description.trim()};
    });
  }
  const used=new Set();
  const exerciseSteps=steps?.filter(step=>step.exercise)??exercises.map(item=>({exercise:item.id}));
  const entries=exercises.map((item,index)=>{
    const step=exerciseSteps[index];
    if (step.entryId!==undefined&&(typeof step.entryId!=='string'||!/^entry-[a-f0-9-]{36}$/.test(step.entryId)))
      fail(400,'Перевірте входження вправи.');
    if (!step.entryId&&used.has(item.id)) step.entryId='entry-'+randomUUID();
    const key=step.entryId??item.id;
    if (used.has(key)) fail(400,'Кожен пункт комплексу має бути окремим.');
    used.add(key);
    return {...item,...(step.entryId?{entryId:step.entryId}:{})};
  });
  const configurations=body.configurations===undefined?
    Object.fromEntries(Object.entries(previous?.configurations??{}).filter(([key])=>used.has(key))):body.configurations;
  configurePlan({exercises:entries},configurations);
  const definition = {...catalogMetadata(previous),name,description:description.trim(),categories,category,
    ...(steps?{steps}:{restSeconds}),
    configurations,
    exercises:entries.map(item=>({id:item.id,version:item.version,name:item.name,...(item.entryId?{entryId:item.entryId}:{})}))};
  const version = transaction(db, () => {
    if (body.id) complex(body.id,doctor);
    else db.prepare('INSERT INTO complexes VALUES (?,?)').run(id,doctor);
    const {version:next} = db.prepare('SELECT COALESCE(MAX(version),0)+1 AS version FROM complex_versions WHERE complex=?').get(id);
    db.prepare('INSERT INTO complex_versions VALUES (?,?,?)').run(id,next,JSON.stringify(definition));
    for (const [label,color] of Object.entries(colors)) setCategoryColor(doctor,label,color);
    return next;
  });
  res.status(201).json({complex:{id,version,...definition,categoryColor:complex(id,doctor).categoryColor}});
});
function complexPlan(id,doctor) {
  const value = complex(id,doctor);
  return configurePlan({...value,exercises:value.exercises.map(item=>({
    ...exercise(item.id,doctor,item.version),...(item.entryId?{entryId:item.entryId}:{}),
  }))},value.configurations);
}
app.post('/internal/complex', (req,res) => {
  const {id,doctor} = req.body;
  const plan=complexPlan(id,doctor);
  if (!plan.ready) fail(409,'Підготуйте відеоеталони для всіх вправ комплексу.');
  res.json(plan);
});
app.post('/internal/assigned-complexes',(req,res)=>{
  const {doctor,items,summary}=req.body;
  const plans=new Map();
  const baselines=new Map();
  const resolved={};
  for (const item of items) {
    if (!plans.has(item.complex)) plans.set(item.complex,complexPlan(item.complex,doctor));
    const plan=plans.get(item.complex);
    const activeIds=new Set(plan.exercises.map(exerciseEntry));
    const overrides=item.overrides??Object.fromEntries((item.legacy??[]).filter(old=>activeIds.has(exerciseEntry(old))).map(old=>{
      const key=old.id+':'+old.version;
      if (!baselines.has(key)) baselines.set(key,exercise(old.id,doctor,old.version));
      const entry=exerciseEntry(old);
      const baseline=configurePlan({exercises:[{...baselines.get(key),entryId:old.entryId}]},
        item.settings?.[entry]?{[entry]:item.settings[entry]}:{}).exercises[0];
      const settings=planSettingKeys.filter(field=>old[field]!==undefined&&old[field]!==baseline[field]);
      return [entry,Object.fromEntries(settings.map(field=>[field,old[field]]))];
    }));
    const current=configurePlan(plan,Object.fromEntries(Object.entries(overrides).filter(([id])=>activeIds.has(id))));
    resolved[item.id]={...current,assignmentConfigurations:overrides,
      exercises:summary?current.exercises.map(item=>({
        ...Object.fromEntries(['id','entryId','version','name','dimension',...planSettingKeys].map(key=>[key,item[key]])),
        hasAngleAccents:plan.exercises.find(entry=>entry.id===item.id)?.views?.some(view=>view.phases?.some(phase=>phase?.criteria?.some(rule=>rule.joints?.length===3))),
      })):current.exercises};
  }
  res.json(resolved);
});
app.post('/internal/complex-colors',(req,res)=>{
  const {doctor,ids}=req.body??{};
  if (typeof doctor!=='string'||!Array.isArray(ids)||ids.some(id=>typeof id!=='string')) fail(400,'Перевірте список комплексів.');
  const requested=new Set(ids);
  const rows=db.prepare(`SELECT c.id,v.definition FROM complexes c JOIN complex_versions v ON c.id=v.complex
    WHERE c.doctor=? AND v.version=(SELECT MAX(version) FROM complex_versions WHERE complex=c.id)`).all(doctor);
  const colors=db.prepare('SELECT color FROM complex_category_colors WHERE doctor=? AND category=?');
  res.json(Object.fromEntries(rows.filter(row=>requested.has(row.id)).map(row=>{
    const [category]=categoriesOf(JSON.parse(row.definition));
    return [row.id,category?colors.get(doctor,categoryKey(category))?.color??null:null];
  })));
});
listen(app,'exercises');
