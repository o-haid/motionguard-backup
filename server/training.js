import { comparePhase, exerciseTempo, features, metrics } from './motion.js';
import { fail, integer, number } from './service.js';
import { isMovementStage, tempoDurationFactor } from './exercise-tempo.js';
import { poseEvidence } from './reference-options.js';
import { jointAccommodation, withoutAbsentPoints } from './limb-accommodations.js';
import { defaultHintAttemptLimit, exerciseEntry } from './complex-sequence.js';

export const planSettingKeys=['repetitions','timeLimit','errorLimit','tempo','tempoTolerance','angleTolerance','hintAttemptLimit'];
export const criterionJoints=rule=>rule.joints??metrics[rule.metric]??[];
export const requiredCriteria=(phase,accommodations)=>phase.criteria.filter(rule=>
  criterionJoints(rule).every(joint=>!jointAccommodation(joint,accommodations)));

export function configurePlan(plan, configurations = {}) {
  if (!configurations || typeof configurations !== 'object' || Array.isArray(configurations))
    fail(400,'Перевірте налаштування вправ.');
  if (Object.keys(configurations).some(id=>!plan.exercises.some(exercise=>exerciseEntry(exercise)===id)))
    fail(400,'Вправа не входить до цього комплексу.');
  return {...plan,exercises:plan.exercises.map(exercise=>{
    const key=exerciseEntry(exercise);
    if (!Object.hasOwn(configurations,key)) return exercise;
    const config=configurations[key];
    if (!config || typeof config !== 'object' || Array.isArray(config)) fail(400,'Перевірте налаштування вправи.');
    const angleTolerance=config.angleTolerance==null?null:number(config.angleTolerance,1,90);
    const adjust=phases=>phases?.map(phase=>phase&&({...phase,criteria:phase.criteria.map(rule=>rule.joints?.length===3?{...rule,tolerance:angleTolerance}:rule)}));
    return {...exercise,
      ...(angleTolerance===null?{}:{angleTolerance,phases:adjust(exercise.phases),
        ...(exercise.views?{views:exercise.views.map(view=>({...view,phases:adjust(view.phases)}))}:{}),
        ...(exercise.planarPhases?{planarPhases:adjust(exercise.planarPhases)}:{}),
        ...(exercise.sidePlanarPhases?{sidePlanarPhases:adjust(exercise.sidePlanarPhases)}:{})}),
      repetitions:integer(config.repetitions ?? exercise.repetitions,1,30),
      ...(config.timeLimit===undefined?{}:{timeLimit:integer(config.timeLimit,5,900)}),
      errorLimit:integer(config.errorLimit ?? exercise.errorLimit,1,100),
      hintAttemptLimit:integer(config.hintAttemptLimit ?? exercise.hintAttemptLimit ?? defaultHintAttemptLimit,1,100),
      tempo:exerciseTempo(config.tempo ?? exercise.tempo),
      tempoTolerance:number(config.tempoTolerance ?? exercise.tempoTolerance ?? 35,10,100),
    };
  })};
}

export function dates(start,end = start) {
  const valid = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day;
  if (!valid(start) || !valid(end) || end < start || (Date.parse(end)-Date.parse(start))/86400000 > 93)
    fail(400,'Вкажіть коректний діапазон дат до 93 днів.');
  return [start,end];
}

export function validateFragments(value, plan) {
  if (!Array.isArray(value) || !value.length || value.length > 120) fail(400,'Розмітьте хоча б одне повторення. Максимум — 120.');
  const items = value.map(item => {
    const index = integer(item.exercise,0,plan.exercises.length-1);
    const exercise = plan.exercises[index];
    if (!Array.isArray(item.phases) || item.phases.length !== exercise.phases.length) fail(400,'Позначте всі фази повторення.');
    let previous = -1;
    const phases = item.phases.map(phase => {
      const start = number(phase.start,0,3600), end = number(phase.end,0,3600);
      if (end-start < .4 || start < previous) fail(400,'Фази мають бути впорядковані, без перетину, щонайменше по 0,4 с.');
      previous = end;
      return {start,end};
    });
    return {exercise:index,phases,start:phases[0].start,end:phases.at(-1).end};
  }).sort((a,b)=>a.start-b.start);
  if (items.some((item,i)=>i>0 && item.start<items[i-1].end)) fail(400,'Повторення не можуть перекриватися.');
  if (items.reduce((sum,x)=>sum+x.end-x.start,0)>600) fail(400,'Сумарна тривалість розмітки — до 10 хвилин.');
  return items;
}

