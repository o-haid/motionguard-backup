import { jointAccommodation } from './limb-accommodations.js';

export const exerciseTempos = {
  'very-slow': {label:'Дуже повільний',durationFactor:1.5},
  slow: {label:'Повільний',durationFactor:1.25},
  normal: {label:'Звичайний',durationFactor:1},
  fast: {label:'Швидкий',durationFactor:0.85},
  'very-fast': {label:'Дуже швидкий',durationFactor:0.7},
};

export const tempoDurationFactor = tempo =>
  Object.hasOwn(exerciseTempos,tempo) ? exerciseTempos[tempo].durationFactor : 1;

export function stageTempoDuration(phase,tempo) {
  return (phase?.end-phase?.start)*tempoDurationFactor(tempo);
}

export function isMovementStage(exercise,view,index) {
  if (exercise.exerciseType==='static') return false;
  const track=exercise.views?.[view];
  if (index===0&&(track?.stageZero||exercise.stageZero)) return false;
  if (!track?.accents?.length) return true;
  const from=track.phases?.[index-1]?.frame??0;
  const end=track.phases?.[index]?.frame;
  return track.accents.some(note=>note.scope==='interval'&&note.frame<end&&note.endFrame>from&&
    note.joints.some(joint=>jointAccommodation(joint,exercise.accommodations)!=='absent'));
}

export function tempoAnnouncement(tempo) {
  const label=Object.hasOwn(exerciseTempos,tempo)?exerciseTempos[tempo].label:exerciseTempos.normal.label;
  return 'Темп виконання — '+label.toLocaleLowerCase('uk')+'.';
}

const secondPluralRules=new Intl.PluralRules('uk');
export function stageCountAnnouncement(seconds) {
  if (!(seconds>0)) return '';
  if (seconds<1) return 'Орієнтир — менше секунди.';
  const count=Math.round(seconds);
  const unit={one:'секунду',few:'секунди',many:'секунд'}[secondPluralRules.select(count)]??'секунд';
  return `Порахуйте про себе приблизно ${count} ${unit}.`;
}
