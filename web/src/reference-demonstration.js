function neutralRig(seated,view) {
  const rig={hip:[0,0,0],neck:[0,-1,0],neck_02:[0,-1.12,0],neck_03:[0,-1.23,0],nose:[0,-1.33,.07]};
  for (let index=1;index<=5;index++) rig[`spine_0${index}`]=[0,-index/6,-.05];
  for (const [side,sign] of [['left',-1],['right',1]]) {
    const knee=seated ? .06 : .91, ankle=seated ? 1.01 : 1.79, forward=seated ? .92 : 0;
    const relative={shoulder:[.37,-.85,0],elbow:[.42,-.31,seated ? .16 : 0],wrist:[.4,seated ? -.09 : .18,seated ? .62 : .02],
      hip:[.19,0,0],knee:[.21,knee,forward],ankle:[.21,ankle,forward],heel:[.21,ankle+.08,forward-.04],
      foot_front:[.21,ankle+.1,forward+.22]};
    for (const [joint,[x,y,z]] of Object.entries(relative)) rig[`${side}_${joint}`]=[sign*x,y,z];
  }
  if (view===0) return rig;
  const yaw=80*Math.PI/180;
  return Object.fromEntries(Object.entries(rig).map(([joint,[x,y,z]])=>[joint,
    [x*Math.cos(yaw)+z*Math.sin(yaw),y,z*Math.cos(yaw)-x*Math.sin(yaw)]]));
}

export function startingPoseTrack(view,startingPosition) {
  const rig=neutralRig(startingPosition==='seated',view);
  const points=Object.fromEntries(Object.entries(rig).map(([joint,point])=>[joint,point.slice(0,2)]));
  return {view,frames:[points],spatialFrames:[rig],template:true};
}

const midpoint=(a,b)=>a&&b&&[(a[0]+b[0])/2,(a[1]+b[1])/2];

function torsoReference(frame) {
  if (!frame) return null;
  const pelvis=frame.hip??midpoint(frame.left_hip,frame.right_hip);
  const neck=frame.neck??midpoint(frame.left_shoulder,frame.right_shoulder);
  if (!pelvis||!neck) return null;
  const length=Math.hypot(neck[0]-pelvis[0],neck[1]-pelvis[1]);
  return length>1e-6?{pelvis,length}:null;
}

export function demonstrationTrack(track) {
  const {previewFrames,frames:recorded,spatialFrames,...metadata}=track;
  const frames=previewFrames??recorded;
  const neutral=track.stageZero?track.stageFrames?.[0]??0:0;
  const reference=torsoReference(frames[neutral])??frames.map(torsoReference).find(Boolean);
  if (!reference) return {...metadata,frames,spatialFrames};
  const {pelvis,length}=reference;
  // Use the same origin and scale for every joint and frame so the recording's angles and motion stay intact.
  const modelFrames=frames.map(frame=>Object.fromEntries(Object.entries(frame).map(([joint,[x,y]])=>
    [joint,[(x-pelvis[0])/length,(y-pelvis[1])/length]])));
  const modelDepth=spatialFrames?.map((frame,index)=>Object.fromEntries(Object.entries(frame).flatMap(([joint,point])=>{
    const position=modelFrames[index]?.[joint];
    return position?[[joint,[...position,(frames[index][joint][2]??point[2])/length]]]:[];
  })));
  return {...metadata,frames:modelFrames,spatialFrames:modelDepth};
}
