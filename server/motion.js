import { fail, integer, number, requiredText } from './service.js';
import { exerciseTempos } from './exercise-tempo.js';

export const metrics = {
  leftKnee:['left_hip','left_knee','left_ankle'],
  rightKnee:['right_hip','right_knee','right_ankle'],
  leftElbow:['left_shoulder','left_elbow','left_wrist'],
  rightElbow:['right_shoulder','right_elbow','right_wrist'],
  leftHip:['left_shoulder','left_hip','left_knee'],
  rightHip:['right_shoulder','right_hip','right_knee'],
  leftShoulder:['left_hip','left_shoulder','left_elbow'],
  rightShoulder:['right_hip','right_shoulder','right_elbow'],
  upperSpine:['spine_02','spine_05','neck_03'],
  lowerSpine:['hip','spine_02','spine_05'],
};
function angle(points,joints) {
  const [a,b,c] = joints.map(joint => points?.[joint]);
  if (![a,b,c].every(p => Array.isArray(p) && p.length === a?.length && [2,3].includes(p.length) && p.every(Number.isFinite))) return;
  const u = a.map((x,i) => x-b[i]), v = c.map((x,i) => x-b[i]);
  const length = Math.hypot(...u)*Math.hypot(...v);
  if (length < 1e-8) return;
  const cos = u.reduce((sum,x,i) => sum+x*v[i],0)/length;
  return Math.acos(Math.max(-1,Math.min(1,cos)))*180/Math.PI;
}
export function features(points,rules=[]) {
  const found = {};
  const custom=rules.filter(rule=>rule.joints).map(rule=>[rule.metric,rule.joints]);
  for (const [name,joints] of [...Object.entries(metrics),...custom]) {
    const value=angle(points,joints);
    if (value!==undefined) found[name]=value;
  }
  return found;
}
export function phases(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 12) fail(400,'Додайте від 2 до 12 послідовних фаз.');
  let previous = 0;
  return value.map(item => {
    const name = requiredText(item.name,80);
    const start = number(item.start,0,600), end = number(item.end,0,600);
    if (end-start < .4 || Math.abs(start-previous) > .05) fail(400,'Фази мають іти підряд від 0 с і тривати щонайменше 0,4 с.');
    previous = end;
    const criteria = item.criteria;
    if (!Array.isArray(criteria) || !criteria.length || criteria.length > 10) fail(400,'Додайте критерії для кожної фази.');
    const seen = new Set();
    return {name,start,end,criteria:criteria.map(rule => {
      if (!Object.hasOwn(metrics,rule.metric) || seen.has(rule.metric)) fail(400,'Виберіть різні відомі кути.');
      seen.add(rule.metric);
      return {metric:rule.metric,tolerance:number(rule.tolerance,3,90),hint:requiredText(rule.hint,180)};
    })};
  });
}
export function exerciseTempo(value = 'normal') {
  if (!Object.hasOwn(exerciseTempos,value)) fail(400,'Оберіть один із п’яти темпів.');
  return value;
}
export function exerciseInstruction(value, required = false) {
  return !required && (value === undefined || (typeof value === 'string' && !value.trim())) ? '' : requiredText(value,2000);
}
export function exerciseDetails(body, {requireInstruction = true} = {}) {
  return {name:requiredText(body.name), instruction:exerciseInstruction(body.instruction,requireInstruction),
    repetitions:integer(body.repetitions,1,30),
    ...(body.timeLimit===undefined?{}:{timeLimit:integer(body.timeLimit,5,900)}),
    errorLimit:integer(body.errorLimit,1,100),
    tempo:exerciseTempo(body.tempo), tempoTolerance:number(body.tempoTolerance ?? 35,10,100)};
}
export function exerciseSettings(body) { return {...exerciseDetails(body),phases:phases(body.phases)}; }
const median = (values) => {
  const sorted = [...values].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
};
export function makeReference(settings, samples, dimension) {
  return {...settings,dimension,phases:settings.phases.map(phase => {
    const selected = samples.filter(sample => sample.time >= phase.start && sample.time < phase.end);
    const observed = selected.map(sample => sample.features);
    const criteria = phase.criteria.map(rule => {
      const values = observed.map(f => f[rule.metric]).filter(Number.isFinite);
      if (values.length < 2 || values.length < observed.length*.6) fail(422,`Недостатньо видимих точок для фази «${phase.name}» (${rule.metric}). Перевірте ракурс або розмітку.`);
      return {...rule,target:Math.round(median(values)*10)/10};
    });
    return {...phase,criteria};
  })};
}
export function comparePhase(phase, samples, {tempoTolerance, observedDuration, time, durationFactor=1}) {
  const errors = [];
  const reliable = samples.filter(sample => phase.criteria.every(rule => Number.isFinite(sample.features[rule.metric])));
  if (reliable.length < 2 || reliable.length < samples.length*.6) {
    return {reliable:false, errors:[{type:'visibility',phase:phase.name,time,hint:'Станьте повністю в кадр і перевірте ракурс.'}]};
  }
  for (const rule of phase.criteria) {
    const actual = median(reliable.map(sample => sample.features[rule.metric]));
    const delta = Math.round((actual-rule.target)*10)/10;
    if (Math.abs(delta) > rule.tolerance) errors.push({type:'angle',phase:phase.name,metric:rule.metric,time,delta,hint:rule.hint});
  }
  const targetDuration = (phase.end-phase.start)*durationFactor;
  if (Math.abs(observedDuration-targetDuration)/targetDuration*100 > tempoTolerance)
    errors.push({type:'tempo',phase:phase.name,time,hint:'Дотримуйтеся темпу еталонної фази.'});
  return {reliable:true,errors};
}
