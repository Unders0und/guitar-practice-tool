import assert from 'node:assert';
import { unmappedGaps, timelineEntries, materializeGap, sectionAtTime,
  sectionsListHtml, sectionsProgressHtml, normalizeSmartSections }
  from '../js/section-blocks.js';

// Before-first, between (end override), after-last gaps.
const song = { durationMs: 240000, sections: [
  { id:'a', name:'Verse', start:'0:30', end:'1:00' },
  { id:'b', name:'Chorus', start:'1:30', end:'2:00' },
]};
let gaps = unmappedGaps(song);
assert.deepEqual(gaps.map(g=>[g.startSec,g.endSec]), [[0,30],[60,90],[120,240]]);
assert.deepEqual(timelineEntries(song).map(e=>e.kind),
  ['gap','section','gap','section','gap']);
// Not stored
assert.equal(song.sections.length, 2);
// Contiguous smart sections: no between gap
const song2 = { durationMs: 120000, sections: [
  { id:'a', name:'A', start:'0:00', end:'' },
  { id:'b', name:'B', start:'1:00', end:'' },
]};
assert.deepEqual(unmappedGaps(song2), []);
// No sections: whole song unmapped; no duration: open-ended
assert.deepEqual(unmappedGaps({durationMs:180000,sections:[]}).map(g=>[g.startSec,g.endSec]), [[0,180]]);
assert.equal(unmappedGaps({sections:[]})[0].endSec, null);
// Player duration overrides stored for after-last
gaps = unmappedGaps(song, 300);
assert.equal(gaps[2].endSec, 300);
// sectionAtTime in gaps / sections
let info = sectionAtTime(song, 75);
assert.equal(info.sec, null); assert.equal(info.gap.start, '1:00');
info = sectionAtTime(song, 45);
assert.equal(info.sec.id, 'a'); assert.equal(info.gap, null);
info = sectionAtTime(song, 200);
assert.equal(info.gap.startSec, 120);
// List html: dim rows interleaved, practice jump vs card convert
let html = sectionsListHtml(song, { rowAction:'practice-section', activeGapId:gaps[0].id });
assert.match(html, /Unmapped/); assert.match(html, /data-action="practice-gap"/);
assert.match(html, /data-action="gap-convert"/);
assert.ok(html.indexOf('Unmapped') < html.indexOf('Verse'));
html = sectionsListHtml(song, {});
assert.doesNotMatch(html, /practice-gap/);
// Progress bar has hatched gap segments
assert.match(sectionsProgressHtml(song), /v219-gap-seg/);
// Convert middle gap: placeholder name, boundary kept via next start,
// gap disappears, neighbors untouched
const mid = unmappedGaps(song)[1];
const sec = materializeGap(song, mid, 'new1');
assert.equal(sec.name, '03'); assert.equal(sec.start, '1:00');
assert.equal(sec.end, ''); // == next start, computed (boundary kept)
assert.deepEqual(unmappedGaps(song).map(g=>[g.startSec,g.endSec]), [[0,30],[120,240]]);
assert.equal(song.sections.find(x=>x.id==='b').start, '1:30');
// Convert before-first: end == next start becomes computed
const first = unmappedGaps(song)[0];
const sec2 = materializeGap(song, first, 'new2');
assert.equal(sec2.start, '0:00'); assert.equal(sec2.end, '');
assert.deepEqual(unmappedGaps(song).map(g=>[g.startSec,g.endSec]), [[120,240]]);
// Convert after-last: stored end = duration, no gap left
const last = unmappedGaps(song)[0];
materializeGap(song, last, 'new3');
assert.deepEqual(unmappedGaps(song), []);
normalizeSmartSections(song);
assert.deepEqual(song.sections.map(x=>x.start), ['0:00','0:30','1:00','1:30','2:00']);
console.log('unmapped-gaps: all pass');
