import { holdSeconds, measureHold, updateHold } from './static-exercise.js';
import { features } from './motion.js';
import { fail, integer, number } from './service.js';
import { isMovementStage, stageTempoDuration } from './exercise-tempo.js';
import { makeStageTarget, mirrorBodyWords, poseEvidence, projectStageTarget } from './reference-options.js';
import { criterionJoints, requiredCriteria } from './training.js';
import { jointAccommodation, withoutAbsentPoints } from './limb-accommodations.js';
import { defaultHintAttemptLimit } from './complex-sequence.js';
import { addReliabilityFrame, resultReliability, trackReliabilityFrame } from './result-reliability.js';
import { offlineExerciseViews } from './offline-views.js';

export const viewNames=['front','side'];
const viewLabels={front:'фронтальний ракурс',side:'бічний ракурс'};
const visibilityHold=5000;
const frameGap=5000;
const correctionBand=1.6;
export const viewPhases=(exercise,view)=>
  exercise.views?.[view]?.phases || (view===0?(exercise.dimension===2?exercise.phases:exercise.planarPhases):exercise.sidePlanarPhases);

export function referenceEvidence(exercise,phaseName,view,evidence) {
  if (!evidence?.points||!exercise) return evidence;
  const index=view==='side'?1:0;
  const phase=viewPhases(exercise,index)?.find(item=>item?.name===phaseName);
  const frame=withoutAbsentPoints(exercise.views?.[index]?.frames?.[phase?.frame],exercise.accommodations);
  const points=withoutAbsentPoints(evidence.points,exercise.accommodations);
  const target=withoutAbsentPoints(evidence.target,exercise.accommodations);
  const reference=frame&&projectStageTarget(makeStageTarget(frame,Object.keys(frame)),points);
  return {...evidence,points,...(target?{target}:{}),...(reference?{reference:reference.points}:{})};
}

const tempoTime=new Intl.NumberFormat('uk',{maximumFractionDigits:1});
function assessStageTempo(exercise,phase,seconds) {
  const expected=stageTempoDuration(phase,exercise.tempo);
  if (!(expected>0&&seconds>0)) return {score:null};
  const tolerance=exercise.tempoTolerance??35;
  if (Math.abs(seconds-expected)<=expected*tolerance/100+1e-6) return {score:100};
  const direction=seconds<expected?'Занадто швидко':'Занадто повільно';
  return {score:Math.round(100*Math.min(seconds/expected,expected/seconds)),error:{
    type:'tempo',actualDuration:seconds,expectedDuration:expected,tolerance,
    hint:`${direction}. Тривалість ${tempoTime.format(seconds)} с, ціль ${tempoTime.format(expected)} с, допуск ±${tolerance}%.`,
  }};
}

function stageNotes(track,index) {
  const from=track?.phases?.[index-1]?.frame??-1,end=track?.phases?.[index]?.frame;
  return track?.accents?.filter(note=>note.joints.length&&(note.scope==='interval'?
    note.frame<end&&note.endFrame>from:note.frame>from&&note.frame<=end))??[];
}

const hasAccents=track=>track?.accents?.some(note=>note.joints.length);
const authored=exercise=>exercise.views?.some(hasAccents);
function livePhase(exercise,view,index) {
  if (authored(exercise)&&!stageNotes(exercise.views[view],index).some(note=>
    note.joints.some(joint=>jointAccommodation(joint,exercise.accommodations)!=='absent'))) return null;
  return viewPhases(exercise,view)?.[index];
}
export function liveViews(exercise) {
  if (authored(exercise)) return viewNames.filter((_,view)=>exercise.views[view]?.accents?.some(note=>
    note.joints.some(joint=>jointAccommodation(joint,exercise.accommodations)!=='absent')));
  return viewNames.filter((_,view)=>(view===0||!exercise.views?.[view]?.frames?.length)&&viewPhases(exercise,view)?.some((phase,index)=>
    phase&&(!exercise.accommodations||stageTarget(exercise,view,index)||requiredCriteria(phase,exercise.accommodations).length)));
}

function stageTarget(exercise,view,index,starting=false) {
  const track=exercise.views?.[view],phase=viewPhases(exercise,view)?.[index];
  const joints=stageNotes(track,index).flatMap(note=>note.joints);
  const frame=withoutAbsentPoints(track?.frames?.[starting?(track.phases?.[index-1]?.frame??0):phase?.frame],exercise.accommodations);
  const selected=joints.length?joints:(phase?.criteria.flatMap(criterionJoints)??[]);
  const target=makeStageTarget(frame,[...new Set(selected)]);
  if (!target) return null;
  const values=starting?features(frame,phase.criteria):null;
  const angleRules=phase.criteria.filter(rule=>rule.joints?.length===3&&rule.joints.every(joint=>frame[joint])&&
    (!starting||Number.isFinite(values[rule.metric])));
  return {...target,angles:angleRules.map(rule=>({
    ...makeStageTarget(frame,rule.joints),metric:rule.metric,joints:rule.joints,tolerance:rule.tolerance,target:starting?values[rule.metric]:rule.target,
    optional:rule.joints.some(joint=>jointAccommodation(joint,exercise.accommodations)==='optional'),
  })),optionalJoints:Object.keys(target.offsets).filter(joint=>jointAccommodation(joint,exercise.accommodations)==='optional')};
}