export function offlineReport(plan, fragments, result) {
  const samples = result.samples.map(s=>({...s,features:features(s.points)}));
  return plan.exercises.map((exercise,index) => {
    const selected = fragments.filter(item=>item.exercise===index);
    const reference = exercise.dimension===result.dimension ? exercise.phases :
      result.dimension===2 ? exercise.planarPhases : null;
    const repeats = selected.map((item,i) => {
      if (!reference) return {assessed:true,reliable:false,correct:false,errors:[
        {type:'view',time:item.start,repeat:i+1,hint:'Розмірність запису та еталона має збігатися. Для 3D потрібні два калібровані ракурси.'},
      ]};
      const phases = item.phases.map(({start,end},p)=>{
        const phase={...reference[p],criteria:requiredCriteria(reference[p],exercise.accommodations)};
        if (!phase.criteria.length) return {ignored:true,errors:[],stage:{name:phase.name,status:'ignored',repeat:i+1}};
        const window=samples.filter(sample=>sample.time>=start&&sample.time<end);
        const timed=isMovementStage(exercise,0,p);
        const comparison=comparePhase(phase,window,{
          tempoTolerance:timed?exercise.tempoTolerance:Infinity,observedDuration:end-start,time:start,durationFactor:tempoDurationFactor(exercise.tempo),
        });
        const angleError=comparison.errors.find(error=>error.type==='angle');
        const failedRule=angleError&&phase.criteria.find(rule=>rule.metric===angleError.metric);
        let best=null,bestDistance=Infinity;
        for (const sample of window) {
          const score=failedRule?
            Math.abs(sample.features[failedRule.metric]-failedRule.target-angleError.delta):
            distance(phase,sample.features);
          if (score<bestDistance) {best=sample;bestDistance=score;}
        }
        const poses=best?.poses?.length?best.poses:result.dimension===2&&best?.points?[best.points]:[];
        const expected=(phase.end-phase.start)*tempoDurationFactor(exercise.tempo);
        const elapsed=end-start;
        const tempoScore=timed&&best&&expected>0?Math.round(100*Math.min(elapsed/expected,expected/elapsed)):null;
        const views=poses.flatMap((points,view)=>{
          const visible=withoutAbsentPoints(points,exercise.accommodations);
          return Object.keys(visible??{}).length?[{view:view===0?'front':'side',evidence:poseEvidence(visible)}]:[];
        });
        return {...comparison,stage:{name:phase.name,status:comparison.errors.length?'failed':'passed',repeat:i+1,views,tempoScore}};
      });
      const errors = phases.flatMap(p=>p.errors.map(error=>({...error,repeat:i+1})));
      const assessed=phases.filter(p=>!p.ignored);
      const reliable = assessed.length>0&&assessed.every(p=>p.reliable);
      return {assessed:assessed.length>0,reliable,correct:reliable && !errors.length,errors,stages:phases.map(p=>p.stage)};
    });
    const tempoApplicable=reference?.some((phase,index)=>phase&&isMovementStage(exercise,0,index))??true;
    return {...summarize(exercise,repeats,selected.length?(repeats.some(repeat=>repeat.assessed)?'analyzed':'unscored'):'missing'),dimension:result.dimension,
      tempoApplicable,
      stages:repeats.flatMap(repeat=>repeat.stages??[])};
  });
}

function summarize(exercise,repeats,status) {
  return {name:exercise.name,exercise:exercise.id,...(exercise.entryId?{entryId:exercise.entryId}:{}),status,target:exercise.repetitions,
    correct:repeats.filter(r=>r.correct).length, counted:repeats.filter(r=>r.reliable).length,
    attempted:repeats.length,unreliable:repeats.filter(r=>!r.reliable).length,errors:repeats.flatMap(r=>r.errors)};
}

