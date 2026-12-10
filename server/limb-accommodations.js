export const limbKeys=['left_arm','right_arm','left_leg','right_leg'];
export const accommodationPoints=['hip',...Array.from({length:5},(_,i)=>'spine_0'+(i+1)),
  'neck','neck_02','neck_03',...['left','right'].flatMap(side=>
    ['shoulder','elbow','wrist','hip','knee','ankle','heel','foot_front'].map(part=>side+'_'+part))];

export function jointAccommodation(joint,accommodations) {
  if (accommodations&&Object.hasOwn(accommodations,joint))
    return accommodations[joint]==='standard'?undefined:accommodations[joint];
  const match=/^(left|right)_(.+)$/.exec(joint);
  if (!match||!accommodations) return undefined;
  const [,side,part]=match;
  if (/^(shoulder|elbow|wrist|hand|thumb|index|middle|ring|pinky)(_|$)/.test(part))
    return accommodations[side+'_arm'];
  if (/^(hip|knee|ankle|heel|foot|toe|big_toe|small_toe)(_|$)/.test(part))
    return accommodations[side+'_leg'];
}

export function withoutAbsentPoints(points,accommodations) {
  if (!points||!Object.values(accommodations??{}).includes('absent')) return points;
  return Object.fromEntries(Object.entries(points).filter(([joint])=>jointAccommodation(joint,accommodations)!=='absent'));
}

export function withoutAbsentTrack(track,accommodations) {
  if (!track?.frames||!Object.values(accommodations??{}).includes('absent')) return track;
  return {...track,frames:track.frames.map(points=>withoutAbsentPoints(points,accommodations)),
    ...(track.spatialFrames?{spatialFrames:track.spatialFrames.map(points=>withoutAbsentPoints(points,accommodations))}:{})};
}