const checkedAngles=(phase,target,accommodations,starting)=>starting?
  (target?.angles??[]).filter(rule=>!rule.optional):
  requiredCriteria(phase,accommodations).filter(rule=>!target||rule.joints);
const requiredJoints=target=>Object.keys(target?.offsets??{}).filter(joint=>!target.optionalJoints?.includes(joint));
function evaluationJoints(exercise,view,index,phase,target) {
  return [...new Set([...requiredJoints(target),...checkedAngles(phase,target,exercise.accommodations).flatMap(criterionJoints),
    ...stageNotes(exercise.views?.[view],index).flatMap(note=>note.joints)])]
    .filter(joint=>!jointAccommodation(joint,exercise.accommodations));
}
const startPose=(exercise,view)=>exercise.views?.[view]?.frames?.[0];
export function addLegacyReliability(stats,exercise,index,dimension,poses,evidence,{checkPerspective=true}={}) {
  if (!Array.isArray(evidence)) return;
  evidence.forEach((sample,view)=>{
    const phase=dimension===3?exercise.phases?.[index]:viewPhases(exercise,view)?.[index];
    if (!phase) return;
    const joints=requiredCriteria(phase,exercise.accommodations).flatMap(criterionJoints);
    addReliabilityFrame(stats,viewNames[view],[...new Set(joints)],poses[view],sample,
      checkPerspective?startPose(exercise,view):undefined);
  });
}

export function legacyOfflineReliability(exercise,index,fragments,result) {
  const stats={};
  for (const mark of fragments.filter(mark=>mark.exercise===index)) {
    mark.phases.forEach(({start,end},stage)=>{
      for (const sample of result.samples.filter(({time})=>time>=start&&time<end)) {
        addLegacyReliability(stats,exercise,stage,result.dimension,sample.poses??[sample.points],sample.frameEvidence);
      }
    });
  }
  return Object.keys(stats).length?resultReliability(stats):undefined;
}
function requiredStage(phase,target,accommodations,starting=false) {
  return requiredJoints(target).length>0||checkedAngles(phase,target,accommodations,starting).length>0;
}
export function requiredLiveViews(exercise,views=liveViews(exercise)) {
  if (!exercise.accommodations) return views;
  return views.filter(name=>{
    const view=viewNames.indexOf(name);
    return viewPhases(exercise,view)?.some((_,index)=>{
      const phase=livePhase(exercise,view,index);
      return phase&&requiredStage(phase,stageTarget(exercise,view,index),exercise.accommodations);
    });
  });
}
const detected=point=>Array.isArray(point)&&point.length>=2&&Number.isFinite(point[0])&&Number.isFinite(point[1]);

function sampleAngles(phase,points,target,starting=false,accommodations) {
  if (!points) return null;
  points=withoutAbsentPoints(points,accommodations);
  const values=features(points,phase.criteria);
  const projected=projectStageTarget(target,points);
  const keys=requiredJoints(target);
  if (keys.length&&!projected) return null;
  const offsets=keys.map(joint=>{
    const [x,y]=projected.points[joint];
    const dx=x-points[joint]?.[0],dy=y-points[joint]?.[1];
    return {joint,dx,dy,distance:Math.hypot(dx,dy)/projected.radius};
  });
  const anglesToCheck=checkedAngles(phase,target,accommodations,starting);
  if (starting&&!target) return null;
  const deviations=anglesToCheck.map(rule=>{
    const delta=values[rule.metric]-rule.target;
    return {joint:criterionJoints(rule)[1],delta,distance:Math.abs(delta)/rule.tolerance};
  });
  const distance=Math.max(0,...offsets.map(offset=>offset.distance),...deviations.map(item=>item.distance));
  if (!Number.isFinite(distance)) return null;
  const analyzedRules=requiredCriteria(phase,accommodations);
  const angles=analyzedRules.flatMap(rule=>{
    const measured=values[rule.metric],delta=Math.abs(measured-rule.target);
    return rule.joints?.length===3&&delta>rule.tolerance?[{joint:rule.joints[1],target:rule.target,measured,tolerance:rule.tolerance}]:[];
  });
  const limbs=analyzedRules.flatMap(rule=>{
    const joint=rule.joints?.[1];
    if (!/^(left|right)_(elbow|knee)$/.test(joint??'')||!Number.isFinite(values[rule.metric])) return [];
    return [{joint,bend:180-values[rule.metric],referenceBend:180-rule.target}];
  });
  const offset=offsets.reduce((worst,item)=>!worst||item.distance>worst.distance?item:worst,null);
  const angleCorrection=deviations.reduce((worst,item)=>!worst||item.distance>worst.distance?item:worst,null);
  const expected=projected?Object.fromEntries(keys.map(joint=>[joint,projected.points[joint]])):undefined;
  return {distance,offset,angleCorrection,angles,limbs,evidence:poseEvidence(points,expected)};
}
function stageWindows(exercise,view) {
  const phases=viewPhases(exercise,view).filter(Boolean);
  const duration=exercise.views?.[view]?.duration??phases.at(-1).end;
  return phases.map(phase=>({...phase,fraction:phase.end/duration}));
}
function attemptState() { return {failed:0,good:0,seen:false,status:'active'}; }
function announce(state,text,warning=false,priority=false) {
  state.noticeSequence=(state.noticeSequence||0)+1;
  (state.stageNotices??=[]).push({id:state.noticeSequence,text,warning,priority});
  if (state.stageNotices.length>160) state.stageNotices.shift();
}
function beginStage(active,now) {
  active.started=now;
  active.hold={};
  active.holdReadings={};
  active.awaitingCue=Boolean(active.guided);
  active.attempts=active.views.map(attemptState);
  active.visibility=[];
  active.pause=null;
  active.restartAtStart=false;
  active.stageFailures=0;
  active.failureRecorded=false;
  active.nextHelpAt=null;
  active.helpId=null;
}

