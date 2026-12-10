export const startingPositions={standing:'Стоячи',seated:'Сидячи'};

export function sameAccentContext(a,b) {
  return (a.scope??'pose')===(b.scope??'pose')&&a.frame===b.frame&&a.endFrame===b.endFrame;
}

export function hasAccentPoints(note,notes) {
  return note.joints.length>0||notes.some(other=>other.joints.length>0&&sameAccentContext(note,other));
}

function oppositeJoint(joint) {
  const limb=/^(left|right)_(shoulder|elbow|wrist|hand|hip|knee|ankle|heel|foot(?:_front)?|(?:big_|small_)?toe)$/.exec(joint);
  return limb?`${limb[1]==='left'?'right':'left'}_${limb[2]}`:joint;
}

export function mirrorBodyWords(text,{directions=false}={}) {
  return text.replace(/(?<!\p{L})(лів|прав)(ий|а|е|і|у|ої|ого|ому|ій|им|ою|их|ими|ім|оруч)(?!\p{L})/giu,(word,side,ending)=>{
    if (ending.toLowerCase()==='оруч'&&!directions) return word;
    const replacement=side.toLowerCase()==='лів'?'прав':'лів';
    return (side===side.toUpperCase()?replacement.toUpperCase():side[0]===side[0].toUpperCase()?
      replacement[0].toUpperCase()+replacement.slice(1):replacement)+ending;
  });
}

export function mirrorAccents(notes,frames,intervals) {
  return [...notes,...notes.flatMap((note,index)=>{
    if (note.mirrorOf!==undefined||!note.joints.length) return [];
    if (intervals&&!intervals.some(interval=>sameAccentContext(note,{...interval,scope:'interval'}))) return [];
    const joints=note.joints.map(oppositeJoint);
    if (joints.every((joint,i)=>joint===note.joints[i])||joints.some(joint=>!frames[note.frame]?.[joint])) return [];
    if (notes.some(other=>sameAccentContext(other,note)&&Boolean(other.checkAngle)===Boolean(note.checkAngle)&&
      other.joints.length===joints.length&&joints.every((joint,i)=>joint===other.joints[i]))) return [];
    const id=note.id??`accent-${index+1}`;
    return [{...note,id:`${id}-mirror`,mirrorOf:id,joints,label:mirrorBodyWords(note.label??'',{directions:true})}];
  })];
}
function torso(points) {
  const middle=(a,b)=>a&&b&&[(a[0]+b[0])/2,(a[1]+b[1])/2];
  const hip=points.hip??middle(points.left_hip,points.right_hip)??points.left_hip??points.right_hip;
  const neck=points.neck??points.neck_03??middle(points.left_shoulder,points.right_shoulder)??points.left_shoulder??points.right_shoulder;
  const length=hip&&neck&&Math.hypot(neck[0]-hip[0],neck[1]-hip[1]);
  return length>1e-6?{hip,length}:null;
}

export function projectStageTarget(target,points) {
  if (!target||!points) return null;
  const body=torso(points);
  if (!body) return null;
  return {
    points:Object.fromEntries(Object.entries(target.offsets).map(([joint,[x,y]])=>[
      joint,[body.hip[0]+x*body.length,body.hip[1]+y*body.length],
    ])),
    radius:body.length*.24,
  };
}

export function makeStageTarget(points,joints) {
  const body=points&&torso(points);
  const visible=joints.filter(joint=>points?.[joint]);
  if (!body||!visible.length) return null;
  return {offsets:Object.fromEntries(visible.map(joint=>[
    joint,points[joint].slice(0,2).map((value,i)=>(value-body.hip[i])/body.length),
  ]))};
}

export function stageAngleBounds(rule,points) {
  const model=projectStageTarget(rule,points);
  if (!model) return null;
  const [a,b,c]=rule.joints.map(joint=>model.points[joint]);
  if (!a||!b||!c) return null;
  const proximal=[a[0]-b[0],a[1]-b[1]],distal=[c[0]-b[0],c[1]-b[1]];
  const length=Math.hypot(...distal);
  if (length<1e-6) return null;
  const direction=proximal[0]*distal[1]-proximal[1]*distal[0]<0?-1:1;
  const center=Math.atan2(proximal[1],proximal[0])+direction*rule.target*Math.PI/180;
  const spread=rule.tolerance*Math.PI/180;
  const ray=angle=>[b[0]+length*Math.cos(angle),b[1]+length*Math.sin(angle)];
  return {origin:b,limits:[ray(center-spread),ray(center+spread)],center:ray(center),tolerance:rule.tolerance};
}

export function poseEvidence(points,target) {
  return {points:Object.fromEntries(Object.entries(points)
    .filter(([,point])=>Array.isArray(point)&&point.length>=2&&point.slice(0,2).every(Number.isFinite))
    .map(([joint,[x,y]])=>[joint,[Math.round(x*1000)/1000,Math.round(y*1000)/1000]])),
    ...(target?{target}:{})};
}
