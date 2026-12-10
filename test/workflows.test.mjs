import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { features, makeReference } from '../server/motion.js';
import { advanceLive,beginLive,configurePlan,dates,newLive,offlineReport,validateFragments } from '../server/training.js';
import { averageViews,referenceCuts,referenceWindows,reviewedViews } from '../server/planar-reference.js';
import { advanceStages,exerciseQuality,interruptedStages,referenceEvidence,reportAssessment,requiredLiveViews,resolveStageHelp,stageSnapshot,startStages,validateViewFragments,viewReport } from '../server/stage-training.js';
import { mirrorBodyWords, stageAngleBounds } from '../server/reference-options.js';
import { addReliabilityFrame, resultReliability } from '../server/result-reliability.js';
import { offlinePlanViews } from '../server/offline-views.js';
import { projectReferencePoint,referenceProjection,referenceDragDelta,moveReferencePoint,referencePlanes } from '../web/src/reference-projection.js';
import { referenceIntro, referenceJointsAt } from '../web/src/reference-annotations.js';
import { demonstrationTrack, startingPoseTrack } from '../web/src/reference-demonstration.js';
import { markOfflineBoundary, moveOfflineTrack, offlineBoundaryTargets, offlineStageClip } from '../web/src/offline-timeline.js';
import { cameraFrameLight } from '../web/src/camera-lighting.js';
import { stageCountAnnouncement, stageTempoDuration, tempoAnnouncement } from '../server/exercise-tempo.js';
import { cameraAnalysisHealth, sessionFrameProfile, trackedOverlayJoints } from '../web/src/camera-utils.js';

test('patient cues mirror body sides and preserve directions in camera coordinates',()=>{
  assert.equal(mirrorBodyWords('Підніміть ЛІВУ руку, зігніть правий лікоть і змістіться ліворуч на екрані.'),
    'Підніміть ПРАВУ руку, зігніть лівий лікоть і змістіться ліворуч на екрані.');
  assert.equal(mirrorBodyWords('Правою рукою', {directions:true}),'Лівою рукою');
});

test('analysis notices appear after persistent errors and clear after two good frames',()=>{
  const start={message:''};
  const fail=cameraAnalysisHealth(start,'Втрачено кадр',100);
  assert.equal(cameraAnalysisHealth(fail,'Втрачено кадр',1000).message,'');
  const warning=cameraAnalysisHealth(fail,'Втрачено кадр',1300);
  assert.equal(warning.message,'Втрачено кадр');
  const recovering=cameraAnalysisHealth(warning,'',1500);
  assert.equal(recovering.message,'Втрачено кадр');
  assert.equal(cameraAnalysisHealth(recovering,'',1700).message,'');
});

test('a slow connection reduces side-camera cadence and preserves image detail',()=>{
  const normal=sessionFrameProfile('side',false), slow=sessionFrameProfile('side',true);
  assert.equal(slow.maxSize,normal.maxSize);
  assert.equal(slow.quality,normal.quality);
  assert.ok(slow.interval>normal.interval);
  assert.ok(normal.interval<75&&slow.interval<150);
  assert.ok(slow.maxSize>sessionFrameProfile('front',true).maxSize);
});

test('tracked points stay eligible for display when the torso cannot project target rings',()=>{
  const target={offsets:{left_wrist:[0,1],spine_02:[0,0]}};
  assert.deepEqual(trackedOverlayJoints(target,[]),['left_wrist','spine_02']);
  assert.deepEqual(trackedOverlayJoints(null,[{joints:['left_wrist','left_wrist']}]),['left_wrist']);
});

test('camera lighting updates after automatic exposure settles during the demonstration',()=>{
  const frame=level=>new Uint8ClampedArray(10*10*4).fill(level);
  assert.equal(cameraFrameLight(frame(38),10,10,null),'dark');
  assert.equal(cameraFrameLight(frame(247),10,10,'dark'),'light');
  assert.equal(cameraFrameLight(frame(118),10,10,'dark'),'light');
  assert.equal(cameraFrameLight(frame(100),10,10,'light'),'light');
  assert.equal(cameraFrameLight(frame(100),10,10,'dark'),'dark');
  assert.equal(cameraFrameLight(frame(90),10,10,'light'),'dark');
  const mixed=frame(25);
  for(let y=2;y<8;y++) for(let x=2;x<4;x++) mixed.fill(250,(y*10+x)*4,(y*10+x)*4+3);
  assert.equal(cameraFrameLight(mixed,10,10,'dark'),'light');
});

test('offline tracks share timeline time and retain separate source cuts when shifted or edited',()=>{
  const phases=[[{name:'Рух'},{name:'Повернення'}],[{name:'Рух'},{name:'Повернення'}]];
  const durations=[10,10];
  const offsets=moveOfflineTrack([0,0],durations[1],1,2);
  assert.deepEqual(offsets,[0,2]);
  const rows=[[[3,4,8]],[[1,3,7]]];
  const single=offlineBoundaryTargets(phases,[1],1,1);
  const adjusted=markOfflineBoundary(rows,durations,offsets,single,0,6);
  assert.deepEqual(adjusted,[[[3,4,8]],[[1,4,7]]]);
  const together=offlineBoundaryTargets(phases,[0,1],0,1);
  assert.deepEqual(markOfflineBoundary(adjusted,durations,offsets,together,0,7),[[[3,7,8]],[[1,5,7]]]);
  assert.equal(markOfflineBoundary(adjusted,durations,offsets,together,0,8.5),null);
  assert.deepEqual(moveOfflineTrack(offsets,durations[0],0,3),[3,2]);
  assert.deepEqual(moveOfflineTrack([3,5],durations[0],0,-6),[0,5]);
  assert.deepEqual(offlineStageClip(adjusted,phases,0,{view:0,repeat:0,stage:1}),{stage:1,start:4,end:8});
  assert.deepEqual(offlineStageClip(adjusted,phases,1,{view:0,repeat:0,stage:1}),{stage:1,start:4,end:7});
  assert.equal(offlineStageClip([rows[0],[[1,4,null]]],phases,1,{view:0,repeat:0,stage:1}),null);
  assert.deepEqual(offlineStageClip([rows[0],[[1,3,5,7]]],
    [phases[0],[{name:'Початок'},...phases[1]]],1,{view:0,repeat:0,stage:0}),{stage:1,start:3,end:5});
});

test('overall assessment averages execution, quality and tempo and preserves missing scores',()=>{
  const result={correct:1,attempted:2,stages:[{views:[{distance:0,tempoScore:40}]}],errors:[]};
  assert.deepEqual(reportAssessment([result]),{execution:50,quality:100,tempo:40,overall:63});
  assert.deepEqual(reportAssessment([{...result,stages:[{distance:0}]}]),{execution:50,quality:100,tempo:null,overall:null});
  assert.deepEqual(reportAssessment([{...result,correct:0,stages:[{distance:0,tempoScore:0}]}]),
    {execution:0,quality:100,tempo:0,overall:33});
  assert.deepEqual(reportAssessment([],{missingAsZero:true}),{execution:0,quality:0,tempo:0,overall:0});
  assert.deepEqual(reportAssessment([{...result,stages:[{distance:0}]}],{missingAsZero:true}),
    {execution:50,quality:100,tempo:0,overall:50});
});
import { ukrainianSpeech } from '../server/ukrainian-speech.js';

const standing = {left_hip:[0,1],left_knee:[0,0],left_ankle:[0,-1]};
const bent = {left_hip:[0,1],left_knee:[0,0],left_ankle:[1,0]};
const pointTrack = [[0,standing],[.2,standing],[.4,standing],[.6,standing],[.8,standing],
  [1,bent],[1.2,bent],[1.4,bent],[1.6,bent],[1.8,bent]].map(([time,points])=>({time,points,poses:[points]}));
const phases = ['Старт','Згинання'].map((name,i)=>({name,start:i,end:i+1,criteria:[{metric:'leftKnee',tolerance:12,hint:'Перевірте положення ноги.'}]}));
const settings={name:'Тестова вправа',instruction:'Тестова інструкція',phases,repetitions:1,timeLimit:30,errorLimit:4,tempoTolerance:50};
const fragments=[{exercise:0,phases:[{start:0,end:1},{start:1,end:2}]}];

const posed={hip:[100,100],neck:[100,50],left_shoulder:[80,50],right_shoulder:[120,50],
  left_hip:[88,100],right_hip:[112,100],left_knee:[90,133],right_knee:[110,133]};
const frameEvidence=(points,light=140,confidence=.9)=>({light,size:[200,200],
  joints:Object.fromEntries(Object.entries(points).map(([name,position])=>[name,[...position,confidence]]))});

test('reliability uses raw confidence of required points and separates visibility, quality and perspective',()=>{
  const stats={};
  const joints=['right_knee'];
  const {right_knee,...occluded}=posed;
  addReliabilityFrame(stats,'front',joints,posed,frameEvidence(posed),posed);
  const raw=frameEvidence(posed);
  raw.joints.right_knee=[...right_knee,.25];
  raw.joints.left_knee=[-10,1,0];
  addReliabilityFrame(stats,'front',joints,occluded,raw,posed);
  const result=resultReliability(stats);
  assert.deepEqual([result.score,result.visibility,result.videoQuality],[50,50,100]);
  assert.ok(Math.abs(result.confidence-57.5)<1e-8);
  assert.deepEqual(result.reasons.find(reason=>reason.code==='visibility').joints,joints);
  const peaks={};
  for (const value of [.25,1.25]) addReliabilityFrame(peaks,'front',joints,posed,frameEvidence(posed,140,value),posed);
  assert.equal(resultReliability(peaks).confidence,75);

  const wrongSide={...posed,left_shoulder:[98,50],right_shoulder:[102,50],left_hip:[99,100],right_hip:[101,100]};
  const mismatch={};
  addReliabilityFrame(mismatch,'front',joints,wrongSide,frameEvidence(wrongSide),posed);
  assert.deepEqual(resultReliability(mismatch).reasons,[{code:'perspective',view:'front'}]);
  const poor={};
  for (const points of [posed,{...posed,right_knee:[199,133]}]) {
    addReliabilityFrame(poor,'front',joints,points,frameEvidence(points,points===posed?35:140),posed);
  }
  assert.deepEqual(resultReliability(poor).reasons,[{code:'light'},{code:'crop'}]);
  assert.equal(resultReliability(stats,['front','side']).score,0);
  assert.deepEqual(resultReliability().reasons,[{code:'no-data'}]);
});

test('online and offline reliability accept a single required side view and preserve exercise scoring',()=>{
  const phase={name:'Вихідне положення',frame:1,start:0,end:1,criteria:[]};
  const track={frames:[posed,posed],phases:[phase],duration:1};
  const exercise={...settings,id:'side-only',views:[track,{...track,accents:[{scope:'pose',frame:1,joints:['right_knee']}]}]};
  const plan={exercises:[exercise]};
  assert.deepEqual(offlinePlanViews(plan),[1]);
  assert.deepEqual(requiredLiveViews(exercise),['side']);
  const evidence=frameEvidence(posed,140,.54);
  const state=startStages(newLive(),exercise,1000);
  advanceStages(state,exercise,1100,'side',posed,1100,evidence);
  advanceStages(state,exercise,1200,'side',posed,1200,evidence);
  assert.equal(state.results[0].counted,1);
  assert.equal(state.results[0].reliability.score,54);
  assert.equal(state.results[0].reliability.videoQuality,100);

  const marks=validateViewFragments([[{exercise:0,start:0,end:1,cuts:[]}]],plan,[1]);
  const sample={time:.2,points:posed};
  const offline=samples=>viewReport(plan,marks,{views:[{samples}]},[1])[0];
  const {reliability,...scored}=offline([{...sample,frameEvidence:evidence}]);
  assert.deepEqual(scored,offline([sample]));
  assert.equal(reliability.score,54);
  assert.equal(reliability.visibility,100);
});