function resetTrackingAttempt(attempt) {
  return {...attemptState(),failed:attempt.failed,correctionGiven:attempt.correctionGiven,
    inFailureZone:attempt.inFailureZone,failureDistance:attempt.failureDistance};
}

function watchVisibility(state,exercise,now,view,points) {
  const active=state.keyStages;
  const readings=active.visibility??=[];
  const unavailable=[];
  const visibleSince=[];
  active.views.forEach((name,i)=>{
    const viewIndex=viewNames.indexOf(name);
    const phase=livePhase(exercise,viewIndex,active.index);
    if (!phase) return;
    const target=stageTarget(exercise,viewIndex,active.index);
    if (!requiredStage(phase,target,exercise.accommodations)) return;
    const prior=readings[i];
    const expired=now-(prior?.at??active.started)>frameGap;
    if (view===name) {
      const required=new Set([...requiredJoints(target),...checkedAngles(phase,target,exercise.accommodations).flatMap(criterionJoints)]);
      const missing=[...required].filter(joint=>!detected(points?.[joint]));
      const framed=!requiredJoints(target).length||Boolean(projectStageTarget(target,withoutAbsentPoints(points,exercise.accommodations)));
      const valid=!missing.length&&framed&&Boolean(points);
      if (!valid||expired) {active.attempts[i].nearSince=null;active.attempts[i].good=0;}
      readings[i]={at:now,missing,valid,missingSince:valid?null:prior?.missingSince??now,since:valid?
        (prior?.valid&&!expired?prior.since:now):null};
    }
    const reading=readings[i];
    if (expired&&(!active.pause||view!==name)) unavailable.push({view:name,missing:[],stream:true});
    else if (reading&&!reading.valid&&(active.pause||now-reading.missingSince>=visibilityHold))
      unavailable.push({view:name,missing:reading.missing});
    else if (reading&&!reading.valid) return;
    else if (reading) visibleSince.push(reading.since);
    else if (active.pause) unavailable.push({view:name,missing:[],stream:true});
  });
  if (unavailable.length) {
    if (!active.pause) {
      const instructions=unavailable.map(item=>{
        if (item.stream) return 'Перевірте з’єднання. '+viewLabels[item.view]+'.';
        const joints=[...new Set(item.missing.map(cueJointName).filter(Boolean))].slice(0,3);
        return joints.length?'Покажіть у кадрі '+joints.join(', ')+'.':'Покажіть тулуб повністю.';
      });
      announce(state,'Пауза. '+[...new Set(instructions)].join(' '),true,true);
    }
    active.pause={unavailable,resumeAt:null};
    return true;
  }
  if (!active.pause) return false;
  // A poll can detect a lost feed. Only a fresh pose can confirm recovery.
  const resumeAt=active.pause.resumeAt??now+visibilityHold;
  if (!view||now<resumeAt||now-Math.max(...visibleSince)<visibilityHold) {
    active.pause={unavailable:[],resumeAt:Math.max(resumeAt,Math.max(...visibleSince)+visibilityHold)};
    return true;
  }
  active.attempts=active.attempts.map(resetTrackingAttempt);
  active.started=now;
  active.pause=null;
  active.restartAtStart=active.views.some(name=>stageTarget(exercise,viewNames.indexOf(name),active.index,true));
  announce(state,'Поверніться у вихідне положення етапу.',false,true);
  return true;
}
export function startStages(state,exercise,now=Date.now(),guided=false) {
  if (state.stage!=='demo') fail(409,'Цю вправу вже розпочато.');
  const required=liveViews(exercise);
  const views=state.activeViews?required.filter(view=>state.activeViews.includes(view)):required;
  if (!viewPhases(exercise,0)?.length) fail(409,'Потрібен 2D-еталон для цієї вправи.');
  const active={views,index:0,steps:[],repeats:[],started:now,attempts:[],errors:[],helpHistory:[],guided};
  beginStage(active,now);
  return {...state,stage:'practice',phase:0,keyStages:active,restUntil:null};
}
function total(exercise,repeats,status,views) {
  const count=(rows,key)=>rows.filter(row=>row[key]).length;
  const tempoApplicable=views.some(view=>{
    const index=viewNames.indexOf(view);
    return viewPhases(exercise,index)?.some((phase,stage)=>phase&&isMovementStage(exercise,index,stage));
  });
  return {name:exercise.name,exercise:exercise.id,...(exercise.entryId?{entryId:exercise.entryId}:{}),status,target:exercise.repetitions,counted:count(repeats,'reliable'),
    correct:count(repeats,'correct'),attempted:repeats.length,unreliable:repeats.length-count(repeats,'reliable'),tempoApplicable,
    errors:repeats.flatMap(row=>row.errors),stages:repeats.flatMap(row=>row.stages||[]),views:views.map((view,index)=>({
      view,correct:repeats.filter(row=>row.views[index]?.correct).length,
      counted:repeats.filter(row=>row.views[index]?.reliable).length,
      attempted:repeats.filter(row=>row.views[index]&&row.views[index].assessed!==false).length,
    }))};
}
export function exerciseQuality(stages,errors) {
  const measurements=stages.flatMap(stage=>(stage.views??[stage]).map(view=>view.distance)).filter(Number.isFinite);
  if (!measurements.length) return null;
  const deviation=measurements.reduce((sum,value)=>sum+Math.min(2,value),0)/measurements.length;
  const corrections=errors.reduce((sum,error)=>sum+(error.type==='stage'?(error.count??1):0),0);
  return Math.round(100*(.65*(1-deviation/2)+.35*measurements.length/(measurements.length+corrections)));
}

