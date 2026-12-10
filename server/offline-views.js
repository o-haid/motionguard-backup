import { jointAccommodation } from './limb-accommodations.js';

function phasesFor(exercise,view) {
  return exercise.views?.[view]?.phases??(view?exercise.sidePlanarPhases:
    exercise.dimension===2?exercise.phases:exercise.planarPhases)??[];
}

export function offlineExerciseViews(exercise) {
  const authored=exercise.views?.some(track=>track?.accents?.some(note=>note.joints.length));
  if (authored) return [0,1].filter(view=>phasesFor(exercise,view).some(Boolean)&&
    exercise.views[view]?.accents?.some(note=>note.joints.some(joint=>!jointAccommodation(joint,exercise.accommodations))));
  return [0,1].filter(view=>phasesFor(exercise,view).some(Boolean));
}

export function offlinePlanViews(plan) {
  const views=[0,1].filter(view=>plan?.exercises.some(exercise=>offlineExerciseViews(exercise).includes(view)));
  return views.length?views:[0];
}
