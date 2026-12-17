import assert from 'node:assert';
import { transportPoints, transportTarget } from '../js/section-blocks.js';

// Gap / Verse(30-60) / gap / Chorus(90-120) / gap, 240s song,
// nested loop inside Verse 40-50.
const song = { durationMs: 240000, sections: [
  { id:'a', name:'Verse', start:'0:30', end:'1:00',
    loops:[{ id:'l1', name:'Verse.1', start:'0:40', end:'0:50' }] },
  { id:'b', name:'Chorus', start:'1:30', end:'2:00', loops:[] },
]};
assert.deepEqual(transportPoints(song), [0,30,40,50,60,90,120,240]);
// Custom A/B are points too; bounded by duration.
assert.deepEqual(transportPoints(song, 240, {a:35,b:999}),
  [0,30,35,40,50,60,90,120,240]);

const seq = (t, dir, n) => { const out=[]; let cur=t;
  for (let i=0;i<n;i++){ const r=transportTarget(song,cur,dir,240);
    if(!r) break; out.push(r.time); cur=r.time; } return out; };
// beginning -> A -> loop A -> loop B -> B -> next A -> B -> end
assert.deepEqual(seq(0,1,7), [30,40,50,60,90,120,240]);
// reverse from the end; at beginning stays (null)
assert.deepEqual(seq(240,-1,10), [120,90,60,50,40,30,0]);
assert.equal(transportTarget(song,0,-1,240), null);
// v222: forward at last point wraps to beginning
assert.equal(transportTarget(song,240,1,240).time, 0);
assert.equal(transportTarget(song,240,1,240).entry.kind, 'gap');
assert.equal(transportTarget(song,300,1,240).time, 0); // past end wraps too
// Epsilon: exactly at A, next is B-side point; exactly at B, prev is A-side.
assert.equal(transportTarget(song,30,1,240).time, 40);
assert.equal(transportTarget(song,60,-1,240).time, 50);
// Mid-span prev goes to its A, next to its B.
assert.equal(transportTarget(song,100,-1,240).time, 90);
assert.equal(transportTarget(song,100,1,240).time, 120);
// Crossing flags + target entry A/B spans.
let r = transportTarget(song, 0, 1, 240);       // gap -> Verse
assert.equal(r.crossed, true); assert.equal(r.entry.id, 'a');
assert.deepEqual([r.entry.startSec, r.entry.endSec], [30,60]);
r = transportTarget(song, 30, 1, 240);          // Verse -> nested loop
assert.equal(r.crossed, true); assert.equal(r.entry.kind, 'loop');
assert.deepEqual([r.entry.startSec, r.entry.endSec], [40,50]);
r = transportTarget(song, 40, 1, 240);          // loop -> parent at loop B
assert.equal(r.crossed, true); assert.equal(r.entry.id, 'a');
r = transportTarget(song, 50, 1, 240);          // Verse B -> gap
assert.equal(r.crossed, true); assert.equal(r.entry.kind, 'gap');
assert.deepEqual([r.entry.startSec, r.entry.endSec], [60,90]);
r = transportTarget(song, 60, 1, 240);          // gap -> Chorus A
assert.equal(r.crossed, true); assert.equal(r.entry.id, 'b');
r = transportTarget(song, 100, -1, 240);        // mid-Chorus -> its A, same entry
assert.equal(r.crossed, false); assert.equal(r.entry.id, 'b');
r = transportTarget(song, 90, -1, 240);         // Chorus A -> gap start, crossed
assert.equal(r.crossed, true); assert.equal(r.entry.kind, 'gap');
// Contiguous sections: B == next A is one point, owned by next.
const song2 = { durationMs:120000, sections:[
  {id:'a',name:'A',start:'0:00',end:'',loops:[]},
  {id:'b',name:'B',start:'1:00',end:'',loops:[]}]};
assert.deepEqual(transportPoints(song2), [0,60,120]);
r = transportTarget(song2, 0, 1, 120);
assert.equal(r.time, 60); assert.equal(r.entry.id, 'b'); assert.equal(r.crossed, true);
r = transportTarget(song2, 60, -1, 120);
assert.equal(r.time, 0); assert.equal(r.entry.id, 'a'); assert.equal(r.crossed, true);
// No sections: whole-song gap, beginning <-> end.
const song3 = { durationMs:180000, sections:[] };
assert.deepEqual(transportPoints(song3), [0,180]);
assert.equal(transportTarget(song3,0,1,180).entry.kind, 'gap');
console.log('transport-points: all pass');

// v222 regression: after-last unmapped gap / song end.
// Chorus B=120, gap 120-240. ⏮ from gap mid, gap start, song
// end, and past-the-end (stale playhead) -> previous point,
// never the beginning.
assert.equal(transportTarget(song,180,-1,240).time, 120); // gap mid -> B
assert.equal(transportTarget(song,120,-1,240).time, 90);  // gap start -> Chorus A
assert.equal(transportTarget(song,240,-1,240).time, 120); // song end -> B
assert.equal(transportTarget(song,300,-1,240).time, 120); // past end clamps
assert.equal(transportTarget(song,180,-1,240).entry.kind, 'gap'); // B owned by gap starting there
// Unknown duration: open-ended after-last gap, same prev points.
const songU = { sections: structuredClone(song.sections) };
assert.equal(transportTarget(songU,180,-1,undefined).time, 120);
assert.equal(transportTarget(songU,120,-1,undefined).time, 90);
assert.equal(transportTarget(songU,999,-1,undefined).time, 120);
console.log('transport-points v222 after-last-gap: pass');