const meanScore=values=>values.length?Math.round(values.reduce((sum,value)=>sum+value,0)/values.length):null;

export function reportAssessment(exercises,{missingAsZero=false}={}) {
  const scored=exercises.filter(exercise=>exercise.status!=='unscored');
  const attempted=scored.reduce((total,exercise)=>total+(exercise.attempted??0),0);
  const correct=scored.reduce((total,exercise)=>total+(exercise.correct??0),0);
  const fallback=missingAsZero||(scored.length>0&&scored.every(exercise=>exercise.status==='skipped-by-patient'))?0:null;
  const execution=attempted?Math.round(100*correct/attempted):fallback;
  const quality=meanScore(scored.map(exercise=>exerciseQuality(exercise.stages??[],exercise.errors??[])).filter(Number.isFinite))??fallback;
  const hasTempo=scored.length===0||scored.some(exercise=>exercise.tempoApplicable!==false);
  const tempo=hasTempo?meanScore(scored.flatMap(exercise=>(exercise.stages??[]).flatMap(stage=>
    Number.isFinite(stage.tempoScore)?[stage.tempoScore]:(stage.views??[]).map(view=>view.tempoScore))).filter(Number.isFinite))??fallback:null;
  const components=hasTempo?[execution,quality,tempo]:[execution,quality];
  return {execution,quality,tempo,overall:components.every(Number.isFinite)?meanScore(components):null};
}

