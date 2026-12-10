import { sameAccentContext } from '../../server/reference-options.js';

export const limbGroups=['left','right'].flatMap(side=>
  [['shoulder','elbow','wrist'],['hip','knee','ankle']].map(group=>group.map(joint=>`${side}_${joint}`)));
export const hasJoints=(points,joints)=>joints.every(joint=>Boolean(points[joint]));

export function referenceJointsAt(accents,frame) {
  return [...new Set(accents.filter(note=>note.scope==='interval'?note.frame<=frame&&frame<=note.endFrame:note.frame===frame)
    .flatMap(note=>note.joints))];
}

function viewRules(track) {
  const accents=track.accents??[];
  const rules=[];
  for (const [index,note] of accents.entries()) {
    if (accents.slice(0,index).some(other=>sameAccentContext(other,note))) continue;
    const group=accents.filter(other=>sameAccentContext(other,note));
    if (!group.some(accent=>accent.joints.length)) continue;
    const labeled=group.filter(accent=>accent.label?.trim()&&(!accent.mirrorOf||note.scope!=='interval'));
    const label=[...new Set(labeled.map(accent=>accent.label.trim()))].join(' ');
    const interval=note.scope==='interval';
    rules.push({view:track.view,scope:interval?'interval':'pose',frame:note.frame,endFrame:note.endFrame,
      label:label||(interval?'Повторіть показаний рух.':'Зафіксуйте показане положення.'),
      joints:[...new Set(group.flatMap(accent=>accent.joints))]});
  }
  return rules;
}

export function referenceIntro(exercise) {
  const tracks=(exercise.views??[]).map((track,view)=>({...track,view}));
  const byView=tracks.flatMap(viewRules)
    .sort((a,b)=>a.frame-b.frame||Number(a.scope==='interval')-Number(b.scope==='interval')||(a.endFrame??0)-(b.endFrame??0)||a.view-b.view);
  const rules=[];
  for (const cue of byView) {
    const previous=rules.at(-1);
    if (previous&&sameAccentContext(previous,cue)) {
      previous.cues.push(cue);
      previous.joints=[...new Set([...previous.joints,...cue.joints])];
      previous.label=previous.cues.map(item=>item.label.replace(/[.!?]$/u,'')).join('. ') + '.';
    } else rules.push({...cue,cues:[cue]});
  }
  const instruction=exercise.instruction?.trim();
  const initial=tracks[0]?.stageZero?tracks[0].stageFrames?.[0]??0:0;
  const end=(tracks[0]?.frames?.length??1)-1;
  const phases=(exercise.stages??tracks[0]?.phases??[]).filter(stage=>stage.frame>initial);
  const boundaries=phases.at(-1)?.frame===end?phases:[...phases,{name:'Завершення руху',frame:end}];
  const stages=boundaries.map((stage,index)=>{
    const from=index===0?0:boundaries[index-1].frame;
    const entries=rules.filter(rule=>rule.frame>=from&&(rule.frame<stage.frame||index===boundaries.length-1));
    const visibleViews=[...new Set(entries.flatMap(rule=>rule.cues.map(cue=>cue.view)))];
    for (const entry of entries) entry.visibleViews=visibleViews;
    const heading=[stage.description?.trim(),exercise.exerciseType==='static'&&stage.holdSeconds>0?`Утримуйте положення ${stage.holdSeconds} секунд.`:null].filter(Boolean).join(' ');
    const intro=heading?{scope:'stage',label:heading,frame:entries[0]?.frame??Math.max(from,initial),view:entries[0]?.view,visibleViews}:null;
    return {...stage,from:index===0?initial:from,entries,intro};
  }).filter(stage=>stage.entries.length||stage.intro);
  const description=instruction?{label:instruction,frame:initial}:null;
  return {tracks:tracks.filter(track=>byView.some(rule=>rule.view===track.view)),
    initial,description,stages,rules:[...(description?[description]:[]),...stages.flatMap(stage=>[...(stage.intro?[stage.intro]:[]),...stage.entries])]};
}
