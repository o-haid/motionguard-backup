const torsoPairs=[['left_shoulder','right_shoulder'],['left_hip','right_hip']];
const maxOrientationSamples=8;

function point(value) {
  return Array.isArray(value)&&Number.isFinite(value[0])&&Number.isFinite(value[1]);
}
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const middle=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];

function perspective(points) {
  const pairs=torsoPairs.map(pair=>pair.map(joint=>points?.[joint]));
  const present=pairs.map(pair=>pair.every(point));
  const top=present[0]?middle(...pairs[0]):points?.neck;
  const bottom=present[1]?middle(...pairs[1]):points?.hip;
  const torso=point(top)&&point(bottom)?distance(top,bottom):0;
  if (!(torso>1e-6)) return [];
  return pairs.map((pair,index)=>present[index]?distance(...pair)/torso:null);
}

function reliabilityStats(stats,view) {
  return stats[view]??={frames:0,usable:0,dark:0,cropped:0,framingUnknown:0,joints:0,visible:0,confidence:0,confidenceSamples:0,
    orientationFrames:0,orientationSamples:0,orientationMatches:0,missing:{}};
}

export function trackReliabilityFrame(stats,view,points,evidence,startPose) {
  if (!evidence) return;
  const data=reliabilityStats(stats,view);
  if (data.orientationFrames>=maxOrientationSamples) return;
  data.orientationFrames++;
  const reference=perspective(startPose), actual=perspective(points);
  const widths=reference.flatMap((width,i)=>Number.isFinite(width)&&Number.isFinite(actual[i])?[[width,actual[i]]]:[]);
  if (!widths.length) return;
  data.orientationSamples++;
  if (widths.every(([width,current])=>Math.abs(current-width)<=Math.max(.18,width*.35))) data.orientationMatches++;
}

export function addReliabilityFrame(stats,view,joints,points,evidence,startPose) {
  if (!joints.length||!evidence) return;
  const data=reliabilityStats(stats,view);
  if (startPose) trackReliabilityFrame(stats,view,points,evidence,startPose);
  const [width,height]=evidence.size??[];
  const inFrame=(p,margin=0)=>point(p)&&p[0]>=width*margin&&p[1]>=height*margin&&p[0]<width*(1-margin)&&p[1]<height*(1-margin);
  const lit=Number.isFinite(evidence.light)&&evidence.light>=48&&evidence.light<=235;
  let cropped=false,framingUnknown=false;
  for (const joint of joints) {
    const raw=evidence.joints?.[joint];
    const valid=inFrame(points?.[joint]);
    data.joints++;
    if (valid) data.visible++;
    else data.missing[joint]=(data.missing[joint]??0)+1;
    if (Number.isFinite(raw?.[2])) {data.confidence+=raw[2];data.confidenceSamples++;}
    // A low-confidence guess can be used for confidence, but cannot confirm framing.
    const position=valid?points[joint]:raw?.[2]>=.24?raw:null;
    if (!point(position)) framingUnknown=true;
    else if (!inFrame(position,.02)) cropped=true;
  }
  data.frames++;
  if (!lit&&Number.isFinite(evidence.light)) data.dark++;
  if (cropped) data.cropped++;
  if (framingUnknown||!Number.isFinite(evidence.light)) data.framingUnknown++;
  if (lit&&!cropped&&!framingUnknown) data.usable++;
}

export function resultReliability(stats={},expected=Object.keys(stats)) {
  const rows=expected.map(view=>[view,stats[view]]);
  const total=key=>rows.reduce((sum,[,data])=>sum+(data?.[key]??0),0);
  const frames=total('frames'), joints=total('joints');
  if (!frames||!joints) return {score:0,visibility:0,videoQuality:0,confidence:0,reasons:[{code:'no-data'}]};
  const reasons=[];
  const missing={};
  let usable=0, missingView=false;
  for (const [view,data] of rows) {
    if (!data?.frames) {missingView=true;reasons.push({code:'missing-view',view});continue;}
    const confirmed=data.orientationSamples>0&&data.orientationMatches/data.orientationSamples>=.6;
    if (confirmed) usable+=data.usable;
    else reasons.push({code:'perspective',view});
    for (const [joint,count] of Object.entries(data.missing)) missing[joint]=(missing[joint]??0)+count;
  }
  const missingJoints=Object.keys(missing).sort((a,b)=>missing[b]-missing[a]).slice(0,3);
  if (missingJoints.length) reasons.push({code:'visibility',joints:missingJoints});
  if (total('dark')) reasons.push({code:'light'});
  if (total('cropped')) reasons.push({code:'crop'});
  if (total('framingUnknown')&&!missingJoints.length) reasons.push({code:'framing'});
  const visibility=100*total('visible')/joints;
  const videoQuality=missingView?0:100*usable/frames;
  // SimCC peak scores can exceed 1. Scale the raw mean to the reporting range.
  const confidenceSamples=total('confidenceSamples');
  const confidence=confidenceSamples?Math.max(0,Math.min(100,100*total('confidence')/confidenceSamples)):0;
  if (confidence<80) reasons.push({code:'confidence'});
  return {score:Math.round(Math.min(visibility,videoQuality,confidence)),visibility,videoQuality,confidence,reasons};
}