function cueJointName(joint='') {
  const parts={shoulder:'плече',elbow:'лікоть',wrist:'зап’ястя',knee:'коліно',ankle:'щиколотку',hip:'стегно',heel:'п’яту',foot:'стопу'};
  const [side,part]=joint.split('_');
  if (joint==='hip') return 'таз';
  if (joint.startsWith('neck')) return 'шию';
  if (joint.startsWith('spine')) return {spine_01:'нижню частину спини',spine_02:'нижню частину спини',
    spine_03:'середину спини',spine_04:'верхню частину спини',spine_05:'верхню частину спини'}[joint]??'спину';
  if (!parts[part]) return null;
  const ending=part==='elbow'?'ий':['ankle','heel','foot'].includes(part)?'у':'е';
  return mirrorBodyWords((side==='left'?'лів':'прав')+ending+' '+parts[part]);
}
function correctionHint(sample,phase) {
  const angle=sample.angleCorrection;
  const joint=angle&&cueJointName(angle.joint);
  if (joint&&angle.distance>1&&angle.distance>=(sample.offset?.distance??0))
    return `${angle.delta>0?'Зігніть':'Розігніть'} ${joint} трохи більше, до положення з прикладу.`;
  if (sample.offset?.distance>1) {
    const {joint,dx,dy}=sample.offset, label=cueJointName(joint);
    if (label) return Math.abs(dy)>=Math.abs(dx)?
      `${dy<0?'Підніміть':'Опустіть'} ${label} трохи ${dy<0?'вище':'нижче'}, щоб позначка ввійшла в коло.`:
      `Змістіть ${label} трохи ${dx<0?'ліворуч':'праворуч'} на екрані, до центру кола.`;
  }
  return phase.criteria[0]?.hint?mirrorBodyWords(phase.criteria[0].hint):'Сумістіть позначену точку з центром кола на камері.';
}
function finish(state,exercise,status) {
  const active=state.keyStages;
  state.results.push(status==='skipped-by-patient'?partialStageReport(active,exercise,status):stageReport(active,exercise,status));
  state.index++; state.stage='demo'; state.phase=0; delete state.keyStages;
}
function stageReport(active,exercise,status) {
  return {...total(exercise,active.repeats,status,active.views),unassessedViews:liveViews(exercise).filter(view=>!active.views.includes(view)),helpHistory:active.helpHistory??[],
    ...(active.reliability?{reliability:resultReliability(active.reliability,requiredLiveViews(exercise,active.views))}:{})};
}
function recordedViews(active,includeFailures=false,exercise) {
  return active.attempts.map((attempt,i)=>({view:active.views[i],status:attempt.status,attempts:attempt.failed+1,seen:attempt.seen,
    holdSeconds:holdSeconds(exercise,viewPhases(exercise,viewNames.indexOf(active.views[i]))?.[active.index])?(attempt.holdSeconds??active.hold?.longest??0):undefined,requiredHoldSeconds:holdSeconds(exercise,viewPhases(exercise,viewNames.indexOf(active.views[i]))?.[active.index])||undefined,tempoScore:attempt.tempoScore,distance:attempt.holdSamples?attempt.holdDistance/attempt.holdSamples:attempt.bestStage?.distance??(includeFailures?attempt.failureDistance:undefined),
    evidence:attempt.bestStage?.evidence, ...(attempt.bestStage?.limbs.length?{limbs:attempt.bestStage.limbs}:{})}));
}
function completeStep(state,exercise,now) {
  const active=state.keyStages;
  const phase=viewPhases(exercise,0)[active.index];
  const views=recordedViews(active,false,exercise);
  const evaluated=views.some(view=>view.status==='passed');
  if (evaluated) for (const event of active.helpHistory??[]) {
    if (event.stageIndex===active.index&&event.repeat===active.repeats.length+1) event.passed=true;
  }
  if (evaluated&&!active.repeats.length) announce(state,'Етап виконано.');
  active.steps.push({name:phase.name,status:evaluated?'passed':'ignored',repeat:active.repeats.length+1,views});
  active.index++; state.phase=active.index;
  if (active.index<viewPhases(exercise,0).length) { beginStage(active,now); return; }
  if (active.steps.every(step=>step.status==='ignored')) {finish(state,exercise,'unscored');return;}
  const seen=active.steps.every(step=>step.views.every(view=>view.seen||view.status==='ignored'));
  const correct=active.steps.every(step=>step.status!=='failed');
  active.repeats.push({reliable:seen,correct,errors:active.errors,stages:active.steps,views:active.views.map((_,index)=>{
    const assessed=active.steps.map(step=>step.views[index]).filter(view=>view.status!=='ignored');
    return {assessed:assessed.length>0,correct:assessed.length>0&&assessed.every(view=>view.status==='passed'),
      reliable:assessed.length>0&&assessed.every(view=>view.seen)};
  })});
  const passedCount=active.repeats.filter(repeat=>repeat.correct).length;
  if (passedCount>=exercise.repetitions) { finish(state,exercise,'completed'); return; }
  active.index=0; state.phase=0; active.steps=[]; active.errors=[];
  beginStage(active,now);
}
export function advanceStages(state,exercise,now,view,points,capturedAt=now,evidence) {
  const active=state.keyStages;
  if (active.helpId||active.awaitingCue||now<active.started||view&&capturedAt<active.started) return;
  const attemptIndex=active.views.indexOf(view);
  if (evidence&&active.attempts[attemptIndex]?.status==='active') {
    const index=viewNames.indexOf(view),phase=livePhase(exercise,index,active.index);
    if (phase) {
      const target=stageTarget(exercise,index,active.index);
      const joints=evaluationJoints(exercise,index,active.index,phase,target);
      addReliabilityFrame(active.reliability??={},view,joints,points,evidence,startPose(exercise,index));
    }
  }
  if (watchVisibility(state,exercise,now,view,points)) {active.hold={};active.holdReadings={};return;}
  active.attempts.forEach((attempt,i)=>{
    if (attempt.status!=='active'&&!holdSeconds(exercise,livePhase(exercise,viewNames.indexOf(active.views[i]),active.index))) return;
    const viewIndex=viewNames.indexOf(active.views[i]);
    const phase=livePhase(exercise,viewIndex,active.index);
    if (!phase) {attempt.status='ignored';return;}
    const target=stageTarget(exercise,viewIndex,active.index,active.restartAtStart);
    if (active.restartAtStart&&!target) {attempt.status='ignored';return;}
    if (!requiredStage(phase,target,exercise.accommodations,active.restartAtStart)) {
      if (!target||now-active.started>=1200) attempt.status='ignored';
      return;
    }
    const relevant=view===active.views[i]&&points&&active.visibility?.[i]?.valid!==false;
    if (!relevant) return;
    const sample=sampleAngles(phase,points,target,active.restartAtStart,exercise.accommodations);
    const error=sample?.distance??Number.NaN;
    const near=error>1&&error<=correctionBand;
    if (!active.restartAtStart) {
      if (near) {attempt.inFailureZone=true;attempt.nearSince??=now;}
      else {
        attempt.nearSince=null;
        if (error>correctionBand||error<=.85) {
          attempt.inFailureZone=false;attempt.correctionGiven=false;
          if (active.attempts.every(item=>!item.inFailureZone)) active.failureRecorded=false;
        }
      }
    }
    if (!active.restartAtStart&&near&&!attempt.correctionGiven&&now-attempt.nearSince>=600) {
      const hint=correctionHint(sample,phase);
      const failure={type:'stage',phase:phase.name,stageIndex:active.index,view:active.views[i],repeat:active.repeats.length+1,
        attempt:attempt.failed+1,count:attempt.failed+1,hint,evidence:sample.evidence,...(sample.angles.length?{angles:sample.angles}:{})};
      const prior=active.errors.findIndex(item=>item.type==='stage'&&item.stageIndex===active.index&&item.view===active.views[i]);
      if (prior===-1) active.errors.push(failure);
      else active.errors[prior]=failure;
      attempt.failed++;
      attempt.correctionGiven=true;
      attempt.failureDistance=Math.min(attempt.failureDistance??Infinity,error);
      if (!active.failureRecorded) {
        active.failureRecorded=true;
        active.stageFailures=(active.stageFailures??0)+1;
        const threshold=exercise.hintAttemptLimit??defaultHintAttemptLimit;
        if (active.stageFailures>=(active.nextHelpAt??threshold)) {
          const history=active.helpHistory??=[];
          const id=history.length+1;
          history.push({id,stageIndex:active.index,stage:viewPhases(exercise,0)[active.index].name,
            repeat:active.repeats.length+1,failures:active.stageFailures,threshold,choices:[],passed:false});
          active.helpId=id;
          announce(state,'Спробуйте ще раз, перегляньте приклад або пропустіть вправу.',false,true);
        }
      }
      if (!active.helpId) announce(state,hint,true);
    }
    attempt.seen ||= Number.isFinite(error);
    attempt.good=error<=1?attempt.good+1:0;
    const duration=active.restartAtStart?0:holdSeconds(exercise,phase);
    if (duration) {
      if(Number.isFinite(error)) {attempt.holdDistance=(attempt.holdDistance??0)+error;attempt.holdSamples=(attempt.holdSamples??0)+1;}
      active.holdReadings??={};
      active.holdReadings[view]={time:now/1000,valid:error<=1};
      const needed=active.views.filter(name=>livePhase(exercise,viewNames.indexOf(name),active.index));
      const valid=needed.every(name=>active.holdReadings[name]?.valid&&now/1000-active.holdReadings[name].time<=1);
      updateHold(active.hold??={},now/1000,valid);
      attempt.bestStage=sample;
      if ((active.hold.current??0)<duration) return;
      for (const item of active.attempts) if (item.status!=='ignored') {item.status='passed';item.holdSeconds=active.hold.current;}
    }
    if (duration||attempt.good>=2) {
      attempt.status='passed';attempt.bestStage=sample;
      if (!active.restartAtStart) {
        attempt.inFailureZone=false;
        if (active.attempts.every(item=>!item.inFailureZone)) active.failureRecorded=false;
      }
      if (!active.restartAtStart&&isMovementStage(exercise,viewIndex,active.index)) {
        const tempo=assessStageTempo(exercise,phase,(capturedAt-active.started)/1000);
        attempt.tempoScore=tempo.score;
        if (tempo.error) active.errors.push({...tempo.error,phase:phase.name,stageIndex:active.index,view:active.views[i],
          repeat:active.repeats.length+1});
      }
    }
  });
  if (active.attempts.every(attempt=>attempt.status!=='active')) {
    if (active.restartAtStart) {
      active.attempts=active.attempts.map(resetTrackingAttempt);
      active.restartAtStart=false;active.started=now;
    } else completeStep(state,exercise,now);
  }
}
const currentHelp=active=>active.helpId?active.helpHistory[active.helpId-1]:null;
export function resolveStageHelp(state,exercise,id,choice,now) {
  const active=state.keyStages;
  const help=active&&currentHelp(active);
  if (!help||help.id!==id||help.choices.includes(choice)) return false;
  help.choices.push(choice);
  if (choice==='skip') finish(state,exercise,'skipped-by-patient');
  if (choice==='retry') {
    active.helpId=null;
    active.nextHelpAt=help.failures+help.threshold;
    active.started=now;
    active.visibility=[];
    for (const attempt of active.attempts) {
      attempt.nearSince=null;
      attempt.good=0;
    }
  }
  return true;
}
export function stageSnapshot(state,exercise) {
  const active=state.keyStages;
  return active?{steps:active.steps.map(({name,status})=>({name,status})),correct:active.repeats.filter(row=>row.correct).length,
    attempts:active.attempts.map((attempt,i)=>({view:active.views[i],number:attempt.failed+1,status:attempt.status,
      evaluated:exercise?Boolean(livePhase(exercise,viewNames.indexOf(active.views[i]),active.index)):true})),
    targets:exercise?viewNames.map((name,i)=>active.views.includes(name)&&livePhase(exercise,i,active.index)?
      stageTarget(exercise,i,active.index,Boolean(active.pause||active.restartAtStart)):null):[],
    hold:exercise&&holdSeconds(exercise,viewPhases(exercise,0)?.[active.index])?{
      required:holdSeconds(exercise,viewPhases(exercise,0)?.[active.index]),elapsed:active.hold?.current??0,
      valid:Boolean(active.hold?.valid),
    }:null,
    restartAtStart:Boolean(active.restartAtStart),
    evaluated:exercise?active.views.some(name=>{
      const i=viewNames.indexOf(name),phase=livePhase(exercise,i,active.index);
      return phase&&requiredStage(phase,stageTarget(exercise,i,active.index),exercise.accommodations);
    }):true,
    pause:active.pause??null,
    help:currentHelp(active),
    repeat:active.repeats.length+1,awaitingCue:Boolean(active.awaitingCue)}:null;
}
export function interruptedStages(state,exercise) {
  return partialStageReport(state.keyStages,exercise,'interrupted');
}
function partialStageReport(active,exercise,status) {
  const report=stageReport(active,exercise,status);
  const phase=viewPhases(exercise,0)?.[active.index];
  const stages=[...report.stages,...active.steps];
  const skipped=status==='skipped-by-patient';
  if (phase&&active.attempts.some(attempt=>attempt.bestStage||skipped&&Number.isFinite(attempt.failureDistance)))
    stages.push({name:phase.name,status,repeat:active.repeats.length+1,views:recordedViews(active,skipped,exercise)});
  return {...report,stages,errors:[...report.errors,...active.errors]};
}

