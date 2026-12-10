import { features, metrics } from './motion.js';
import { fail, integer, number, requiredText } from './service.js';
import { hasAccentPoints, mirrorAccents } from './reference-options.js';

export const progressSteps=24;
const titles=['Початок','Основний рух','Повернення'];
const pointName=/^[a-z][a-z_0-9]{1,39}$/;
const mean=items=>items.reduce((sum,item)=>sum+item,0)/items.length;
const round=value=>Math.round(value*10000)/10000;
const midpoint=(a,b)=>a&&b&&a.map((x,i)=>(x+b[i])/2);
const hips=p=>p.hip||midpoint(p.left_hip,p.right_hip);
const shoulders=p=>p.neck||midpoint(p.left_shoulder,p.right_shoulder);

export function referenceWindows(value) {
  if (!Array.isArray(value)||value.length<1||value.length>2) fail(400,'Додайте фронтальний запис і, за потреби, бічний.');
  return value.map(marks=>{
    if (!Array.isArray(marks)||marks.length<1||marks.length>12||marks.length!==value[0].length)
      fail(400,'Позначте однакову кількість повторів на кожному відео, від 1 до 12.');
    let previous=-1;
    return marks.map(mark=>{
      const start=number(mark?.start,0,3600),end=number(mark?.end,0,3600);
      if (start<previous||end-start<.6||end-start>60) fail(400,'Позначте послідовні повтори без перетину, тривалістю 0,6–60 с.');
      previous=end;
      return [start,end];
    });
  });
}

export function referenceCuts(repeats,windows,stageZero=false) {
  if (!stageZero&&!repeats.some(track=>track.some(mark=>mark.cuts!==undefined))) return null;
  const count=repeats[0][0].cuts?.length;
  if (!Number.isInteger(count)||count<(stageZero?1:0)||count>(stageZero?6:5))
    fail(400,stageZero?'Позначте вихідне положення і від 1 до 6 основних етапів.':'Позначте від 1 до 6 етапів у повторі.');
  return repeats.map((track,view)=>track.map((mark,index)=>{
    if (!Array.isArray(mark.cuts)||mark.cuts.length!==count) fail(400,'У кожному повторі має бути однакова кількість етапів.');
    const [start,end]=windows[view][index];
    const edges=[start,...mark.cuts,end];
    if (edges.some((time,i)=>!Number.isFinite(time)||i>0&&time-edges[i-1]<.2499))
      fail(400,'Позначте етапи по порядку. Кожен має тривати щонайменше 0,25 с.');
    return mark.cuts;
  }));
}

