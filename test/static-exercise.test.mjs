import test from 'node:test';
import assert from 'node:assert/strict';
import { measureHold, updateHold } from '../server/static-exercise.js';
import { startStages, advanceStages, stageSnapshot, viewReport } from '../server/stage-training.js';
import { isMovementStage } from '../server/exercise-tempo.js';
import { averageViews, defaultStages, referenceCuts, referenceWindows, reviewedViews } from '../server/planar-reference.js';

const phase={name:'Утримання',start:0,end:4,holdSeconds:2,criteria:[{metric:'leftKnee',target:90,tolerance:10}]};
const exercise={id:'static-test',name:'Статика',exerciseType:'static',repetitions:1,phases:[phase],dimension:2};
const pose={left_hip:[0,1],left_knee:[0,0],left_ankle:[1,0]};

test('disjoint holds and missing frames cannot accumulate into one continuous hold',()=>{
  const samples=[0,.5,1,1.5,2,2.5,3,3.5].map(time=>({time,valid:time!==1.5}));
  assert.equal(measureHold(samples,s=>s.valid),1.5);
  assert.equal(measureHold([{time:0},{time:.5},{time:4},{time:4.5}],()=>true),.5);
  const state={};updateHold(state,2,true);updateHold(state,1,true);
  assert.equal(state.current,0);
});

test('online static stage does not pass on two good frames and requires elapsed hold time',()=>{
  const state=startStages({stage:'demo',activeViews:['front'],results:[],index:0},exercise,1000);
  for (const time of [1000,1500,2000,2500]) advanceStages(state,exercise,time,'front',pose);
  assert.equal(state.keyStages.steps.length,0);
  assert.equal(stageSnapshot(state,exercise).hold.elapsed,1.5);
  advanceStages(state,exercise,3000,'front',pose);
  assert.equal(state.results[0].correct,1);
  assert.equal(state.results[0].stages[0].views[0].holdSeconds,2);
  assert.equal(isMovementStage(exercise,0,0),false);
});

test('offline static evaluation checks the entire fragment, not a single matching frame',()=>{
  const fragments=[[{exercise:0,start:0,end:4}]];
  const score=samples=>viewReport({exercises:[exercise]},fragments,{views:[{samples}]},[0])[0];
  const good=[0,.5,1,1.5,2,2.5,3,3.5].map(time=>({time,points:pose}));
  const passed=score(good);
  assert.equal(passed.correct,1);
  assert.equal(passed.stages[0].holdSeconds,3.5);
  assert.equal(passed.tempoApplicable,false);
  const bad=good.map((s,i)=>({...s,points:i%2?{...pose,left_ankle:[0,-1]}:pose}));
  const failed=score(bad);
  assert.equal(failed.correct,0);
  assert.equal(failed.stages[0].holdSeconds,0);
  assert.match(failed.errors[0].hint,/утримання/);
});

test('static hold restarts after an incorrect pose and two cameras must agree concurrently',()=>{
  const twoViews={...exercise,views:[{phases:[phase]},{phases:[phase]}]};
  const state=startStages({stage:'demo',activeViews:['front','side'],results:[],index:0},twoViews,1000);
  for(const time of [1000,1500,2000]) {
    advanceStages(state,twoViews,time,'front',pose);
    advanceStages(state,twoViews,time+1,'side',pose);
  }
  advanceStages(state,twoViews,2200,'side',{...pose,left_ankle:[0,-1]});
  assert.equal(stageSnapshot(state,twoViews).hold.elapsed,0);
  for(const time of [2500,3000,3500,4000]) {
    advanceStages(state,twoViews,time,'front',pose);
    advanceStages(state,twoViews,time+1,'side',pose);
  }
  assert.equal(state.results.length,0);
  for(const time of [4500,5000]) {
    if(state.keyStages)advanceStages(state,twoViews,time,'front',pose);
    if(state.keyStages)advanceStages(state,twoViews,time+1,'side',pose);
  }
  assert.equal(state.results[0].correct,1);
});

test('hold duration survives reference review independently of video duration',()=>{
  const track={duration:2,frames:Array.from({length:25},()=>pose)};
  const [reviewed]=reviewedViews([track],[{edits:[],accents:[]}],[{name:'Утримання',frame:24,holdSeconds:15}]);
  assert.equal(reviewed.phases[0].holdSeconds,15);
  assert.equal(reviewed.phases[0].end,2);
  assert.throws(()=>reviewedViews([track],[{edits:[],accents:[]}],[{name:'Утримання',frame:24,holdSeconds:-1}]));
});


test('two static control points produce one hold without an artificial initial stage',()=>{
  const repeats=[[0,3,6].map(start=>({start,end:start+2,cuts:[]}))];
  const windows=referenceWindows(repeats);
  const cuts=referenceCuts(repeats,windows,false);
  assert.deepEqual(cuts,[[[],[],[]]]);
  const samples=Array.from({length:81},(_,i)=>({time:i/10,points:{hip:[100,200],neck:[100,100],...pose}}));
  const [track]=averageViews({views:[{samples}]},windows,cuts,false);
  assert.equal(track.stageZero,false);
  assert.equal(defaultStages(track).length,1);
  const stages=defaultStages(track).map(stage=>({...stage,name:'Утримання 1',holdSeconds:10}));
  const [reference]=reviewedViews([track],[{edits:[],accents:[]}],stages);
  assert.equal(reference.phases.length,1);
  assert.equal(reference.phases[0].holdSeconds,10);
});
