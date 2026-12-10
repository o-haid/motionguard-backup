import assert from 'node:assert/strict';
import test from 'node:test';
import { averageViews, referenceCuts, referenceWindows } from '../server/planar-reference.js';

test('reference analysis accepts one or two remaining repeats in both views after deletion',()=>{
  for(const count of [1,2]) {
    const marks=Array.from({length:count},(_,i)=>({start:i*3,end:i*3+2,cuts:[i*3+1]}));
    const windows=referenceWindows([marks,marks]);
    const cuts=referenceCuts([marks,marks],windows,true);
    const samples=marks.flatMap(({start},repeat)=>Array.from({length:21},(_,i)=>({time:start+i/10,
      points:{hip:[100,200],neck:[100,100],left_wrist:[100+repeat*20,100]}})));
    const tracks=averageViews({views:[{samples},{samples}]},windows,cuts,true);
    assert.equal(tracks.length,2);
    for(const track of tracks) {
      assert.equal(track.repeatCount,count);
      assert.equal(track.frames.length,25);
      assert.ok(Number.isFinite(track.frames[12].left_wrist[0]));
    }
  }
});

test('reference validation still rejects no repeats and different repeat counts across views',()=>{
  assert.throws(()=>referenceWindows([[]]));
  assert.throws(()=>referenceWindows([[{start:0,end:2}],[{start:0,end:2},{start:3,end:5}]]));
});