function normalized(samples,[start,end]) {
  const segment=samples.filter(sample=>sample.time>=start-.00005&&sample.time<end);
  const anchors=segment.map(({points})=>[hips(points),shoulders(points)]).filter(([a,b])=>a&&b);
  if (anchors.length<3) fail(422,'Недостатньо кадрів із видимим тулубом в одному з повторів.');
  const center=anchors[0][0];
  const scales=anchors.map(([a,b])=>Math.hypot(a[0]-b[0],a[1]-b[1])).filter(value=>value>1).sort((a,b)=>a-b);
  const scale=scales[Math.floor(scales.length/2)];
  if (!scale) fail(422,'Не вдалося визначити масштаб скелета. Перевірте кадрування.');
  const depthAnchors=segment.flatMap(({approx3d})=>{
    if (!approx3d) return [];
    const hip=hips(approx3d),shoulder=shoulders(approx3d);
    if (hip?.length!==3||shoulder?.length!==3) return [];
    const distance=Math.hypot(...hip.map((value,index)=>value-shoulder[index]));
    return Number.isFinite(distance)&&distance>1e-6?[{hip,distance}]:[];
  });
  const depthScales=depthAnchors.map(anchor=>anchor.distance).sort((a,b)=>a-b);
  const depthScale=depthScales[Math.floor(depthScales.length/2)];
  function normalize(points,origin,unit) {
    return Object.fromEntries(Object.entries(points??{}).filter(([,point])=>
      Array.isArray(point)&&point.length===origin.length&&point.every(Number.isFinite))
      .map(([joint,point])=>[joint,point.map((x,i)=>(x-origin[i])/unit)]));
  }
  return segment.map(sample=>({time:sample.time,points:normalize(sample.points,center,scale),
    ...(depthScale?{depth:normalize(sample.approx3d,depthAnchors[0].hip,depthScale)}:{})}));
}
function interpolate(samples,time,field) {
  const index=samples.findIndex(sample=>sample.time>=time);
  if (index<1) return samples[index===0?0:samples.length-1][field]??{};
  const [a,b]=[samples[index-1],samples[index]];
  const mix=(time-a.time)/(b.time-a.time);
  const points={};
  if (field==='depth'&&mix>=1) return b.depth??{};
  for (const [joint,p] of Object.entries(a[field]??{})) if (b[field]?.[joint]) {
    points[joint]=p.map((x,i)=>x+(b[field][joint][i]-x)*mix);
  }
  return points;
}
function collect(bucket,points) {
  for (const [joint,point] of Object.entries(points)) {
    if (!bucket.has(joint)) bucket.set(joint,[]);
    bucket.get(joint).push(point);
  }
}
function averaged(bucket,required) {
  return Object.fromEntries([...bucket].filter(([,points])=>points.length>=required)
    .map(([joint,points])=>[joint,points[0].map((_,axis)=>round(mean(points.map(point=>point[axis]))))]));
}
export function averageViews(result,windows,cuts,stageZero=false) {
  if (!result?.views?.length||result.views.length!==windows.length) fail(422,'Бракує результату аналізу ракурсу.');
  return result.views.map((view,index)=>{
    const marks=windows[index];
    const clips=marks.map(mark=>normalized(view.samples,mark));
    const edges=cuts&&marks.map(([start,end],repeat)=>[start,...cuts[index][repeat],end]);
    const stageFrames=edges&&Array.from({length:edges[0].length},(_,i)=>Math.round(i*progressSteps/(edges[0].length-1)));
    const frameTimes=[];
    const spatialFrames=[];
    const required=Math.ceil(clips.length/2);
    const frames=Array.from({length:progressSteps+1},(_,i)=>{
      const stage=stageFrames?.findIndex((edge,j)=>j>0&&edge>=i);
      const progress=edges?(i-stageFrames[stage-1])/(stageFrames[stage]-stageFrames[stage-1]):i/progressSteps;
      const bucket=new Map();
      const depth=new Map();
      const times=[];
      clips.forEach((clip,j)=>{
        const [start,end]=edges?edges[j].slice(stage-1,stage+1):marks[j];
        const time=start+(end-start)*progress;
        times.push(time-marks[j][0]);
        collect(bucket,interpolate(clip,time,'points'));
        collect(depth,interpolate(clip,time,'depth'));
      });
      frameTimes.push(round(mean(times)));
      const planar=averaged(bucket,required);
      const lifted=averaged(depth,required);
      spatialFrames.push(Object.fromEntries(Object.entries(lifted).filter(([joint])=>Object.hasOwn(planar,joint))));
      return planar;
    });
    return {duration:frameTimes.at(-1),frames,repeatCount:marks.length,
      ...(spatialFrames.some(frame=>Object.keys(frame).length)?{spatialFrames}:{}),
      ...(stageFrames?{stageFrames:stageFrames.slice(1),frameTimes,stageZero}:{})};
  });
}

export function defaultStages(track) {
  return track.stageFrames?.map((frame,index)=>({
    name:track.stageZero?(index===0?'Етап 0 · Вихідне положення':`Етап ${index}`):`Етап ${index+1}`,frame,
  })) ??
    titles.map((name,index)=>({name,frame:(index+1)*progressSteps/3}));
}