test('Azure Speech selects a Ukrainian voice and escapes text in SSML',async t=>{
  const variables={AZURE_SPEECH_KEY:'test-speech-key',AZURE_SPEECH_REGION:'westeurope',AZURE_SPEECH_VOICE:''};
  const previous=Object.fromEntries(Object.keys(variables).map(key=>[key,process.env[key]]));
  Object.assign(process.env,variables);
  t.after(()=>{
    for (const [key,value] of Object.entries(previous)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  });
  const wave=Buffer.alloc(46);
  wave.write('RIFF');wave.write('WAVE',8);
  const azure=t.mock.method(globalThis,'fetch',async()=>new Response(wave));
  assert.deepEqual(await ukrainianSpeech('Тримайте <кут> & «позу».'),wave);
  const [url,request]=azure.mock.calls[0].arguments;
  assert.equal(url,'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(request.headers['Ocp-Apim-Subscription-Key'],'test-speech-key');
  assert.equal(request.headers['X-Microsoft-OutputFormat'],'riff-24khz-16bit-mono-pcm');
  assert.match(request.body,/name="uk-UA-PolinaNeural">Тримайте &lt;кут&gt; &amp; «позу»\./);
  process.env.AZURE_SPEECH_VOICE='uk-UA-OstapNeural';
  await ukrainianSpeech('Тримайте позу.');
  assert.match(azure.mock.calls[1].arguments[1].body,/name="uk-UA-OstapNeural"/);
  azure.mock.mockImplementation(async()=>new Response(null,{status:401}));
  await assert.rejects(ukrainianSpeech('Тримайте позу.'),/Azure Speech returned HTTP 401/);
});

test('the introduction keeps the captured elbow angle and includes unlabeled marked poses',()=>{
  const elbow=['right_shoulder','right_elbow','right_wrist'];
  const pose={right_shoulder:[.2,0],right_elbow:[1,0],right_wrist:[1,-.8]};
  const fronts={frames:[pose,pose],spatialFrames:[{right_wrist:[.7,-.5,.2]},{}],accents:[
    {scope:'pose',frame:0,joints:elbow,checkAngle:true,label:''},
    {scope:'interval',frame:0,endFrame:1,joints:[elbow[2]],label:'Тримайте долоню біля вуха.'},
  ]};
  const demo=referenceIntro({startingPosition:'standing',views:[fronts,{frames:[pose,pose],accents:[]}]});
  assert.deepEqual(demo.tracks.map(track=>track.view),[0]);
  assert.deepEqual(demo.tracks[0].frames[0],pose);
  assert.deepEqual(demo.tracks[0].spatialFrames,fronts.spatialFrames);
  assert.equal(features(demo.tracks[0].frames[0],[{metric:'elbow',joints:elbow}]).elbow,90);
  assert.deepEqual(demo.rules.map(rule=>[rule.scope,rule.label]),[
    ['pose','Зафіксуйте показане положення.'],['interval','Тримайте долоню біля вуха.'],
  ]);
  assert.deepEqual(demo.rules[0].joints,elbow);
  const side={...fronts,accents:[{...fronts.accents[0],label:'Бічна підказка.'}]};
  const paired=referenceIntro({views:[{...fronts,accents:[{...fronts.accents[0],label:'Фронтальна підказка.'},fronts.accents[1]]},side]});
  assert.deepEqual(paired.rules[0].cues.map(cue=>cue.view),[0,1]);
  assert.equal(paired.rules[0].label,'Фронтальна підказка. Бічна підказка.');
  assert.deepEqual(paired.rules[1].visibleViews,[0,1]);
});

test('each demonstration model keeps the edited landmark and angle from its own camera',()=>{
  const joints=['right_shoulder','right_elbow','right_wrist'];
  const pose={hip:[4,6],neck:[4,4],right_shoulder:[5,4],right_elbow:[7,4],right_wrist:[7,3]};
  const corrected={...pose,right_wrist:[7,2]};
  const side={...pose,right_shoulder:[4,4],right_elbow:[5,5],right_wrist:[6,4]};
  const frontModel=demonstrationTrack({view:0,frames:[pose],previewFrames:[corrected],spatialFrames:[{right_wrist:[0,0,1]}]});
  const sideModel=demonstrationTrack({view:1,frames:[side]});
  assert.deepEqual(frontModel.frames[0].right_wrist,[1.5,-2]);
  assert.deepEqual(frontModel.spatialFrames[0].right_wrist,[1.5,-2,.5]);
  assert.deepEqual(sideModel.frames[0].right_wrist,[1,-1]);
  assert.equal(features(frontModel.frames[0],[{metric:'elbow',joints}]).elbow,90);
  assert.equal(features(sideModel.frames[0],[{metric:'elbow',joints}]).elbow,90);
  const saved=demonstrationTrack({frames:[corrected]});
  assert.deepEqual(saved.frames,frontModel.frames);
  assert.equal(Object.hasOwn(frontModel.frames[0],'left_wrist'),false);
  const accents=[{scope:'pose',frame:2,joints:['right_elbow']},{scope:'interval',frame:3,endFrame:5,joints:['right_wrist']}];
  assert.deepEqual([2,4,6].map(frame=>referenceJointsAt(accents,frame)),[['right_elbow'],['right_wrist'],[]]);
});

test('averages three repeats with separate timelines and uses edited points at key stages',()=>{
  const repeatMarks=(offset,duration)=>[0,1,2].map(index=>({start:offset+index*4,end:offset+index*4+duration}));
  const windows=referenceWindows([repeatMarks(0,2),repeatMarks(1,3)]);
  const body={...standing,hip:[0,1],neck:[0,-1],left_shoulder:[-1,0],left_elbow:[-2,0],left_wrist:[-2,1]};
  const tracks=windows.map((marks,index)=>({samples:marks.flatMap(([start,end],trial)=>Array.from({length:8},(_,i)=>({
    time:start+(end-start)*i/8,points:Object.fromEntries(Object.entries(body).map(([joint,[x,y]])=>[joint,
      [x*(trial+1)+(trial+1)*50,y*(trial+1)+index*30]])),
  })))}));
  const averages=averageViews({views:tracks},windows);
  const single=averageViews({views:tracks.slice(0,1)},referenceWindows([repeatMarks(0,2)]));
  assert.equal(reviewedViews(single).length,1);
  assert.deepEqual(averages.map(track=>track.duration),[2,3]);
  assert.deepEqual(averages[0].frames[12],averages[1].frames[12]);
  const edited=reviewedViews(averages,[
    {edits:[{frame:12,joint:'left_wrist',point:[-1.5,-.5]}],accents:[
      {frame:12,joints:['left_shoulder','left_elbow','left_wrist'],label:'Положення ліктя',checkAngle:true,tolerance:12},
    ]}, {},
  ],[{frame:12,name:'Руку піднято'}]);
  assert.deepEqual(edited[0].frames[12].left_wrist,[-1.5,-.5]);
  assert.notDeepEqual(edited[0].frames[12].left_wrist,edited[1].frames[12].left_wrist);
  assert.equal(edited[0].phases[0].criteria[0].target,180);

  const projected=referenceProjection([0,90,0]);
  const pose=projectReferencePoint([0,0,1],[0,0],projected);
  assert.equal(pose[0],1,'camera depth becomes visible when rotating to the side');
  const sideways=referenceDragDelta([1,.5],projected);
  assert.ok(Math.abs(sideways[0])<1e-9&&sideways[1]>.3);
  const editable=referenceProjection([20,35,10]);
  const restored=referenceDragDelta(projectReferencePoint([2,3,0],[0,0],editable),editable);
  assert.ok(Math.hypot(restored[0]-2,restored[1]-3)<1e-9);
  for (const rotation of [[0,84,12],[83,0,12],[66,73,14],[90,90,0]]) {
    const shift=referenceDragDelta([.1,-.1],referenceProjection(rotation));
    assert.ok(shift.every(Number.isFinite)&&Math.hypot(...shift)<=Math.hypot(.1,.1)*2.01);
  }
  const point=[1,2,3];
  for (const [plane,{axes,rotation}] of Object.entries(referencePlanes)) {
    const moved=moveReferencePoint(point,[.25,.5],referenceProjection(rotation),plane);
    assert.equal(moved[[0,1,2].find(axis=>!axes.includes(axis))],point[[0,1,2].find(axis=>!axes.includes(axis))]);
    assert.ok(axes.every(axis=>moved[axis]!==point[axis]));
  }
  assert.equal(moveReferencePoint([1,2],[.2,.3],projected,'ZY'),null);

  const stagedMarks=[repeatMarks(0,2),repeatMarks(1,3)].map((marks,view)=>marks.map(({start,end})=>({
    start,end,cuts:[start+(view?.75:.5)],
  })));
  const staged=averageViews({views:tracks},windows,referenceCuts(stagedMarks,windows));
  assert.deepEqual(staged.map(view=>view.stageFrames),[[12,24],[12,24]]);
  assert.deepEqual(reviewedViews(staged).map(view=>view.phases[0].end),[.5,.75]);
  stagedMarks[0][0].cuts=[.1];
  assert.throws(()=>referenceCuts(stagedMarks,windows),/0,25/);
});

test('key stages keep accepting attempts independently and retain evidence of failure and success',()=>{
  const phase={name:'Руку піднято',start:0,end:1,criteria:[{metric:'leftKnee',target:180,tolerance:12,hint:'Утримуйте положення.'}]};
  const exercise={...settings,id:'staged',views:[{phases:[phase]},{phases:[phase]}]};
  const active=startStages(newLive(),exercise,1000);
  advanceStages(active,exercise,1100,'front',standing);
  advanceStages(active,exercise,1200,'front',standing);
  assert.deepEqual(stageSnapshot(active).attempts.map(item=>item.status),['passed','active']);
  const partial=interruptedStages(active,exercise);
  assert.equal(partial.counted,0);
  assert.equal(partial.stages[0].status,'interrupted');
  assert.equal(partial.stages[0].views[0].distance,0);
  advanceStages(active,exercise,1300,'side',standing);
  advanceStages(active,exercise,1400,'side',standing);
  assert.equal(active.results[0].status,'completed');
  assert.deepEqual(active.results[0].views.map(view=>view.correct),[1,1]);

  const failed=startStages(newLive(),exercise,1000);
  const near={...standing,left_ankle:[.275637,-.961262]};
  advanceStages(failed,exercise,1000,'front',bent);
  advanceStages(failed,exercise,1000,'side',bent);
  advanceStages(failed,exercise,2000,'front',bent);
  assert.equal(failed.keyStages.errors.length,0);
  for (const time of [2200,2900,3700]) advanceStages(failed,exercise,time,'front',near);
  assert.deepEqual(stageSnapshot(failed).attempts.map(item=>item.number),[2,1]);
  assert.equal(failed.results.length,0);
  advanceStages(failed,exercise,3800,'front',standing);
  advanceStages(failed,exercise,3900,'front',standing);
  advanceStages(failed,exercise,4000,'side',standing);
  advanceStages(failed,exercise,4100,'side',standing);
  assert.equal(failed.results[0].status,'completed');
  assert.deepEqual(failed.results[0].stages[0].views.map(view=>view.attempts),[2,1]);
  assert.deepEqual(failed.results[0].stages[0].views[0].evidence.points,standing);
  assert.deepEqual(failed.results[0].errors[0].evidence.points.left_ankle,[.276,-.961]);
  assert.match(failed.results[0].errors[0].hint,/Розігніть праве коліно трохи більше/);
  assert.ok(exerciseQuality(failed.results[0].stages,failed.results[0].errors)<100);

  const plan={exercises:[exercise]};
  const marked=validateViewFragments([[{exercise:0,start:0,end:1}],[{exercise:0,start:8,end:9}]],plan);
  const report=viewReport(plan,marked,{views:[{samples:[{time:.8,points:standing}]},{samples:[{time:8.9,points:bent}]}]})[0];
  assert.deepEqual(report.views.map(view=>view.correct),[1,0]);
  assert.equal(report.correct,0);
});

test('stage help counts separate attempts across views and resumes only after the patient chooses',()=>{
  const phase={name:'Повернення',start:0,end:1,criteria:[{metric:'leftKnee',target:180,tolerance:12}]};
  const exercise={...settings,id:'staged',hintAttemptLimit:2,views:[{phases:[phase]},{phases:[phase]}]};
  const state=startStages(newLive(),exercise,1000);
  const near={...standing,left_ankle:[.275637,-.961262]};
  const frame=(time,points)=>{
    advanceStages(state,exercise,time,'front',points);
    advanceStages(state,exercise,time,'side',points);
  };
  frame(1100,near);
  frame(1800,near);
  frame(2500,near);
  frame(3000,null);
  frame(3700,near);
  frame(4400,near);
  assert.equal(state.keyStages.stageFailures,1);
  assert.equal(stageSnapshot(state).help,null);
  frame(4500,bent);
  frame(4600,near);
  frame(5300,near);
  const help=stageSnapshot(state).help;
  assert.deepEqual([help.stage,help.repeat,help.failures,help.threshold],['Повернення',1,2,2]);
  assert.ok(resolveStageHelp(state,exercise,help.id,'example',5400));
  assert.equal(resolveStageHelp(state,exercise,help.id,'example',5450),false);
  frame(5500,standing);
  frame(5600,standing);
  assert.equal(state.results.length,0);
  assert.ok(resolveStageHelp(state,exercise,help.id,'retry',5700));
  frame(5800,near);
  frame(6500,near);
  assert.equal(state.keyStages.stageFailures,2);
  frame(6600,standing);
  frame(6700,standing);
  assert.equal(state.results[0].counted,1);
  assert.deepEqual(state.results[0].helpHistory,[{...help,choices:['example','retry'],passed:true}]);
});

test('stage help resets between stages and skipping preserves earlier repeats and report context',()=>{
  const phase={name:'Початок',start:0,end:1,criteria:[{metric:'leftKnee',target:180,tolerance:12}]};
  const exercise={...settings,id:'staged',repetitions:2,hintAttemptLimit:1,views:[{phases:[phase,{...phase,name:'Кінець',start:1,end:2}]}]};
  const state=startStages(newLive(),exercise,1000);
  const near={...standing,left_ankle:[.275637,-.961262]};
  const frame=(time,pose)=>advanceStages(state,exercise,time,'front',pose);
  frame(1100,near);
  frame(1800,near);
  assert.ok(resolveStageHelp(state,exercise,1,'retry',1900));
  frame(2000,standing);
  frame(2100,standing);
  assert.equal(state.keyStages.stageFailures,0);
  frame(2200,standing);
  frame(2300,standing);
  frame(2400,near);
  frame(3100,near);
  assert.equal(resolveStageHelp(state,exercise,1,'skip',3200),false);
  assert.ok(resolveStageHelp(state,exercise,2,'skip',3200));
  const [result]=state.results;
  assert.equal(state.index,1);
  assert.deepEqual([result.status,result.counted,result.target],['skipped-by-patient',1,2]);
  assert.deepEqual(result.helpHistory.map(event=>[event.stage,event.repeat,event.choices,event.passed]),
    [['Початок',1,['retry'],true],['Початок',2,['skip'],false]]);
  assert.equal(reportAssessment([{status:'skipped-by-patient',attempted:0,stages:[],errors:[]}]).overall,0);
});

test('selected online view completes without an unavailable second camera',()=>{
  const phase={name:'Початок',start:0,end:1,criteria:[{metric:'leftKnee',target:180,tolerance:12}]};
  const exercise={...settings,id:'one-camera',views:[{phases:[phase]},{phases:[phase]}]};
  const state=startStages({...newLive(),activeViews:['side']},exercise,1000);
  advanceStages(state,exercise,1100,'side',standing);
  advanceStages(state,exercise,1200,'side',standing);
  assert.equal(state.results[0].counted,1);
  assert.deepEqual(state.results[0].unassessedViews,['front']);
  assert.equal(state.results[0].errors.filter(error=>error.type==='stage').length,0);
});

test('calendar uses exact civil dates, including month and leap-year boundaries',()=>{
  assert.deepEqual(dates('2028-02-29','2028-03-02'),['2028-02-29','2028-03-02']);
  assert.throws(()=>dates('2026-02-29'),/дат/);
  assert.throws(()=>dates('2026-11-01','2026-10-31'),/дат/);
});

test('online stage targets use tracked landmark positions at the patient scale',()=>{
  const endpoint={hip:[0,0],neck:[0,-1],right_wrist:[1,-2]};
  const track={frames:[{},endpoint],accents:[{scope:'pose',frame:1,joints:['right_wrist']}],
    phases:[{name:'Руку піднято',frame:1,start:0,end:1,criteria:[]}]};
  const exercise={...settings,id:'pose',views:[track]};
  const state=startStages(newLive(),exercise,1000);
  const pose={hip:[100,300],neck:[100,200],right_wrist:[200,100]};
  const wrong={...pose,right_wrist:[200,200]};
  advanceStages(state,exercise,1100,'front',wrong);
  advanceStages(state,exercise,1200,'front',wrong);
  assert.equal(stageSnapshot(state).correct,0);
  advanceStages(state,exercise,1300,'front',pose);
  advanceStages(state,exercise,1400,'front',pose);
  assert.deepEqual(state.results[0].stages[0].views[0].evidence,
    {points:pose,target:{right_wrist:[200,100]}});
});

test('limb accommodations keep optional targets visible and remove absent limbs from scoring and both report poses',()=>{
  const frame={hip:[0,0],neck:[0,-1],left_shoulder:[-1,-1],left_elbow:[-2,-1],left_wrist:[-3,-1],
    right_wrist:[2,-1],left_knee:[0,1]};
  const phase={name:'Поза',frame:1,start:0,end:1,criteria:[
    {metric:'leftElbow',joints:['left_shoulder','left_elbow','left_wrist'],target:180,tolerance:10},
  ]};
  const exercise={...settings,id:'adapted',accommodations:{left_arm:'absent',right_arm:'optional'},
    views:[{frames:[frame,frame],phases:[phase],duration:1,
      accents:[{scope:'pose',frame:1,joints:['left_wrist','right_wrist','left_knee']}]}]};
  const state=startStages(newLive(),exercise,1000);
  const target=stageSnapshot(state,exercise).targets[0];
  assert.deepEqual(target.optionalJoints,['right_wrist']);
  assert.equal(target.offsets.left_wrist,undefined);
  const points={...frame,right_wrist:[50,50]};
  advanceStages(state,exercise,1100,'front',points);
  const {right_wrist,...withoutOptional}=points;
  advanceStages(state,exercise,2000,'front',withoutOptional);
  const report=state.results[0];
  assert.equal(report.correct,1);
  assert.deepEqual(report.errors,[]);
  const evidence=referenceEvidence(exercise,'Поза','front',report.stages[0].views[0].evidence);
  assert.equal(evidence.points.left_elbow,undefined);
  assert.equal(evidence.reference.left_wrist,undefined);
  assert.equal(evidence.target.right_wrist,undefined);
  const offline=viewReport({exercises:[exercise]},[[{exercise:0,start:0,end:1}]],
    {views:[{samples:[{time:.5,points}]}]})[0];
  assert.equal(offline.correct,1);
  assert.equal(offline.stages[0].evidence.points.left_shoulder,undefined);
  assert.deepEqual(offline.errors,[]);
  const individual={...exercise,accommodations:{left_wrist:'absent',right_wrist:'optional'}};
  const individualSession=startStages(newLive(),individual,1000);
  advanceStages(individualSession,individual,1100,'front',points);
  advanceStages(individualSession,individual,1200,'front',points);
  const individualPose=individualSession.results[0].stages[0].views[0].evidence.points;
  assert.equal(individualPose.left_wrist,undefined);
  assert.deepEqual(individualPose.left_elbow,frame.left_elbow);
  const lostTarget={...individual,views:[{...individual.views[0],
    accents:[{scope:'pose',frame:1,joints:['left_wrist']}]}]};
  const missing=viewReport({exercises:[lostTarget]},[[{exercise:0,start:0,end:1}]],
    {views:[{samples:[{time:.5,points}]}]})[0];
  assert.equal(missing.status,'unscored');
  assert.deepEqual(missing.errors,[]);
  const optionalOnly={...exercise,accommodations:{...exercise.accommodations,left_leg:'optional'}};
  const optionalSession=startStages(newLive(),optionalOnly,1000);
  assert.deepEqual(requiredLiveViews(optionalOnly),[]);
  advanceStages(optionalSession,optionalOnly,2300);
  assert.equal(optionalSession.results[0].status,'unscored');
});

test('brief occlusion is silent, longer loss resets the guide to the start of the marked side stage',()=>{
  const start={hip:[0,0],neck:[0,-1],spine_02:[0,-.2]};
  const end={...start,spine_02:[.5,-.2]};
  const phase={name:'Рух спини',frame:1,start:0,end:1,criteria:[]};
  const front={frames:[start,end],phases:[phase],accents:[]};
  const side={...front,accents:[{scope:'pose',frame:1,joints:['spine_02']}]};
  const exercise={...settings,id:'visibility',views:[front,side]};
  const state=startStages(newLive(),exercise,1000);
  assert.deepEqual(state.keyStages.views,['side']);
  advanceStages(state,exercise,1100,'side',{});
  advanceStages(state,exercise,4900,'side',start);
  assert.equal(stageSnapshot(state).pause,null);
  assert.equal(state.stageNotices,undefined);
  advanceStages(state,exercise,5000,'side',{});
  advanceStages(state,exercise,8000,'side',{});
  advanceStages(state,exercise,10000,'side',{});
  assert.deepEqual(stageSnapshot(state).pause.unavailable,[{view:'side',missing:['spine_02']}]);
  assert.deepEqual(stageSnapshot(state,exercise).targets[1].offsets,{spine_02:[0,-.2]});
  for (const time of [10100,13100,15100]) advanceStages(state,exercise,time,'side',end);
  assert.equal(stageSnapshot(state).restartAtStart,true);
  advanceStages(state,exercise,15200,'side',end);
  advanceStages(state,exercise,15300,'side',end);
  assert.equal(stageSnapshot(state).restartAtStart,true);
  advanceStages(state,exercise,15400,'side',start);
  advanceStages(state,exercise,15500,'side',start);
  assert.equal(stageSnapshot(state).restartAtStart,false);
  advanceStages(state,exercise,15600,'side',end);
  advanceStages(state,exercise,15700,'side',end);
  assert.equal(state.results[0].status,'completed');
});

test('tolerance rays are symmetric around the configured joint angle',()=>{
  const joints=['left_hip','left_knee','left_ankle'];
  const rule={joints,offsets:{left_hip:[0,-1],left_knee:[0,0],left_ankle:[1,0]},target:90,tolerance:12};
  const bounds=stageAngleBounds(rule,{hip:[100,300],neck:[100,200]});
  assert.deepEqual(bounds.origin,[100,300]);
  assert.deepEqual(bounds.center,[200,300]);
  const degrees=point=>Math.atan2(point[1]-300,point[0]-100)*180/Math.PI;
  assert.deepEqual(bounds.limits.map(point=>Math.round(degrees(point))),[-12,12]);
});
test('offline scoring respects corrected cuts and rejects cuts outside their repeat',()=>{
  const exercise={id:'cut',...makeReference(settings,pointTrack.map(x=>({...x,features:features(x.points)})),2)};
  const plan={exercises:[exercise]};
  const marks=cut=>validateViewFragments([[{exercise:0,start:0,end:2,cuts:[cut]}]],plan);
  const samples=[{time:.3,points:standing},{time:.8,points:bent}];
  assert.equal(viewReport(plan,marks(.5),{views:[{samples}]})[0].correct,1);
  assert.equal(viewReport(plan,marks(1),{views:[{samples}]})[0].correct,0);
  assert.throws(()=>marks(2),/Межі/);
});
test('guided online and offline stage scores apply the assigned tempo tolerance',()=>{
  const phase={name:'Згинання',start:0,end:2,criteria:[{metric:'leftKnee',target:180,tolerance:12}]};
  const exercise={...settings,id:'tempo',tempo:'slow',tempoTolerance:20,views:[{phases:[phase]}]};
  const plan={exercises:[exercise]};
  const offline=end=>viewReport(plan,[[{exercise:0,start:0,end}]],{views:[{samples:[{time:1,points:standing}]}]})[0];
  assert.equal(stageTempoDuration(phase,exercise.tempo),2.5);
  assert.match(tempoAnnouncement(exercise.tempo),/повільний/);
  assert.match(stageCountAnnouncement(2.5),/3 секунди/);
  assert.match(stageCountAnnouncement(.4),/менше секунди/);
  assert.equal(offline(3).stages[0].tempoScore,100);
  assert.deepEqual(offline(3).errors,[]);
  const slow=offline(3.5);
  assert.equal(slow.stages[0].tempoScore,71);
  assert.equal(slow.errors[0].type,'tempo');
  assert.equal(slow.errors[0].expectedDuration,2.5);
  const active=startStages(newLive(),exercise,1000);
  advanceStages(active,exercise,4800,'front',standing,4400);
  advanceStages(active,exercise,4900,'front',standing,4500);
  assert.equal(active.results[0].correct,1);
  assert.equal(active.results[0].stages[0].views[0].tempoScore,71);
  assert.equal(active.results[0].errors[0].actualDuration,3.5);
});
test('online and offline reports exclude key poses from tempo scoring',()=>{
  const points={...standing,hip:[0,1],neck:[0,2]};
  const rule={metric:'leftKnee',target:180,tolerance:12};
  const pose={name:'Ключова поза',frame:1,start:0,end:1,criteria:[rule]};
  const movement={name:'Рух',frame:2,start:1,end:3,criteria:[rule]};
  const poseNote={scope:'pose',frame:1,joints:['left_knee']};
  const movementNote={scope:'interval',frame:1,endFrame:2,joints:['left_knee']};
  const track={duration:3,frames:[points,points,points],phases:[pose,movement],accents:[poseNote,movementNote]};
  const exercise={...settings,id:'pose-and-movement',tempoTolerance:20,views:[track]};
  const samples=[{time:1,points},{time:4,points}];
  const offline=viewReport({exercises:[exercise]},[[{exercise:0,start:0,end:7,cuts:[3.5]}]],{views:[{samples}]})[0];
  assert.deepEqual(offline.stages.map(stage=>stage.tempoScore),[null,57]);
  assert.deepEqual(offline.errors.map(error=>[error.type,error.phase]),[['tempo',movement.name]]);

  const active=startStages(newLive(),exercise,1000);
  for (const time of [4400,4500,7900,8000]) advanceStages(active,exercise,time,'front',points);
  const [online]=active.results;
  assert.deepEqual(online.stages.map(stage=>stage.views[0].tempoScore),[undefined,57]);
  assert.deepEqual(online.errors.map(error=>[error.type,error.phase]),[['tempo',movement.name]]);

  const onlyPose={...exercise,views:[{...track,duration:1,phases:[pose],accents:[poseNote]}]};
  const [staticResult]=viewReport({exercises:[onlyPose]},[[{exercise:0,start:0,end:3.5}]],{views:[{samples}]});
  assert.deepEqual(reportAssessment([staticResult]),{execution:100,quality:100,tempo:null,overall:100});
  const [legacyResult]=offlineReport({exercises:[{...onlyPose,dimension:2,phases:[pose]}]},
    [{exercise:0,phases:[{start:0,end:3.5}]}],{dimension:2,samples:[samples[0],{...samples[0],time:2}]});
  assert.equal(legacyResult.stages[0].tempoScore,null);
  assert.equal(legacyResult.tempoApplicable,false);
  assert.deepEqual(legacyResult.errors,[]);
});
test('complex angle tolerance applies to marked joints and reports only measured deviations outside the allowance',()=>{
  const rule={metric:'accent-1',joints:['left_hip','left_knee','left_ankle'],target:90,tolerance:15,hint:'Зігніть коліно.'};
  const phase={name:'Згинання',start:0,end:1,criteria:[rule]};
  const item={...settings,id:'marked',views:[{duration:1,phases:[phase]}],phases:[phase]};
  const plan=configurePlan({exercises:[item]},{marked:{angleTolerance:12}});
  assert.equal(plan.exercises[0].views[0].phases[0].criteria[0].tolerance,12);
  assert.equal(rule.tolerance,15);
  const marks=[[{exercise:0,start:0,end:1}]];
  const report=points=>viewReport(plan,marks,{views:[{samples:[{time:.5,points}]}]})[0];
  assert.deepEqual(report(standing).errors[0].angles,[{joint:'left_knee',target:90,measured:180,tolerance:12}]);
  assert.deepEqual(report(standing).stages[0].limbs,[{joint:'left_knee',bend:0,referenceBend:90}]);
  assert.deepEqual(report(bent).stages[0].limbs,[{joint:'left_knee',bend:90,referenceBend:90}]);
  assert.deepEqual(report(bent).errors,[]);
  assert.equal(report({}).errors[0].angles,undefined);
  assert.equal(report({}).stages[0].limbs,undefined);
  const active=startStages(newLive(),plan.exercises[0],1000);
  advanceStages(active,plan.exercises[0],1000,'front',standing);
  advanceStages(active,plan.exercises[0],4000,'front',standing);
  assert.deepEqual(active.keyStages.errors,[]);
  advanceStages(active,plan.exercises[0],4100,'front',bent);
  advanceStages(active,plan.exercises[0],4200,'front',bent);
  assert.deepEqual(active.results[0].stages[0].views[0].limbs,report(bent).stages[0].limbs);
});
test('reference, marking and scoring exclude unreliable data and retain errors',()=>{
  const exercise={id:'exercise',...makeReference(settings,pointTrack.map(x=>({...x,features:features(x.points)})),2)};
  const plan={exercises:[exercise]};
  assert.deepEqual(exercise.phases.map(x=>x.criteria[0].target),[180,90]);
  const labels=validateFragments(fragments,plan);
  assert.throws(()=>validateFragments([...fragments,...fragments],plan),/перекриватися/);
  const good=offlineReport(plan,labels,{dimension:2,samples:pointTrack})[0];
  assert.equal(good.correct,1);
  const bad=offlineReport(plan,labels,{dimension:2,samples:pointTrack.map(x=>({...x,points:standing}))})[0];
  assert.equal(bad.errors[0].phase,'Згинання');
  assert.equal(bad.errors[0].delta,90);
  const invisible=offlineReport(plan,labels,{dimension:2,samples:[{time:0,points:{}}]})[0];
  assert.equal(invisible.unreliable,1);
  assert.equal(invisible.correct,0);
});
test('online trial leads to practice and a valid repetition completes the exercise',()=>{
  const exercise={...makeReference(settings,pointTrack.map(x=>({...x,features:features(x.points)})),3),id:'exercise'};
  const withDepth=pose=>Object.fromEntries(Object.entries(pose).map(([k,p])=>[k,[...p,0]]));
  const state=beginLive(newLive(),exercise,1000);
  const send=(time,pose)=>advanceLive(state,exercise,withDepth(pose),time);
  for (const start of [1000,3000]) {
    send(start+200,standing);send(start+400,standing);
    send(start+1000,bent);send(start+1200,bent);send(start+1500,bent);
    send(start+2000,standing);
  }
  assert.equal(state.index,1);
  assert.equal(state.results[0].correct,1);
});

test('planar online scoring does not count an unavailable side view as a mistake',()=>{
  const exercise={...makeReference(settings,pointTrack.map(x=>({...x,features:features(x.points)})),2),id:'exercise'};
  exercise.sidePlanarPhases=[null,exercise.phases[1]];
  const run=side=>{
    const state=beginLive(newLive(),exercise,1000);
    for (const start of [1000,3000]) {
      for (const [offset,pose] of [[200,standing],[400,standing],[1000,bent],[1200,bent],[1500,bent],[2000,standing]]) {
        advanceLive(state,exercise,pose,start+offset,side);
      }
    }
    return state;
  };
  const missing=run(null).results[0];
  assert.equal(missing.correct,1);
  assert.equal(missing.errors[0].type,'view-unavailable');
  const wrong=run(standing).repeats[0];
  assert.equal(wrong.correct,false);
  assert.equal(wrong.errors[0].view,'side');
  assert.equal(wrong.errors[0].delta,90);
});

async function server(handler) {
  const instance=createServer(handler);
  await new Promise(resolve=>instance.listen(0,'127.0.0.1',resolve));
  return instance;
}
async function address() {
  const inst=await server((_req,res)=>res.end());
  const port=inst.address().port;
  await new Promise(resolve=>inst.close(resolve));
  return {port,url:`http://127.0.0.1:${port}`};
}
function answer(res,body,status=200) {
  res.writeHead(status,{'Content-Type':'application/json'});
  res.end(JSON.stringify(body));
}
const fakeMp4=Buffer.from('000000186674797069736f6d00000000','hex');
const standingFrame='data:image/jpeg;base64,AA==';
const nearFrame='data:image/jpeg;base64,Aw==';
const bentFrame='data:image/jpeg;base64,BA==';
const near={...standing,left_ankle:[.275637,-.961262]};

test('service integration: account, versioned plans, offline report, online camera scoring and revocation', {timeout:60000}, async()=>{
  const data=await mkdtemp(join(tmpdir(),'motionguard-it-'));
  const internal=randomUUID();
  const jobs=new Map();
  const analysis=await server(async(req,res)=>{
    if (req.url==='/health') return answer(res,{status:'ok'});
    assert.equal(req.headers['x-mg-internal'],internal);
    if (req.url==='/process' && req.method==='POST') {
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks));
      assert.equal(body.operation,'pose');
      assert.equal(body.frames.length,1);
      const preview=body.frames[0]==='data:image/jpeg;base64,Ag==';
      assert.equal(body.calibration,preview?undefined:null);
      assert.equal(body.profile,preview||body.frames[0]==='data:image/jpeg;base64,AQ=='?'live-side':undefined);
      const pose=body.frames[0]===nearFrame?near:body.frames[0]===bentFrame?bent:standing;
      return answer(res,{poses:[pose],points3d:{}});
    }
    if (req.url==='/jobs' && req.method==='POST') {
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks));
      const recording=await fetch(body.urls[0],{headers:{'X-MG-Internal':internal}});
      assert.equal(recording.status,200);
      assert.deepEqual(Buffer.from(await recording.arrayBuffer()),fakeMp4);
      const result=body.viewWindows?{dimension:2,views:body.viewWindows.map((windows,view)=>({
        samples:windows.flatMap(([start,end])=>Array.from({length:Math.ceil((end-start)*8)},(_,index)=>({
          time:start+index/8,
          points:{hip:[50,90],neck:[50,50],left_hip:[45,90],left_knee:[45,115],left_ankle:[45,140],
            right_hip:[55,90],right_knee:[55,115],right_ankle:[65,140]},
          ...(body.referenceDepth?{approx3d:{hip:[3,4,8],neck:[3,3,8],left_hip:[2.9,4,8],left_knee:[2.9,4.5,8.4+view],left_ankle:[2.9,5,8.5]}}:{}),
        }))),
      }))}:{dimension:2,sizes:[[960,720]],samples:pointTrack};
      jobs.set(body.id,{status:'done',progress:1,result});
      return answer(res,{id:body.id},202);
    }
    return answer(res,jobs.get(req.url.split('/').at(-1))||{message:'Missing job'},jobs.has(req.url.split('/').at(-1))?200:404);
  });
  const [accounts,exercises,sessions,cameras] = await Promise.all([address(),address(),address(),address()]);
  const env={...process.env,MG_INTERNAL_TOKEN:internal,MG_DATA_DIR:data,DATABASE_PATH:join(data,'accounts.sqlite'),
    ACCOUNTS_URL:accounts.url,EXERCISES_URL:exercises.url,SESSIONS_URL:sessions.url,CAMERAS_URL:cameras.url,
    ANALYSIS_URL:`http://127.0.0.1:${analysis.address().port}`,LOCAL_MAILBOX:'true',COOKIE_SECURE:'false',
    MG_PHONE_SERVER:'false',OCI_BUCKET:'',MG_REQUIRE_CLOUD:'false',HOST:'127.0.0.1',AZURE_SPEECH_KEY:'',AZURE_SPEECH_REGION:''};
  const output=[];
  const processes=[[accounts,'index'],[exercises,'exercise-service'],[sessions,'session-service'],[cameras,'camera-service']].map(([service,file])=>{
    const child=spawn(process.execPath,[`server/${file}.js`],{env:{...env,PORT:String(service.port)},stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',chunk=>output.push(chunk.toString()));
    child.stderr.on('data',chunk=>output.push(chunk.toString()));
    return child;
  });
  async function request(path,{cookie,method='GET',body,status=200,range}={}) {
    const binary=Buffer.isBuffer(body);
    const response=await fetch(accounts.url+'/api'+path,{method,headers:{
      'X-MotionGuard-Client':'web','Content-Type':binary?'video/mp4':'application/json',
      ...(cookie?{Cookie:cookie}:{}),...(range?{Range:range}:{}),
    },body:body===undefined?undefined:binary?body:JSON.stringify(body)});
    const result=response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status,status,`${method} ${path}: ${JSON.stringify(result)}`);
    return {result,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function signup(role,email,{checkUnverifiedLogin=true}={}) {
    const password='Register-12345';
    await request('/auth/register',{method:'POST',status:201,body:{...settings,role,email,password,passwordConfirm:password,
      fullName:`Тест ${role}`,specialty:'Фізична терапія',acceptedTerms:true}});
    const code=await readCode(email,'verify');
    if (checkUnverifiedLogin) await request('/auth/login',{method:'POST',body:{email,password},status:403});
    const body={email,code};
    const verified=await request('/auth/verify-email',{method:'POST',body});
    assert.equal(verified.result.doctor.role,role);
    assert.ok(verified.cookie);
    await request('/auth/me',{cookie:verified.cookie});
    await request('/auth/verify-email',{method:'POST',body,status:400});
    return {email,password,cookie:verified.cookie,id:verified.result.doctor.id};
  }
  async function readCode(email,purpose) {
    const mailbox=(await request('/dev/mailbox')).result.messages;
    const code=mailbox.find(item=>item.recipient===email && item.purpose===purpose)?.code;
    assert.match(code,/^[0-9]{6}$/);
    return code;
  }
  try {
    let ready=false;
    for (let i=0;i<80&&!ready;i++) {
      ready=await fetch(accounts.url+'/api/ready').then(x=>x.ok).catch(()=>false);
      if (!ready) await new Promise(resolve=>setTimeout(resolve,150));
    }
    assert.ok(ready,output.join(''));
    const clinician=await signup('doctor','doctor@motionguard.test');
    const patient=await signup('patient','patient@motionguard.test');
    const stranger=await signup('doctor','stranger@motionguard.test');
    await request('/speech/uk',{method:'POST',body:{text:'Перевірка'},status:401});
    await request('/speech/uk',{cookie:patient.cookie,method:'POST',body:{text:' '},status:400});
    await request('/speech/uk',{cookie:patient.cookie,method:'POST',body:{text:'Тримайте позу.',hasLocalVoice:true},status:204});
    const profile=(await request('/profile',{cookie:patient.cookie,method:'PATCH',body:{fullName:'Тест Пацієнт',description:'Мій опис'}})).result.doctor;
    assert.equal(profile.description,'Мій опис');
    await request('/profile',{cookie:patient.cookie,method:'PATCH',body:{fullName:profile.fullName,description:'а'.repeat(1501)},status:400});
    const camera=(await request('/cameras/session',{cookie:patient.cookie,method:'POST',body:{}})).result;
    const frontCamera=(await request('/cameras/session',{cookie:patient.cookie,method:'POST',body:{view:'front'}})).result;
    const connect = (entry,role) => new WebSocket(accounts.url.replace('http:','ws:')+'/camera-socket?'+new URLSearchParams({
      id:entry.id,role,token:entry[`${role}Token`],
    }));
    const hosts=[camera,frontCamera].map(entry=>connect(entry,'host'));
    await Promise.all(hosts.map(socket=>once(socket,'open')));
    const devices=[camera,frontCamera].map(entry=>connect(entry,'phone'));
    try {
      await Promise.all(devices.map(socket=>once(socket,'open')));
      const delivered = hosts.map(host=>new Promise(resolve=>host.on('message',raw=>{
        const event=JSON.parse(raw);
        if (event.type==='frame') resolve(event);
      })));
      const image='data:image/jpeg;base64,AA==';
      const labels=['Side laptop camera','Front laptop camera'];
      const ack=once(devices[0],'message');
      devices.forEach((socket,index)=>socket.send(JSON.stringify({type:'frame',image,time:Date.now(),source:{label:labels[index]},sequence:index+1})));
      const received=await Promise.all(delivered);
      assert.deepEqual(JSON.parse((await ack)[0]),{type:'ack',sequence:1});
      assert.deepEqual(received.map(frame=>frame.source.label),labels);
      assert.ok(received.every(frame=>frame.image===image));
    } finally {
      [...hosts,...devices].forEach(socket=>socket.terminate());
    }
    await request('/library',{cookie:patient.cookie,status:403});
    await request('/cooperation/request',{cookie:patient.cookie,method:'POST',body:{email:clinician.email},status:201});
    await request('/cooperation/decision',{cookie:stranger.cookie,method:'POST',body:{patient:patient.id,action:'accepted'},status:404});
    await request('/cooperation/decision',{cookie:clinician.cookie,method:'POST',body:{patient:patient.id,action:'accepted'}});
    await request(`/cooperation/patients/${patient.id}`,{cookie:clinician.cookie,method:'PATCH',body:{notes:'Особливі потреби'}});

    const catalog=(await request('/library',{cookie:clinician.cookie})).result;
    assert.equal(catalog.exercises.length,12);
    assert.equal(catalog.complexes.length,3);
    assert.ok(catalog.complexes.every(x=>x.exercises.length===4&&!x.ready&&x.readyCount===0));
    const again=(await request('/library',{cookie:clinician.cookie})).result;
    assert.deepEqual(again.exercises.map(x=>x.id),catalog.exercises.map(x=>x.id));
    await request('/training/assignments',{cookie:clinician.cookie,method:'POST',body:{patient:patient.id,complex:catalog.complexes[0].id,from:'2026-11-21',to:'2026-11-21'},status:409});
    const template=catalog.exercises.find(x=>x.englishName==='Leg Extensions');
    const strangerCatalog=(await request('/library',{cookie:stranger.cookie})).result;
    assert.ok(!strangerCatalog.exercises.some(x=>x.id===template.id));

    const reference=(await request('/library/media',{cookie:clinician.cookie,method:'POST',body:fakeMp4,status:201})).result.id;
    const draft=(await request('/library/references',{cookie:clinician.cookie,method:'POST',body:{...settings,timeLimit:undefined,exercise:template.id,videoIds:[reference]},status:202})).result.id;
    const exercise=(await request(`/library/references/${draft}/publish`,{cookie:clinician.cookie,method:'POST',body:{},status:201})).result.exercise;
    assert.equal(exercise.timeLimit,undefined);
    assert.equal(exercise.id,template.id);
    assert.equal(exercise.version,2);
    assert.equal(exercise.source.url,template.source.url);
    assert.equal(exercise.dosageText,template.dosageText);
    assert.equal(exercise.status,'ready');
    assert.equal(exercise.tempo,'normal');
    const afterPublish=(await request('/library',{cookie:clinician.cookie})).result;
    assert.equal(afterPublish.exercises.length,12);
    const knee=afterPublish.complexes.find(x=>x.catalog?.slug==='knee');
    assert.equal(knee.ready,false);
    assert.equal(knee.readyCount,1);
    const refreshed=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',body:{id:knee.id,name:knee.name,exercises:knee.exercises.map(x=>x.id)},status:201})).result.complex;
    assert.equal(refreshed.version,2);
    const updatedKnee=(await request('/library',{cookie:clinician.cookie})).result.complexes.find(x=>x.id===knee.id);
    assert.equal(updatedKnee.readyCount,1);
    assert.equal(updatedKnee.source.url,knee.source.url);
    const sideReference=(await request('/library/media',{cookie:clinician.cookie,method:'POST',body:fakeMp4,status:201})).result.id;
    const stagedRepeats=[0,.25].map(offset=>[0,4,8].map(start=>({
      start:start+offset,end:start+offset+3,cuts:[.4,.8,1.2,1.6,2,2.4].map(time=>start+offset+time),
    })));
    const stagedDraft=(await request('/library/references',{cookie:clinician.cookie,method:'POST',status:202,body:{
      name:'Нова вправа з монтажної шкали',videoIds:[reference,sideReference],
      repeats:stagedRepeats,viewOffsets:[.25,0],stageZero:true,
    }})).result.id;
    const stagedPreview=(await request(`/library/references/${stagedDraft}`,{cookie:clinician.cookie})).result;
    assert.equal(stagedPreview.tracks.length,2);
    assert.equal(stagedPreview.canReanalyze,false);
    assert.deepEqual(stagedPreview.tracks.map(track=>track.spatialFrames[4].left_knee[2]),[.4,1.4]);
    assert.ok(stagedPreview.tracks.every(track=>track.frames[4].left_knee.length===2));
    assert.equal(stagedPreview.instruction,'');
    assert.equal(stagedPreview.review.stages.length,7);
    assert.equal(stagedPreview.review.stages[0].name,'Етап 0 · Вихідне положення');
    assert.equal(stagedPreview.review.stages[1].name,'Етап 1');
    const publishStaged={cookie:clinician.cookie,method:'POST'};
    const sideOnlyDraft=(await request('/library/references',{cookie:clinician.cookie,method:'POST',status:202,body:{
      name:'Лише бічний еталон',videoIds:[sideReference],viewIndices:[1],repeats:[stagedRepeats[1]],viewOffsets:[0],stageZero:true,
    }})).result.id;
    const sideOnlyPreview=(await request(`/library/references/${sideOnlyDraft}`,{cookie:clinician.cookie})).result;
    assert.deepEqual(sideOnlyPreview.tracks.map(track=>track.viewIndex),[1]);
    const sideOnlyExercise=(await request(`/library/references/${sideOnlyDraft}/publish`,{...publishStaged,status:201,
      body:{...sideOnlyPreview.review,views:[{edits:[],accents:[{scope:'pose',frame:4,joints:['left_knee'],label:'Бічна підказка'}]}]}})).result.exercise;
    assert.deepEqual(sideOnlyExercise.viewIndices,[1]);
    assert.equal(sideOnlyExercise.views[0].accents.length,0);
    assert.equal(sideOnlyExercise.views[1].accents[0].label,'Бічна підказка');
    assert.deepEqual(requiredLiveViews(sideOnlyExercise),['side']);
    const sideLibrary=(await request('/library',{cookie:clinician.cookie})).result;
    assert.equal(sideLibrary.exercises.find(item=>item.id===sideOnlyExercise.id).referenceReady,true);
    const sideComplex=(await request('/library/complexes',{...publishStaged,status:201,
      body:{name:'Комплекс із бічним еталоном',exercises:[sideOnlyExercise.id]}})).result.complex;
    assert.equal((await request('/library',{cookie:clinician.cookie})).result.complexes.find(item=>item.id===sideComplex.id).ready,true);
    await request(`/library/references/${stagedDraft}/publish`,{...publishStaged,status:400,
      body:{...stagedPreview.review,stages:stagedPreview.review.stages.slice(1)}});
    const scopedNotes=[{scope:'pose',frame:4,joints:['left_knee'],label:'Перевірте коліно'},
      {scope:'interval',frame:4,endFrame:7,joints:['left_hip','left_knee','left_ankle'],checkAngle:true,tolerance:15},
      {scope:'interval',frame:4,endFrame:7,joints:[],label:'Рухайтеся плавно'}];
    const draftPath='/library/references/'+stagedDraft;
    const incomplete={...stagedPreview.review,instruction:'Опис у чернетці',startingPosition:'seated',mirror:false,keyFrames:[4],
      views:[{edits:[{frame:4,joint:'left_knee',point:[0,.625]}],accents:[{scope:'pose',frame:4,joints:[],label:'Точка ще не вибрана'}],
        mirrorIntervals:[{frame:4,endFrame:7}]},{accents:[],edits:[]}]};
    await request(draftPath,{cookie:stranger.cookie,method:'PATCH',body:incomplete,status:404});
    await request(draftPath,{cookie:clinician.cookie,method:'PATCH',body:incomplete});
    const resumed=(await request(draftPath,{cookie:clinician.cookie})).result;
    assert.equal(resumed.savedDraft,true);
    assert.equal(resumed.instruction,incomplete.instruction);
    assert.deepEqual(resumed.review.views,incomplete.views);
    assert.deepEqual(resumed.review.keyFrames,[4]);
    await request(`/library/references/${stagedDraft}/publish`,{...publishStaged,status:400,
      body:{...stagedPreview.review,views:[{accents:[{...scopedNotes[1],endFrame:4}]},{}]}});
    const stagedExercise=(await request(`/library/references/${stagedDraft}/publish`,{...publishStaged,status:201,
      body:{...stagedPreview.review,instruction:'Виконайте рух',keyFrames:[4],views:[{accents:scopedNotes,
        edits:[{frame:4,joint:'left_knee',point:[0,.625]}]},{}]}})).result.exercise;
    assert.equal(stagedExercise.phases[0].end,.4);
    assert.equal(stagedExercise.phases.length,7);
    assert.equal(stagedExercise.instruction,'Виконайте рух');
    assert.deepEqual(stagedExercise.review.keyFrames,[4]);
    assert.deepEqual(stagedExercise.views[0].spatialFrames[4].left_knee,[.025,.5,.4]);
    assert.equal(stagedExercise.views[0].accents[0].scope,'pose');
    assert.equal(stagedExercise.views[0].accents[1].endFrame,7);
    assert.equal(stagedExercise.views[0].accents[2].label,'Рухайтеся плавно');
    assert.deepEqual(stagedExercise.views[0].phases[1].criteria[0].joints,['left_hip','left_knee','left_ankle']);
    assert.deepEqual(stagedExercise.viewOffsets,[.25,0]);
    const referencePath=`/library/exercises/${stagedExercise.id}/reference`;
    await request(referencePath,{cookie:stranger.cookie,status:404});
    const existingReference=(await request(referencePath,{cookie:clinician.cookie})).result;
    assert.equal(existingReference.version,1);
    assert.deepEqual(existingReference.review,stagedExercise.review);
    const jobCount=jobs.size;
    const updatedReference=(await request(referencePath,{...publishStaged,status:201,body:{...existingReference.review,
      version:1,name:'Оновлена вправа',instruction:'Оновлений опис українською',startingPosition:'seated',mirror:true,
      views:[{...existingReference.review.views[0],accents:[{...scopedNotes[0],label:'Перевірте ліве коліно'},...scopedNotes.slice(1)]},{}]}})).result.exercise;
    assert.equal(updatedReference.version,2);
    assert.equal(updatedReference.name,'Оновлена вправа');
    assert.equal(updatedReference.instruction,'Оновлений опис українською');
    assert.equal(updatedReference.startingPosition,'seated');
    assert.equal(updatedReference.mirror,true);
    assert.deepEqual(updatedReference.views[0].frames,stagedExercise.views[0].frames);
    const [leftRule,rightRule]=updatedReference.views[0].phases[1].criteria;
    assert.deepEqual(rightRule.joints,['right_hip','right_knee','right_ankle']);
    assert.equal(rightRule.target,leftRule.target);
    const preview=referenceIntro(updatedReference);
    assert.deepEqual(preview.tracks.map(track=>track.view),[0]);
    assert.equal(preview.initial,3);
    assert.ok(preview.rules.some(rule=>rule.label.includes('Перевірте праве коліно')&&rule.joints.includes('right_knee')));
    assert.deepEqual(preview.tracks[0].frames,updatedReference.views[0].frames);
    assert.deepEqual(startingPoseTrack(0,'seated').spatialFrames[0].left_knee,[-.21,.06,.92]);
    await request(referencePath,{...publishStaged,status:400,body:{version:2,views:[{accents:[{scope:'pose',frame:4,joints:[],label:'Без точки'}]},{}]}});
    assert.equal(jobs.size,jobCount);
    await request(referencePath,{...publishStaged,status:409,body:{version:1}});
    const reopened=(await request(referencePath,{cookie:clinician.cookie})).result;
    assert.equal(reopened.version,2);
    assert.deepEqual(reopened.tracks,existingReference.tracks);
    const scopedReview={...reopened.review,version:2,mirror:false,
      stages:reopened.review.stages.map((stage,index)=>index===1?{...stage,description:'Почніть із легко зігнутої ноги.'}:stage),
      views:[{...reopened.review.views[0],edits:[{frame:4,joint:'left_knee',point:[0,.625,1.25]}],mirrorIntervals:[{frame:4,endFrame:7}]},{}]};
    const scopedReference=(await request(referencePath,{...publishStaged,status:201,body:scopedReview})).result.exercise;
    const grouped=referenceIntro(scopedReference);
    assert.deepEqual(grouped.rules.map(rule=>rule.scope),[undefined,'stage','pose','interval']);
    assert.equal(grouped.stages[0].intro.label,'Почніть із легко зігнутої ноги.');
    assert.deepEqual(grouped.rules[2].joints,['left_knee']);
    assert.equal(grouped.rules[3].label,'Рухайтеся плавно');
    assert.ok(grouped.rules[3].joints.includes('right_knee'));
    assert.equal(scopedReference.views[0].phases[1].criteria.length,2);
    assert.deepEqual(scopedReference.views[0].frames[4].left_knee,[0,.625]);
    assert.equal(scopedReference.views[0].spatialFrames[4].left_knee[2],1.25);
    const scopedReopened=(await request(referencePath,{cookie:clinician.cookie})).result;
    assert.deepEqual(scopedReopened.review.views[0].mirrorIntervals,[{frame:4,endFrame:7}]);
    await request(referencePath,{cookie:clinician.cookie,method:'PATCH',body:{...incomplete,version:scopedReopened.version,name:'Незавершена версія'}});
    const savedRevision=(await request(referencePath,{cookie:clinician.cookie})).result;
    assert.equal(savedRevision.savedDraft,true);
    assert.equal(savedRevision.name,'Незавершена версія');
    assert.equal(savedRevision.version,scopedReference.version);
    const listed=(await request('/library',{cookie:clinician.cookie})).result;
    assert.equal(listed.exercises.find(item=>item.id===scopedReference.id).name,scopedReference.name);
    const complex=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',body:{name:'Перший комплекс',category:' Плечовий пояс ',categoryColor:'sage',exercises:[exercise.id],restSeconds:25,
      configurations:{[exercise.id]:{repetitions:4,errorLimit:3,tempoTolerance:65}}},status:201})).result.complex;
    assert.equal(complex.category,'Плечовий пояс');
    const categories=(await request('/library',{cookie:clinician.cookie})).result.complexes;
    assert.equal(categories.find(item=>item.id===complex.id).categoryColor,'sage');
    assert.equal(categories.find(item=>item.catalog?.slug==='shoulder').categoryColor,'sage');
    const otherCategories=(await request('/library',{cookie:stranger.cookie})).result.complexes;
    assert.equal(otherCategories.find(item=>item.catalog?.slug==='shoulder').categoryColor,null);
    const multiId=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',status:201,body:{name:'Комплекс із кількома категоріями',
      exercises:[exercise.id],categories:['Функціональний рух','Плечовий пояс'],categoryColors:{'Функціональний рух':'peach'}}})).result.complex.id;
    const multi=(await request('/library',{cookie:clinician.cookie})).result.complexes.find(item=>item.id===multiId);
    assert.deepEqual(multi.categories,['Функціональний рух','Плечовий пояс']);
    assert.deepEqual(multi.categoryColors,{'Функціональний рух':'peach','Плечовий пояс':'sage'});
    assert.equal(multi.categoryColor,'peach');
    await request('/library/complex-categories/color',{cookie:stranger.cookie,method:'PATCH',status:404,body:{category:'Функціональний рух',color:'rose'}});
    await request('/library/complex-categories/color',{cookie:clinician.cookie,method:'PATCH',body:{category:'Функціональний рух',color:'rose'}});
    const recolored=(await request('/library',{cookie:clinician.cookie})).result.complexes.find(item=>item.id===multiId);
    assert.equal(recolored.categoryColor,'rose');
    assert.equal(recolored.version,multi.version);
    const assignmentBody={patient:patient.id,complex:complex.id,from:'2026-11-21',to:'2026-11-22',configurations:{
      [exercise.id]:{tempo:'slow',repetitions:1},
    }};
    const plan=(await request('/training/assignments',{cookie:clinician.cookie,method:'POST',body:assignmentBody,status:201})).result.items;
    const rest={patient:patient.id,day:'2026-11-21',rest:true};
    await request('/training/rest-days',{cookie:patient.cookie,method:'PUT',body:rest,status:403});
    await request('/training/rest-days',{cookie:clinician.cookie,method:'PUT',body:rest});
    await request('/library/complex-categories/color',{cookie:clinician.cookie,method:'PATCH',body:{category:'Плечовий пояс',color:'lavender'}});
    const markedCalendar=(await request('/training/assignments?from=2026-11-21',{cookie:patient.cookie})).result;
    assert.deepEqual(markedCalendar.restDays,['2026-11-21']);
    assert.equal(markedCalendar.items[0].categoryColor,'lavender');
    const repeatPlan=(await request('/training/assignments',{cookie:clinician.cookie,method:'POST',body:assignmentBody,status:201})).result.items;
    assert.deepEqual(repeatPlan,plan);
    await request('/training/rest-days',{cookie:clinician.cookie,method:'PUT',body:{...rest,rest:false}});
    assert.deepEqual((await request('/training/assignments?from=2026-11-21',{cookie:patient.cookie})).result.restDays,[]);
    assert.equal(plan.length,2);
    assert.deepEqual((await request('/training/assignments',{cookie:clinician.cookie,method:'POST',body:assignmentBody,status:201})).result.items,plan);
    const reminders=(await request('/training/reminders?today=2026-11-21',{cookie:patient.cookie})).result;
    assert.equal(reminders.total,1);
    assert.equal(reminders.items[0].id,plan[0].id);
    const edited=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',body:{id:complex.id,name:'Нова назва',exercises:[exercise.id]},status:201})).result.complex;
    assert.equal(edited.version,2);
    const day=(await request('/training/assignments?from=2026-11-21',{cookie:patient.cookie})).result.items;
    assert.equal(day.length,1);
    assert.equal(day[0].plan.name,'Нова назва');
    assert.equal(day[0].plan.restSeconds,25);
    assert.equal(edited.restSeconds,25);
    assert.equal(day[0].plan.exercises[0].tempo,'slow');
    assert.equal(day[0].plan.exercises[0].tempoTolerance,65);
    assert.equal(day[0].plan.exercises[0].errorLimit,3);
    assert.equal(day[0].plan.exercises[0].repetitions,1);
    assert.equal(edited.configurations[exercise.id].repetitions,4);
    assert.deepEqual(day[0].completedExercises,[]);
    const update={configurations:{[exercise.id]:{repetitions:2,tempo:'very-slow'}}};
    await request(`/training/assignments/${plan[1].id}`,{cookie:patient.cookie,method:'PATCH',body:update,status:403});
    await request(`/training/assignments/${plan[1].id}`,{cookie:clinician.cookie,method:'PATCH',body:update});
    const saved=(await request(`/training/assignments/${plan[1].id}`,{cookie:patient.cookie})).result.item.plan.exercises[0];
    assert.equal(saved.repetitions,2);
    assert.equal(saved.tempo,'very-slow');
    assert.equal(saved.id,exercise.id);
    assert.equal(saved.version,exercise.version);
    await request(`/training/assignments/${plan[0].id}`,{cookie:stranger.cookie,status:404});
    const clip=(await request('/training/media',{cookie:patient.cookie,method:'POST',body:fakeMp4,status:201})).result.id;
    const session=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',body:{
      assignment:plan[0].id,mode:'offline',videoIds:[clip],fragments,
    },status:201})).result.id;
    const result=(await request(`/training/sessions/${session}`,{cookie:clinician.cookie})).result;
    assert.equal(result.report.exercises[0].correct,1);
    assert.equal(result.patientName,profile.fullName);
    const patientCalendar=(await request('/training/assignments?from=2026-11-21',{cookie:patient.cookie})).result.items[0];
    assert.deepEqual(patientCalendar.completedExercises,[exercise.id]);
    assert.equal(patientCalendar.reportId,session);
    const doctorCalendar=(await request(`/training/assignments?from=2026-11-21&patient=${patient.id}`,{cookie:clinician.cookie})).result.items[0];
    assert.equal(doctorCalendar.reportId,session);
    assert.equal((await request('/training/reminders?today=2026-11-21',{cookie:patient.cookie})).result.total,0);
    assert.equal((await request('/training/sessions',{cookie:clinician.cookie})).result.items[0].patient,patient.id);
    assert.deepEqual((await request('/training/sessions',{cookie:stranger.cookie})).result.items,[]);
    await request(`/training/assignments/${plan[0].id}`,{cookie:clinician.cookie,method:'PATCH',body:update,status:409});
    const range=(await request(`/training/sessions/${session}/video/${clip}`,{cookie:patient.cookie,range:'bytes=0-7',status:206})).result;
    assert.deepEqual(range,fakeMp4.subarray(0,8));
    const pose=(await request(`/training/sessions/${session}/skeleton`,{cookie:patient.cookie})).result;
    assert.equal(pose.samples.length,10);
    assert.ok(result.report.exercises[0].stages[0].views[0].evidence.points.left_knee);
    const flaggedSession=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',status:201,body:{
      assignment:plan[0].id,mode:'offline',videoIds:[clip],fragments:[{exercise:0,phases:[{start:1,end:2},{start:2,end:3}]}],
    }})).result.id;
    const flaggedReport=(await request(`/training/sessions/${flaggedSession}`,{cookie:clinician.cookie})).result;
    assert.ok(flaggedReport.report.exercises[0].errors[0].views[0].evidence.points.left_knee);
    const feedback={exercise:exercise.id,errorIndex:0,hint:'Стежте за положенням коліна.',carry:true};
    const feedbackPath=`/training/sessions/${flaggedSession}/feedback`;
    await request(feedbackPath,{cookie:patient.cookie,method:'PUT',body:feedback,status:403});
    await request(feedbackPath,{cookie:stranger.cookie,method:'PUT',body:feedback,status:404});
    await request(feedbackPath,{cookie:clinician.cookie,method:'PUT',body:feedback});
    const patientReport=(await request(`/training/sessions/${flaggedSession}`,{cookie:patient.cookie})).result;
    assert.equal(patientReport.feedback[0].hint,feedback.hint);
    const replay=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',
      body:{assignment:plan[0].id,mode:'live'},status:201})).result.id;
    assert.notEqual(replay,session);
    const revisedDraft=(await request('/library/references',{cookie:clinician.cookie,method:'POST',status:202,
      body:{...settings,name:'Уточнена вправа',exercise:exercise.id,videoIds:[reference]}})).result.id;
    const revised=(await request(`/library/references/${revisedDraft}/publish`,{cookie:clinician.cookie,method:'POST',status:201,body:{}})).result.exercise;
    const currentAssignment=(await request(`/training/assignments/${plan[0].id}`,{cookie:patient.cookie})).result.item.plan;
    assert.equal(currentAssignment.exercises[0].version,revised.version);
    assert.equal(currentAssignment.exercises[0].tempo,'slow');
    const nextReport=(await request(`/training/sessions/${replay}`,{cookie:patient.cookie})).result;
    assert.equal(nextReport.live.current.version,exercise.version);
    assert.equal(nextReport.live.feedback[0].hint,feedback.hint);
    await request(`/training/sessions/${replay}/stop`,{cookie:patient.cookie,method:'POST',body:{}});
    for (const account of [patient,clinician]) {
      const {report}=(await request(`/training/sessions/${replay}`,{cookie:account.cookie})).result;
      assert.equal(report.status,'interrupted');
      assert.deepEqual(report.assessment,{execution:0,quality:0,tempo:0,overall:0});
      assert.equal(report.exercises[0].counted,0);
      assert.deepEqual(report.exercises[0].assessment,report.assessment);
      assert.equal(report.exercises[0].reliability.score,0);
      assert.deepEqual(report.exercises[0].reliability.reasons,[{code:'no-data'}]);
      assert.equal(report.needsAttention,true);
    }
    const live=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',body:{assignment:plan[1].id,mode:'live'},status:201})).result.id;
    const doctorHistory=(await request(`/training/sessions?patient=${patient.id}`,{cookie:clinician.cookie})).result.items;
    const patientHistory=(await request('/training/sessions',{cookie:patient.cookie})).result.items;
    assert.ok(doctorHistory.findIndex(row=>row.id===replay)<doctorHistory.findIndex(row=>row.id===live));
    assert.ok(patientHistory.findIndex(row=>row.id===live)<patientHistory.findIndex(row=>row.id===replay));
    const sidePreview=(await request('/cameras/process',{cookie:patient.cookie,method:'POST',body:{
      operation:'pose',view:'side',frames:['data:image/jpeg;base64,Ag=='],
    }})).result;
    assert.deepEqual(sidePreview.poses,[standing]);
    assert.equal(sidePreview.training,undefined);
    const sideFrame=(await request('/cameras/process',{cookie:patient.cookie,method:'POST',body:{
      operation:'pose',view:'side',frames:['data:image/jpeg;base64,AQ=='],capturedAt:Date.now(),trainingId:live,exerciseIndex:0,
    }})).result;
    assert.deepEqual(sideFrame.poses,[standing]);
    const begun=(await request(`/training/sessions/${live}/begin`,{cookie:patient.cookie,method:'POST',body:{}})).result;
    assert.deepEqual((await request(`/training/sessions/${live}`,{cookie:patient.cookie})).result.live.feedback,[]);
    assert.equal(begun.live.planar,true);
    const frame=(await request('/cameras/process',{cookie:patient.cookie,method:'POST',body:{
      operation:'pose',frames:[standingFrame],trainingId:live,exerciseIndex:0,
    }})).result;
    assert.deepEqual(frame.poses,[standing]);
    assert.equal(frame.training.live.stage,'trial');
    await request(`/training/sessions/${live}/stop`,{cookie:patient.cookie,method:'POST',body:{}});
    const sequence=[{restSeconds:1,description:'Підготуватися'},{exercise:exercise.id},{restSeconds:2,description:'Завершальна пауза'}];
    const withRest=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',status:201,body:{
      name:'Комплекс із відпочинком',exercises:[exercise.id],steps:sequence,configurations:{[exercise.id]:{repetitions:1,hintAttemptLimit:1}},
    }})).result.complex;
    const [restAssignment]=(await request('/training/assignments',{cookie:clinician.cookie,method:'POST',status:201,
      body:{patient:patient.id,complex:withRest.id,from:'2026-11-23',to:'2026-11-23'}})).result.items;
    const assignmentPath=`/training/assignments/${restAssignment.id}`;
    assert.deepEqual((await request(assignmentPath,{cookie:patient.cookie})).result.item.plan.steps,sequence);
    const accommodations={right_arm:'absent',right_leg:'optional'};
    const profilePath=`/cooperation/patients/${patient.id}`;
    await request(profilePath,{cookie:patient.cookie,method:'PATCH',status:403,body:{notes:'',accommodations}});
    await request(profilePath,{cookie:clinician.cookie,method:'PATCH',body:{notes:'Особливі потреби',accommodations}});
    const patients=(await request('/cooperation',{cookie:clinician.cookie})).result.people;
    assert.deepEqual(patients.find(item=>item.id===patient.id).accommodations,accommodations);
    const restSession=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',status:201,
      body:{assignment:restAssignment.id,mode:'live'}})).result.id;
    const sessionPath=`/training/sessions/${restSession}`;
    const beginOptions={cookie:patient.cookie,method:'POST',body:{separate:true,exerciseIndex:0}};
    const leading=(await request(sessionPath+'/begin',{...beginOptions,body:{...beginOptions.body,prepareOnly:true}})).result.live;
    assert.deepEqual(leading.rest,sequence[0]);
    assert.deepEqual(leading.current.accommodations,accommodations);
    await request(profilePath,{cookie:clinician.cookie,method:'PATCH',body:{notes:'Особливі потреби',accommodations:{}}});
    assert.equal((await request(sessionPath+'/begin',beginOptions)).result.live.restUntil,leading.restUntil);
    await new Promise(resolve=>setTimeout(resolve,1050));
    assert.equal((await request(sessionPath,{cookie:patient.cookie})).result.live.rest,null);
    const prepared=(await request(sessionPath+'/begin',{...beginOptions,body:{...beginOptions.body,prepareOnly:true}})).result.live;
    assert.equal(prepared.stage,'demo');
    const practice=(await request(sessionPath+'/begin',{...beginOptions,body:{...beginOptions.body,guided:true}})).result;
    assert.equal(practice.live.stage,'practice');
    assert.deepEqual(practice.live.current.accommodations,accommodations);
    const newSequence=[sequence[0],sequence[1],{restSeconds:9,description:'Довша пауза'}];
    await request('/library/complexes',{cookie:clinician.cookie,method:'POST',status:201,
      body:{id:withRest.id,name:withRest.name,exercises:[exercise.id],steps:newSequence}});
    assert.deepEqual((await request(assignmentPath,{cookie:patient.cookie})).result.item.plan.steps,newSequence);
    async function captureSample(frame, expectedPose) {
      const {result}=await request('/cameras/process',{cookie:patient.cookie,method:'POST',body:{
        operation:'pose',frames:[frame],trainingId:restSession,exerciseIndex:0,view:'front',capturedAt:Date.now(),
      }});
      assert.deepEqual(result.poses,[expectedPose]);
      return result.training;
    }
    const release=async stageIndex=>(await request(sessionPath+'/stage-ready',{...beginOptions,
      body:{exerciseIndex:0,stageIndex,repeat:1}})).result.live;
    assert.equal((await captureSample(standingFrame,standing)).live.keyStages.awaitingCue,true);
    assert.equal((await release(1)).keyStages.awaitingCue,true);
    assert.equal((await release(0)).keyStages.awaitingCue,false);
    await captureSample(nearFrame,near);
    await new Promise(resolve=>setTimeout(resolve,650));
    const prompted=(await captureSample(nearFrame,near)).live.keyStages.help;
    assert.equal(prompted.threshold,1);
    const helpPath=sessionPath+'/stage-help';
    const helpBody={exerciseIndex:0,id:prompted.id,choice:'example'};
    await request(helpPath,{...beginOptions,cookie:stranger.cookie,body:helpBody,status:403});
    const example=(await request(helpPath,{...beginOptions,body:helpBody})).result.live.keyStages;
    assert.deepEqual(example.help.choices,['example']);
    assert.deepEqual((await captureSample(standingFrame,standing)).live.keyStages.help,example.help);
    const retried=(await request(helpPath,{...beginOptions,body:{...helpBody,choice:'retry'}})).result.live.keyStages;
    assert.equal(retried.help,null);
    await captureSample(standingFrame,standing);
    assert.equal((await captureSample(standingFrame,standing)).live.keyStages.awaitingCue,true);
    assert.equal((await release(1)).keyStages.awaitingCue,false);
    await captureSample(bentFrame,bent);
    const training=await captureSample(bentFrame,bent);
    assert.deepEqual(training.live.rest,sequence[2]);
    assert.equal(training.report,null);
    await request(assignmentPath,{cookie:patient.cookie,method:'DELETE',status:403});
    await request(assignmentPath,{cookie:stranger.cookie,method:'DELETE',status:404});
    await request(assignmentPath,{cookie:clinician.cookie,method:'DELETE'});
    assert.deepEqual((await request('/training/assignments?from=2026-11-23',{cookie:patient.cookie})).result.items,[]);
    await request('/training/sessions',{cookie:patient.cookie,method:'POST',status:404,body:{assignment:restAssignment.id,mode:'live'}});
    await new Promise(resolve=>setTimeout(resolve,2050));
    const completedRest=(await request(sessionPath,{cookie:patient.cookie})).result;
    assert.equal(completedRest.status,'completed');
    assert.equal(completedRest.report.exercises.length,1);
    assert.equal(completedRest.report.exercises[0].counted,1);
    assert.equal(completedRest.report.exercises[0].correct,1);
    assert.deepEqual(completedRest.report.exercises[0].helpHistory,[{...prompted,choices:['example','retry'],passed:true}]);
    const pointPath=profilePath+'/point';
    await request(pointPath,{cookie:patient.cookie,method:'PATCH',status:403,body:{point:'left_wrist',mode:'absent'}});
    await request(pointPath,{cookie:clinician.cookie,method:'PATCH',status:400,body:{point:'unknown',mode:'absent'}});
    const pointResult=(await request(pointPath,{cookie:clinician.cookie,method:'PATCH',
      body:{point:'left_wrist',mode:'absent'}})).result;
    assert.deepEqual(pointResult.accommodations,{left_wrist:'absent'});
    const resetPoint=(await request(pointPath,{cookie:clinician.cookie,method:'PATCH',body:{point:'left_wrist',mode:null}})).result;
    assert.deepEqual(resetPoint.accommodations,{});
    const secondEntry='entry-'+randomUUID();
    const duplicated=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',status:201,body:{
      name:'Два входження',exercises:[exercise.id,exercise.id],
      steps:[{exercise:exercise.id},{restSeconds:3,description:''},{exercise:exercise.id,entryId:secondEntry}],
      configurations:{[exercise.id]:{repetitions:1,hintAttemptLimit:2},[secondEntry]:{repetitions:2,hintAttemptLimit:5}},
    }})).result.complex;
    const [duplicateAssignment]=(await request('/training/assignments',{cookie:clinician.cookie,method:'POST',status:201,
      body:{patient:patient.id,complex:duplicated.id,from:'2026-11-24',to:'2026-11-24'}})).result.items;
    const duplicatePlan=(await request(`/training/assignments/${duplicateAssignment.id}`,{cookie:patient.cookie})).result.item.plan;
    assert.deepEqual(duplicatePlan.exercises.map(entry=>[entry.id,entry.entryId,entry.repetitions]),
      [[exercise.id,undefined,1],[exercise.id,secondEntry,2]]);
    assert.deepEqual(duplicatePlan.exercises.map(entry=>entry.hintAttemptLimit),[2,5]);
    async function analyzeEntries(marks) {
      const {id}= (await request('/training/sessions',{cookie:patient.cookie,method:'POST',status:201,
        body:{assignment:duplicateAssignment.id,mode:'offline',videoIds:[clip],views:[marks]}})).result;
      const {report}=(await request(`/training/sessions/${id}`,{cookie:clinician.cookie})).result;
      return {id,report};
    }
    const firstMark={exercise:0,start:0,end:2,cuts:[1]};
    await analyzeEntries([firstMark]);
    const partial=(await request('/training/assignments?from=2026-11-24',{cookie:patient.cookie})).result.items[0];
    assert.deepEqual(partial.completedExercises,[exercise.id]);
    const combined=await analyzeEntries([firstMark,{exercise:1,start:2,end:4,cuts:[3]},{exercise:1,start:4,end:6,cuts:[5]}]);
    const separate=combined.report.exercises;
    assert.deepEqual(separate.map(entry=>[entry.exercise,entry.entryId,entry.target,entry.counted]),
      [[exercise.id,undefined,1,1],[exercise.id,secondEntry,2,2]]);
    assert.deepEqual(separate.map(entry=>entry.displayName),duplicatePlan.exercises.map((entry,index)=>`${entry.name} № ${index+1}`));
    assert.ok(Number.isFinite(combined.report.assessment.overall));
    const patientScore=(await request('/training/assignments?from=2026-11-24',{cookie:patient.cookie})).result.items[0];
    const doctorScore=(await request(`/training/assignments?from=2026-11-24&patient=${patient.id}`,{cookie:clinician.cookie})).result.items[0];
    for (const entry of [patientScore,doctorScore]) {
      assert.equal(entry.reportId,combined.id);
      assert.equal(entry.score,combined.report.assessment.overall);
    }
    const snapshot=(await request(`/training/assignments/${duplicateAssignment.id}?session=${combined.id}`,{cookie:patient.cookie})).result.item.plan;
    assert.deepEqual(snapshot.steps,duplicatePlan.steps);
    await request(`/training/assignments/${duplicateAssignment.id}?session=${session}`,{cookie:patient.cookie,status:404});
    const offlineDraftPath=`/training/assignments/${duplicateAssignment.id}/offline-draft`;
    const draftPlan=(await request(`/training/assignments/${duplicateAssignment.id}`,{cookie:patient.cookie})).result;
    const liveWithDraft=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',status:201,
      body:{assignment:duplicateAssignment.id,mode:'live'}})).result.id;
    const draftBody={planKey:draftPlan.planKey,videoIds:[clip],offsets:[.5],markings:[{
      [exercise.id]:[[0,null,2]], [secondEntry]:[[2,3,4],[null,null,null]],
    }]};
    const savedDraft=(await request(offlineDraftPath,{cookie:patient.cookie,method:'PUT',body:draftBody})).result.draft;
    assert.deepEqual((await request(offlineDraftPath,{cookie:patient.cookie})).result.draft,savedDraft);
    assert.ok(savedDraft.updated);
    const draftVideo=offlineDraftPath+'/video/'+clip;
    assert.deepEqual((await request(draftVideo,{cookie:patient.cookie,range:'bytes=0-7',status:206})).result,fakeMp4.subarray(0,8));
    const otherPatient=await signup('patient','other-patient@motionguard.test',{checkUnverifiedLogin:false});
    for (const path of [offlineDraftPath,draftVideo]) {
      await request(path,{cookie:clinician.cookie,status:403});
      await request(path,{cookie:otherPatient.cookie,status:404});
    }
    await request(offlineDraftPath,{cookie:clinician.cookie,method:'PUT',body:draftBody,status:403});
    await request(`/training/sessions/${liveWithDraft}/stop`,{cookie:patient.cookie,method:'POST',body:{}});
    assert.deepEqual((await request(offlineDraftPath,{cookie:patient.cookie})).result.draft,savedDraft);
    // Library deletion is owner-only and cascades into patient assignments/sessions.
    const disposable=(await request('/library/complexes',{cookie:clinician.cookie,method:'POST',status:201,
      body:{name:'Для перевірки видалення',exercises:[exercise.id]}})).result.complex;
    const [disposableAssignment]=(await request('/training/assignments',{cookie:clinician.cookie,method:'POST',status:201,
      body:{patient:patient.id,complex:disposable.id,from:'2026-11-25',to:'2026-11-25'}})).result.items;
    const disposableSession=(await request('/training/sessions',{cookie:patient.cookie,method:'POST',status:201,
      body:{assignment:disposableAssignment.id,mode:'live'}})).result.id;
    await request(`/library/complexes/${disposable.id}`,{cookie:stranger.cookie,method:'DELETE',status:404});
    await request(`/library/complexes/${disposable.id}`,{cookie:patient.cookie,method:'DELETE',status:403});
    const removed=(await request(`/library/complexes/${disposable.id}`,{cookie:clinician.cookie,method:'DELETE'})).result;
    assert.equal(removed.pending,false);
    await request(`/training/assignments/${disposableAssignment.id}`,{cookie:patient.cookie,status:404});
    await request(`/training/sessions/${disposableSession}`,{cookie:patient.cookie,status:404});
    assert.ok((await request('/library',{cookie:clinician.cookie})).result.exercises.some(item=>item.id===exercise.id));
    const beforeDeletion=(await request('/library',{cookie:clinician.cookie})).result;
    const defaultGroup=beforeDeletion.complexes.find(group=>group.catalog?.slug==='spine');
    const removedDefault=defaultGroup.exercises[0].id;
    await request(`/library/exercises/${removedDefault}`,{cookie:stranger.cookie,method:'DELETE',status:404});
    await request(`/library/exercises/${removedDefault}`,{cookie:patient.cookie,method:'DELETE',status:403});
    await request(`/library/exercises/${removedDefault}`,{cookie:clinician.cookie,method:'DELETE'});
    const afterDeletion=(await request('/library',{cookie:clinician.cookie})).result;
    assert.ok(!afterDeletion.exercises.some(item=>item.id===removedDefault));
    assert.equal(afterDeletion.complexes.find(group=>group.id===defaultGroup.id).exercises.length,defaultGroup.exercises.length-1);
    assert.ok((await request('/library',{cookie:stranger.cookie})).result.exercises.some(item=>item.catalog?.slug===beforeDeletion.exercises.find(item=>item.id===removedDefault).catalog.slug));
    await request(`/library/exercises/${removedDefault}`,{cookie:clinician.cookie,method:'DELETE',status:404});
    await request('/cooperation/link',{cookie:patient.cookie,method:'DELETE'});
    assert.deepEqual((await request('/training/sessions',{cookie:clinician.cookie})).result.items,[]);
    await request(`/training/sessions/${session}`,{cookie:clinician.cookie,status:403});
    assert.deepEqual((await request('/cooperation',{cookie:patient.cookie})).result.history.map(x=>x.action),['ended','accepted','requested']);
    const password='Changed-12345';
    const change=await request('/profile/password',{cookie:patient.cookie,method:'POST',body:{currentPassword:patient.password,password,passwordConfirm:password}});
    await request('/auth/me',{cookie:patient.cookie,status:401});
    await request('/auth/me',{cookie:change.cookie});
    await request('/auth/login',{method:'POST',body:{email:patient.email,password:patient.password},status:401});
    await request('/profile/password/code',{method:'POST',status:401});
    await request('/profile/password/code',{cookie:change.cookie,method:'POST'});
    const changeCode=await readCode(patient.email,'change');
    await request('/profile/password/code',{cookie:change.cookie,method:'POST',status:429});
    const passwordByEmail='Email-change-12345';
    const changedByEmail=await request('/profile/password',{cookie:change.cookie,method:'POST',body:{
      code:changeCode,password:passwordByEmail,passwordConfirm:passwordByEmail,
    }});
    await request('/auth/me',{cookie:changedByEmail.cookie});
    await request('/auth/me',{cookie:change.cookie,status:401});

    const requestReset=email=>request('/auth/request-password-reset',{method:'POST',body:{email}});
    const sent=await requestReset(patient.email);
    assert.deepEqual(sent.result,(await requestReset('unknown@motionguard.test')).result);
    let resetCode=await readCode(patient.email,'reset');
    const resetPassword='Recovered-12345';
    const resetBody={email:patient.email,password:resetPassword,passwordConfirm:resetPassword};
    const wrongCode=resetCode==='000000'?'000001':'000000';
    for(let i=0;i<5;i++) {
      await request('/auth/reset-password',{method:'POST',body:{...resetBody,code:wrongCode},status:400});
    }
    await request('/auth/reset-password',{method:'POST',body:{...resetBody,code:resetCode},status:400});
    using testDb=new DatabaseSync(env.DATABASE_PATH);
    testDb.prepare("UPDATE account_codes SET expires_at = ? WHERE account_id = ? AND purpose = 'reset'").run(Date.now()-1,patient.id);
    await request('/auth/reset-password',{method:'POST',body:{...resetBody,code:resetCode},status:400});
    await requestReset(patient.email);
    resetCode=await readCode(patient.email,'reset');
    await request('/profile/password',{cookie:changedByEmail.cookie,method:'POST',body:{...resetBody,code:resetCode},status:400});
    const verifiedReset=(await request('/auth/verify-password-reset',{method:'POST',body:{email:patient.email,code:resetCode}})).result;
    assert.ok(verifiedReset.grant);
    await request('/auth/reset-password',{method:'POST',body:{...resetBody,grant:verifiedReset.grant}});
    await request('/auth/reset-password',{method:'POST',body:{...resetBody,grant:verifiedReset.grant},status:400});
    await request('/auth/me',{cookie:changedByEmail.cookie,status:401});
    await request('/auth/login',{method:'POST',body:{email:patient.email,password:passwordByEmail},status:401});
    const recovered=await request('/auth/login',{method:'POST',body:{email:patient.email,password:resetPassword}});
    await request('/auth/logout',{cookie:recovered.cookie,method:'POST',body:{}});
    await request('/auth/me',{cookie:recovered.cookie,status:401});
  } finally {
    await Promise.all(processes.map(async child=>{
      if (child.exitCode!==null||child.signalCode!==null) return;
      const done=once(child,'exit');child.kill();await done;
    }));
    await new Promise(resolve=>analysis.close(resolve));
    await rm(data,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
});
