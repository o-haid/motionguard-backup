const seconds=time=>Number(time.toFixed(2));

export function moveOfflineTrack(offsets,duration,view,delta) {
  const max=Math.max(0,3600-duration);
  return offsets.map((offset,index)=>index===view?seconds(Math.min(Math.max(0,offset+delta),max)):offset);
}

export function offlineStageClip(rows,phases,view,selection) {
  const source=phases[selection.view];
  const target=phases[view];
  const phase=source[selection.stage];
  if (!phase) return null;
  const stage=view===selection.view||source.length===target.length?selection.stage:
    target.findIndex(item=>item.name===phase.name);
  const row=rows[view][selection.repeat];
  if (stage<0||!row) return null;
  const start=row[stage],end=row[stage+1];
  return Number.isFinite(start)&&Number.isFinite(end)&&end>start?{stage,start,end}:null;
}

export function offlineBoundaryTargets(phases,edited,view,slot) {
  return edited.flatMap(track=>{
    if (track===view||slot===0) return [{view:track,slot}];
    if (slot===phases[view].length) return [{view:track,slot:phases[track].length}];
    const other=phases[track];
    if (other.length===phases[view].length) return [{view:track,slot}];
    const match=other.findIndex(phase=>phase.name===phases[view][slot-1]?.name)+1;
    return match>0&&match<other.length?[{view:track,slot:match}]:[];
  });
}

export function markOfflineBoundary(rows,durations,offsets,targets,repeat,time) {
  const changes=targets.map(({view,slot})=>{
    const track=rows[view];
    const row=track[repeat];
    const local=seconds(time-offsets[view]);
    const prior=row.slice(0,slot).findLast(value=>value!==null);
    const next=row.slice(slot+1).find(value=>value!==null);
    const previousRepeat=track.slice(0,repeat).flat().findLast(value=>value!==null);
    const nextRepeat=track.slice(repeat+1).flat().find(value=>value!==null);
    const valid=local>=0&&local<=durations[view]+.0001&&local<=(nextRepeat??Infinity)&&local>=(previousRepeat??0)&&
      (prior===undefined||local>prior)&&(next===undefined||local<next)&&
      (slot!==0||row.at(-1)===null||row.at(-1)-local+.0001>=.6)&&
      (slot!==row.length-1||row[0]===null||local-row[0]+.0001>=.6);
    return {view,slot,local,valid};
  });
  if (!changes.length||changes.some(change=>!change.valid)) return null;
  return rows.map((track,view)=>{
    const change=changes.find(item=>item.view===view);
    return change?track.map((row,index)=>index===repeat?row.map((value,slot)=>slot===change.slot?change.local:value):row):track;
  });
}