export function validateViewFragments(views,plan,indices=views?.map?.((_,index)=>index)) {
  if (!Array.isArray(views)||views.length<1||views.length>2) fail(400,'Позначте повтори на кожному доданому відео.');
  if (!Array.isArray(indices)||indices.length!==views.length||new Set(indices).size!==indices.length||indices.some(index=>![0,1].includes(index)))
    fail(400,'Укажіть ракурс кожного запису.');
  return views.map((marks,track)=>{
    const index=indices[track];
    if (!Array.isArray(marks)||!marks.length||marks.length>360) fail(400,'На кожному відео позначте від 1 до 360 повторів.');
    let previous=0;
    return marks.map(mark=>{
      const exercise=integer(mark.exercise,0,plan.exercises.length-1);
      if (!viewPhases(plan.exercises[exercise],index)?.some(Boolean)) fail(400,'Для вибраної вправи немає еталона цього ракурсу.');
      const start=number(mark.start,0,3600),end=number(mark.end,0,3600);
      if (start<previous||end-start<.6) fail(400,'Повтори на відео мають іти по черзі та тривати щонайменше 0,6 с.');
      previous=end;
      const cuts=mark.cuts;
      if (plan.exercises[exercise].exerciseType==='static'&&viewPhases(plan.exercises[exercise],index).length>1&&!cuts)
        fail(400,'Позначте межі кожного статичного утримання вручну.');
      if (cuts!==undefined) {
        const phases=stageWindows(plan.exercises[exercise],index);
        if (!Array.isArray(cuts)||cuts.length!==phases.length-1||
            cuts.some((cut,i)=>!Number.isFinite(cut)||cut<=(i?cuts[i-1]:start)||cut>=end))
          fail(400,'Межі етапів мають іти послідовно всередині повтору.');
      }
      return {exercise,start,end,...(cuts?{cuts}:{})};
    });
  });
}
export function viewReport(plan,fragments,result,trackViews=result.views.map((_,index)=>index)) {
  return plan.exercises.map((exercise,index)=>{
    const needed=offlineExerciseViews(exercise);
    const indices=trackViews.filter((view,track)=>needed.includes(view)||fragments[track].some(mark=>mark.exercise===index));
    const stats={};
    const expected=needed.filter(view=>trackViews.includes(view)).map(view=>viewNames[view]);
    let hasEvidence=false;
    const views=indices.map(view=>{
      const trackIndex=trackViews.indexOf(view),track=result.views[trackIndex],name=viewNames[view];
      const marks=fragments[trackIndex].filter(mark=>mark.exercise===index);
      if (expected.includes(name)&&marks.length) {
        const first=marks[0];
        const initialEnd=first.cuts?.[0]??Math.min(first.end,first.start+1);
        for (const sample of track.samples.filter(({time})=>time>=first.start&&time<initialEnd).slice(0,8))
          trackReliabilityFrame(stats,name,sample.points,sample.frameEvidence,startPose(exercise,view));
      }
      const windows=stageWindows(exercise,view);
      return marks.map((mark,repeat)=>{
        const errors=[];
        const stages=windows.map((phase,i)=>{
          const target=stageTarget(exercise,view,i);
          const marked=stageNotes(exercise.views?.[view],i);
          if (marked.length&&marked.every(note=>note.joints.every(joint=>jointAccommodation(joint,exercise.accommodations)==='absent'))||
            !requiredStage(phase,target,exercise.accommodations)) return {name:phase.name,status:'ignored',seen:false};
          const previous=i?windows[i-1].fraction:0;
          const start=mark.cuts?(i?mark.cuts[i-1]:mark.start):mark.start+(mark.end-mark.start)*previous;
          const end=mark.cuts?(mark.cuts[i]??mark.end):mark.start+(mark.end-mark.start)*phase.fraction;
          const samples=track.samples.filter(sample=>sample.time>=start&&(holdSeconds(exercise,phase)?sample.time<=end:sample.time<end));
          if (expected.includes(name)&&livePhase(exercise,view,i)) {
            const joints=evaluationJoints(exercise,view,i,phase,target);
            for (const sample of samples) {
              hasEvidence ||= Boolean(sample.frameEvidence);
              addReliabilityFrame(stats,name,joints,sample.points,sample.frameEvidence);
            }
          }
          let best=null,totalDistance=0,measured=0;
          for (const sample of samples) {
            const result=sampleAngles(phase,sample.points,target,false,exercise.accommodations);
            if(result) {totalDistance+=result.distance;measured++;}
            if (result&&(!best||result.distance<best.distance)) best={...result,time:sample.time};
          }
          const requiredHold=holdSeconds(exercise,phase);
          const held=requiredHold?measureHold(samples,sample=>{
            const reading=sampleAngles(phase,sample.points,target,false,exercise.accommodations);
            return Boolean(reading&&reading.distance<=1);
          }):null;
          const skipped=!best||best.distance>1||requiredHold>0&&held+1e-6<requiredHold;
          const tempo=best&&isMovementStage(exercise,view,i)?assessStageTempo(exercise,phase,end-start):{score:null};
          const time=best?.time??samples.at(-1)?.time??mark.start;
          const context={phase:phase.name,time,view:viewNames[view],repeat:repeat+1};
          if (skipped) errors.push({...context,type:'stage',...(best?.angles.length?{angles:best.angles}:{}),
            hint:requiredHold?`Безперервне правильне утримання ${held} с із ${requiredHold} с.`:best?'Положення не збігається з еталоном.':'Точки етапу не видно у кадрі.'});
          if (tempo.error) errors.push({...tempo.error,...context});
          return {name:phase.name,status:skipped?'skipped':'passed',seen:!!best,evidence:best?.evidence,distance:requiredHold&&measured?totalDistance/measured:best?.distance,
            ...(requiredHold?{holdSeconds:held,requiredHoldSeconds:requiredHold}:{}),tempoScore:tempo.score,
            ...(skipped&&best?.angles.length?{angles:best.angles}:{}),...(best?.limbs.length?{limbs:best.limbs}:{}),
            time};
        });
        const assessed=stages.filter(stage=>stage.status!=='ignored');
        return {assessed:assessed.length>0,correct:assessed.length>0&&assessed.every(stage=>stage.status==='passed'),
          reliable:assessed.length>0&&assessed.every(stage=>stage.seen),stages,errors};
      });
    });
    const count=Math.max(0,...views.map(view=>view.length));
    const repeats=Array.from({length:count},(_,repeat)=>{
      const current=views.map(track=>track[repeat]);
      return {views:current,stages:current.flatMap((item,i)=>(item?.stages||[]).map(step=>({...step,view:viewNames[indices[i]],repeat:repeat+1}))),
        correct:current.some(item=>item?.assessed)&&current.every(item=>item&&(item.correct||!item.assessed)),
        reliable:current.some(item=>item?.assessed)&&current.every(item=>item&&(item.reliable||!item.assessed)),
        errors:current.flatMap(item=>item?.errors||[])};
    });
    const assessed=repeats.some(repeat=>repeat.views.some(view=>view?.assessed));
    const report=total(exercise,repeats,count?(assessed?'analyzed':'unscored'):'missing',indices.map(view=>viewNames[view]));
    const unequal=views.length===2&&views[0].length!==views[1].length;
    return {...report,dimension:2,unassessedViews:needed.filter(view=>!trackViews.includes(view)).map(view=>viewNames[view]),...(hasEvidence?{reliability:resultReliability(stats,expected)}:{}),
      ...(unequal?{viewNotice:'Кількість розмічених повторів у ракурсах відрізняється.'}:{})};
  });
}