function selectedAccents(list,frames) {
  if (!Array.isArray(list)||list.length>128) fail(400,'Забагато акцентів на один ракурс.');
  return list.map((accent,index)=>{
    const frame=integer(accent.frame,0,progressSteps);
    const joints=accent.joints;
    const scope=accent.scope;
    if (scope!==undefined&&scope!=='pose'&&scope!=='interval') fail(400,'Виберіть позу або проміжок.');
    const endFrame=scope==='interval'?integer(accent.endFrame,frame+1,progressSteps):undefined;
    if (!Array.isArray(joints)||(!scope&&!joints.length)||joints.length>3||new Set(joints).size!==joints.length||
      joints.some(joint=>!pointName.test(joint)||!Object.hasOwn(frames[frame],joint))) fail(400,'Виберіть від однієї до трьох видимих точок.');
    const checkAngle=accent.checkAngle===true;
    if (checkAngle&&joints.length!==3) fail(400,'Для кута потрібні три точки.');
    const label=scope&&joints.length&&(accent.label===undefined||typeof accent.label==='string'&&!accent.label.trim())?'':requiredText(accent.label,120);
    return {id:`accent-${index+1}`,frame,joints,checkAngle,label,...(scope?{scope}:{}),...(endFrame!==undefined?{endFrame}:{}),
      ...(checkAngle?{tolerance:number(accent.tolerance,3,90)}:{})};
  });
}
export function reviewedViews(tracks,review=tracks.map(()=>({})),stages,{mirror=false}={}) {
  if (!Array.isArray(review)||review.length!==tracks.length) fail(400,'Перевірте налаштування кожного ракурсу.');
  const markedStages=stages??defaultStages(tracks[0]);
  const firstTrack=tracks[0];
  if (!Array.isArray(markedStages)||!markedStages.length||markedStages.length>(firstTrack.stageZero?7:6))
    fail(400,firstTrack.stageZero?'Позначте вихідне положення і до шести основних етапів.':'Позначте від одного до шести ключових етапів.');
  if (firstTrack.stageZero&&(markedStages.length<2||markedStages[0]?.frame!==firstTrack.stageFrames[0]))
    fail(400,'Збережіть вихідне положення на початку та щонайменше один основний етап.');
  let previous=0;
  const steps=markedStages.map(step=>{
    const frame=integer(step.frame,1,progressSteps);
    if (frame<=previous) fail(400,'Етапи мають іти за порядком і мати різні позначки.');
    const description=typeof step.description==='string'&&step.description.trim()?requiredText(step.description,300):'';
    const stage={name:requiredText(step.name,80),frame,from:previous,description,
      ...(step.holdSeconds!==undefined?{holdSeconds:number(step.holdSeconds,0,3600)}:{})};
    previous=frame;
    return stage;
  });
  return tracks.map((track,view)=>{
    const {edits=[],accents=[],mirrorIntervals}=review[view];
    if (mirrorIntervals!==undefined&&(!Array.isArray(mirrorIntervals)||mirrorIntervals.length>24)) fail(400,'Перевірте проміжки віддзеркалення.');
    const intervals=mirrorIntervals?.map(interval=>{
      const frame=integer(interval?.frame,0,progressSteps-1);
      return {frame,endFrame:integer(interval?.endFrame,frame+1,progressSteps)};
    });
    if (!Array.isArray(edits)||edits.length>600) fail(400,'Забагато змін точок.');
    const frames=track.frames.map(frame=>({...frame}));
    const spatialFrames=track.spatialFrames?.map(frame=>({...frame}));
    for (const edit of edits) {
      const frameIndex=integer(edit.frame,0,progressSteps);
      const frame=frames[frameIndex];
      if (!pointName.test(edit.joint)||!Object.hasOwn(frame,edit.joint)||!Array.isArray(edit.point)||![2,3].includes(edit.point.length))
        fail(400,'Вибрана точка відсутня на цьому кадрі.');
      const previous=frame[edit.joint];
      const lifted=spatialFrames?.[frameIndex][edit.joint];
      if (edit.point.length===3&&!lifted) fail(400,'Для цієї точки немає оцінки глибини.');
      const point=edit.point.map(value=>round(number(value,-20,20)));
      frame[edit.joint]=point.slice(0,2);
      if (lifted) spatialFrames[frameIndex][edit.joint]=[
        round(lifted[0]+point[0]-previous[0]),round(lifted[1]+point[1]-previous[1]),point[2]??lifted[2],
      ];
    }
    const authored=selectedAccents(accents,frames);
    if (authored.some(note=>note.label&&!hasAccentPoints(note,authored)))
      fail(400,'Для кожної підказки позначте хоча б одну точку на відповідному ракурсі.');
    const annotations=mirror||intervals?mirrorAccents(authored,frames,intervals):authored;
    const phases=steps.map(({name,frame,from,description,holdSeconds})=>{
      const marked=annotations.filter(note=>note.checkAngle&&(!note.mirrorOf||note.joints.every(joint=>frames[frame][joint]))&&
        (note.scope==='interval'?note.frame<frame&&note.endFrame>=frame:
        note.scope==='pose'?note.frame===frame:note.frame>from&&note.frame<=frame))
        .map(note=>({metric:note.id,joints:note.joints,tolerance:note.tolerance,hint:note.label||'Звірте кут з еталоном.',
          ...(note.mirrorOf?{mirrorOf:note.mirrorOf}:{})}));
      const readings=frames.slice(from,frame+1).map(points=>features(points));
      const atStage=features(frames[frame]);
      const fallback=Object.keys(metrics).map(metric=>{
        const values=readings.map(sample=>sample[metric]).filter(Number.isFinite);
        return {metric,range:values.length?Math.max(...values)-Math.min(...values):0};
      }).filter(item=>Number.isFinite(atStage[item.metric])).sort((a,b)=>b.range-a.range)[0];
      const criteria=marked.length?marked:fallback?[{metric:fallback.metric,tolerance:25,hint:'Повторіть рух за еталоном цього ракурсу.'}]:[];
      if (!criteria.length) fail(422,'Для оцінювання бракує спільних видимих точок у одній із фаз.');
      const targets=features(frames[frame],criteria);
      if (criteria.some(rule=>!Number.isFinite(targets[rule.mirrorOf??rule.metric]))) fail(422,`У позначці «${name}» бракує точок для вибраного кута.`);
      return {name,frame,...(holdSeconds!==undefined?{holdSeconds}:{}),...(description?{description}:{}),start:track.frameTimes?.[from]??track.duration*from/progressSteps,end:track.frameTimes?.[frame]??track.duration*frame/progressSteps,
        criteria:criteria.map(({mirrorOf,...rule})=>({...rule,target:round(targets[mirrorOf??rule.metric])}))};
    });
    return {...track,frames,...(spatialFrames?{spatialFrames}:{}),phases,accents:annotations};
  });
}
