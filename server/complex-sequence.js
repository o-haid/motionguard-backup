export const exerciseEntry=exercise=>exercise.entryId??exercise.id;
export const reportEntry=result=>result.entryId??result.exercise;
export const defaultHintAttemptLimit=3;

export function numberedExerciseNames(exercises) {
  const totals=new Map();
  for (const item of exercises) totals.set(item.id,(totals.get(item.id)??0)+1);
  const seen=new Map();
  return new Map(exercises.map(item=>{
    const ordinal=(seen.get(item.id)??0)+1;
    seen.set(item.id,ordinal);
    return [exerciseEntry(item),totals.get(item.id)>1?`${item.name} № ${ordinal}`:item.name];
  }));
}

export function complexSteps(plan) {
  if (plan.steps) return plan.steps;
  return plan.exercises.flatMap((exercise,index)=>[
    ...(index&&plan.restSeconds>0?[{restSeconds:plan.restSeconds,description:''}]:[]),
    {exercise:exercise.id,...(exercise.entryId?{entryId:exercise.entryId}:{})},
  ]);
}

export function restsBefore(plan,exerciseIndex) {
  let index=0;
  return complexSteps(plan).filter(step=>{
    if (step.exercise) {index++;return false;}
    return index===exerciseIndex;
  });
}
