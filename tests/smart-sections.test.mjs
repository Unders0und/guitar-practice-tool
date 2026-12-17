import assert from 'node:assert';
import { normalizeSmartSections, effectiveEndSec, sectionAtTime,
  duplicateStartIds, reorderSectionsChronological, sectionsListHtml }
  from '../js/section-blocks.js';

// Migration: out of order, end==next start computed, differing end override,
// legacy parentId child -> loop point sharing parent content.
const song = { durationMs: 180000, sections: [
  { id:'b', name:'Verse', start:'0:42', end:'1:10', blocks:[{type:'notes',text:'v'}] },
  { id:'a', name:'Intro', start:'0:00', end:'0:42' },
  { id:'c', name:'Chorus', start:'1:10', end:'1:30' },
  { id:'n', name:'Verse.1', start:'0:50', end:'1:00', parentId:'b' },
]};
normalizeSmartSections(song);
assert.deepEqual(song.sections.map(s=>s.id), ['a','b','c']);
assert.equal(song.sections[0].end, ''); // computed
assert.equal(effectiveEndSec(song, song.sections[0]), 42);
assert.equal(effectiveEndSec(song, song.sections[1]), 70);
assert.equal(song.sections[2].end, '1:30'); // override (differs, last)
assert.equal(effectiveEndSec(song, song.sections[2]), 90);
assert.equal(song.sections[1].loops.length, 1);
assert.equal(song.sections[1].loops[0].name, 'Verse.1');
// Deepest containing + upcoming
let info = sectionAtTime(song, 55);
assert.equal(info.sec.id, 'b'); assert.equal(info.loop.name, 'Verse.1');
info = sectionAtTime(song, 45);
assert.equal(info.sec.id, 'b'); assert.equal(info.loop, null);
const song2 = { sections:[{id:'x',name:'Later',start:'0:42',end:''}] };
info = sectionAtTime(song2, 10); // v219: before-first is an unmapped gap
assert.equal(info.sec, null); assert.equal(info.gap.startSec, 0);
assert.equal(info.gap.endSec, 42);
assert.equal(effectiveEndSec(song2, song2.sections[0]), null); // open end
// No unscheduled: missing start -> 0:00; duplicate surfaced
const song3 = { sections:[{id:'p',name:'P',start:'',end:''},{id:'q',name:'Q',start:'0:00',end:''}] };
normalizeSmartSections(song3);
assert.equal(song3.sections[0].start, '0:00');
assert.equal(duplicateStartIds(song3).size, 2);
assert.match(sectionsListHtml(song3), /same start/);
// Edit start past neighbor re-sorts
song3.sections[0].start = '2:00'; normalizeSmartSections(song3);
assert.equal(song3.sections[1].id, 'p');
// Drag reorder keeps chronological slots
const song4 = { sections:[
  {id:'1',name:'A',start:'0:00',end:''},{id:'2',name:'B',start:'0:30',end:''},
  {id:'3',name:'C',start:'1:00',end:''}] };
reorderSectionsChronological(song4, 0, 2);
assert.deepEqual(song4.sections.map(s=>[s.id,s.start]),
  [['2','0:00'],['3','0:30'],['1','1:00']]);
// Loop row renders under parent with ↳
assert.match(sectionsListHtml(song,{rowAction:'practice-section'}), /↳ Verse\.1/);
console.log('smart-sections: all pass');