export const newLive = () => ({index:0,stage:'demo',results:[],repeats:[],hints:[],phase:0,samples:[],clock:0,started:0,phaseStarted:0,phaseResults:[]});
export const frontPhases = exercise => exercise.dimension===2 ? exercise.phases : exercise.planarPhases;
export function beginLive(state,exercise,now = Date.now()) {
  if (state.stage !== 'demo') fail(409,'Демонстрацію вже завершено.');
  if (!frontPhases(exercise) && exercise.dimension!==3) fail(409,'Для онлайн-сесії потрібен проаналізований відеоеталон.');
  return {...state,stage:'trial',started:now,phaseStarted:now,clock:now};
}
function distance(phase, frame) {
  if (!phase.criteria.every(rule=>Number.isFinite(frame[rule.metric]))) return Infinity;
  return phase.criteria.reduce((sum,rule)=>sum+Math.abs(frame[rule.metric]-rule.target)/rule.tolerance,0)/phase.criteria.length;
}
function finishExercise(state,exercise,status) {
  const dimension=!state.calibrationId && frontPhases(exercise) ? 2 : exercise.dimension;
  state.results.push({...summarize(exercise,state.repeats,status),dimension,trial:state.trial||null});
  state.index++;
  state.stage='demo'; state.repeats=[]; state.phaseResults=[]; state.samples=[]; state.phase=0; state.started=0;
  state.trial=null;
}
export function advanceLive(state,exercise,points,now = Date.now(),sidePoints=null) {
  if (!['trial','practice'].includes(state.stage)) return state;
  if (state.stage === 'trial' && now-state.started >= (exercise.timeLimit??90)*1000) {
    state.stage='practice'; state.started=now; state.phaseStarted=now;
    state.phase=0; state.samples=[]; state.phaseResults=[];
    state.hints=[{type:'trial',hint:'Тестовий повтор не розпізнано. Виконуйте фази за еталоном.'}];
    state.trial={reliable:false,errors:state.hints};
    return state;
  }
  if (!points || now <= state.clock) return state;
  state.clock=now;
  const planar=!state.calibrationId && frontPhases(exercise);
  const phases=planar || exercise.phases;
  const sidePhase=planar && exercise.sidePlanarPhases?.[state.phase];
  const frame = features(points);
  const sample={features:frame,sideFeatures:sidePoints ? features(sidePoints) : null};
  const phase = phases[state.phase];
  const next = phases[(state.phase+1)%phases.length];
  const currentDistance = distance(phase,frame);
  const nextDistance = distance(next,frame);
  if (!Number.isFinite(currentDistance)) {
    state.hints=[{type:'visibility',hint:planar?'Станьте повністю у фронтальний кадр.':'Станьте повністю в кадр обох камер.'}];
    if (state.samples.length < 240) state.samples.push(sample);
    return state;
  }
  const duration = (now-state.phaseStarted)/1000;
  const durationFactor = tempoDurationFactor(exercise.tempo);
  const expected = (phase.end-phase.start)*durationFactor;
  const shouldAdvance = state.samples.length >= 2 && duration >= Math.max(.35,expected*.45) &&
    (nextDistance+.25<currentDistance || duration>=expected*1.65);
  if (!shouldAdvance) {
    if (state.samples.length < 240) state.samples.push(sample);
    if (currentDistance>1) {
      const largest = [...phase.criteria].sort((a,b)=>Math.abs(frame[b.metric]-b.target)/b.tolerance-Math.abs(frame[a.metric]-a.target)/a.tolerance)[0];
      state.hints=[{type:'angle',phase:phase.name,hint:largest.hint}];
    } else state.hints=[];
    return state;
  }
  const timing={
    tempoTolerance:isMovementStage(exercise,0,state.phase)?exercise.tempoTolerance:Infinity,
    observedDuration:duration,time:(state.phaseStarted-state.started)/1000,durationFactor,
  };
  const frontal=comparePhase(phase,state.samples,timing);
  if (sidePhase) {
    const sideSamples=state.samples.filter(item=>item.sideFeatures).map(item=>({features:item.sideFeatures}));
    const side=comparePhase(sidePhase,sideSamples,{...timing,tempoTolerance:Infinity});
    frontal.errors.push(...(side.reliable ? side.errors.map(error=>({...error,view:'side'})) : [{
      type:'view-unavailable',view:'side',phase:phase.name,time:timing.time,hint:'Бічний ракурс цієї фази не оцінено.',
    }]));
  }
  state.phaseResults.push(frontal);
  state.phaseStarted=now; state.samples=[sample]; state.phase++;
  if (state.phase < phases.length) return state;
  const repeat = state.repeats.length+1;
  const errors = state.phaseResults.flatMap(p=>p.errors.map(error=>({...error,repeat})));
  const reliable = state.phaseResults.every(p=>p.reliable);
  state.hints=errors; state.phase=0; state.phaseResults=[];
  if (state.stage === 'trial') {
    state.trial={reliable,errors};
    state.stage='practice'; state.started=now;
    return state;
  }
  state.repeats.push({reliable,correct:reliable&&errors.every(e=>e.type==='view-unavailable'),errors});
  const total = state.repeats.filter(r=>r.correct).length;
  const mistakes = state.repeats.flatMap(r=>r.errors).filter(e=>!['visibility','view-unavailable'].includes(e.type)).length;
  if (total>=exercise.repetitions || mistakes>=exercise.errorLimit || state.repeats.length>=100)
    finishExercise(state,exercise,total>=exercise.repetitions?'completed':'error-limit');
  return state;
}
export function liveReport(state,plan) {
  return [...state.results,...plan.exercises.slice(state.index).map((exercise,offset)=>
    ({...summarize(exercise,offset===0 ? state.repeats : [],offset===0 && state.started ? 'interrupted' : 'not-started'),
      trial:offset===0 ? state.trial || null : null}))];
}
