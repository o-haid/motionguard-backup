// Hold time is independent of the tempo assigned to movement stages.
export function holdSeconds(exercise,phase) {
  return exercise?.exerciseType==='static'&&Number.isFinite(phase?.holdSeconds)?phase.holdSeconds:0;
}

// Samples separated by more than a second cannot prove continuous holding.
// Missing observations never earn time. A bad pose starts a new run.
export function updateHold(state,time,valid,maxGap=1) {
  if (!Number.isFinite(time)||state.last!==undefined&&time<=state.last) return state;
  const gap=state.last===undefined?0:time-state.last;
  state.current=valid?(state.valid&&gap<=maxGap?(state.current??0)+gap:0):0;
  state.longest=Math.max(state.longest??0,state.current);
  state.last=time;
  state.valid=valid;
  return state;
}

export function measureHold(samples,assess) {
  const state={};
  for (const sample of [...samples].sort((a,b)=>a.time-b.time)) updateHold(state,sample.time,assess(sample));
  return Math.round((state.longest??0)*1000)/1000;
}
