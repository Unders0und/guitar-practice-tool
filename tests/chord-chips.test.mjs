// v198 chord chips: every curated voicing must be named back by the
// analyzer; migration + rendering + shared actions smoke tests.
import assert from 'node:assert';
import { parseChordName, voicingsFor, parseChordText, makeChip } from '../js/chord-chips.js';
import { analyzeChord } from '../js/chord-analyzer.js';
import {
  ensureBlocks, sectionBlocksHtml, handleChordAction, chipUi,
} from '../js/section-blocks.js';

const roots = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const suffixes = ['', 'm', '5', '6', 'm6', '7', 'maj7', 'm7', 'mMaj7',
  'sus4', 'sus2', 'add9', 'madd9', '9', 'maj9', 'm9', 'dim', 'aug',
  'm7b5', 'dim7', '7sus4', '7b9', '7#9', '7b5', '7#5', '11', 'm11', '13'];
let voicings = 0;
for (const r of roots) for (const s of suffixes) {
  const p = parseChordName(r + s);
  assert(p, `parse ${r}${s}`);
  const vs = voicingsFor(p);
  assert(vs.length >= 1, `voicings for ${p.name}`);
  for (const v of vs) {
    voicings++;
    const names = analyzeChord(v.frets).candidates.map((c) => c.name);
    assert(names.includes(p.name),
      `${p.name} ${v.frets} named ${names.join('/')}`);
  }
}
// Default = open shape where one exists.
assert.deepEqual(makeChip('Am').voicing.frets, [null, 0, 2, 2, 1, 0]);
assert.deepEqual(makeChip('F').voicing.frets, [1, 3, 3, 2, 1, 1]);
assert.equal(makeChip('banana'), null);
assert.equal(parseChordName('Bb/D').name, 'Bb/D');

// Text migration: parseable -> chips, rest kept as leftover.
const parsed = parseChordText('Am – F – C – G | verse riff D/F#');
assert.deepEqual(parsed.chips.map((c) => c.name), ['Am', 'F', 'C', 'G', 'D/F#']);
assert.deepEqual(parsed.leftover, ['verse', 'riff']);

const sec = { id: 's1', blocks: [
  { type: 'chords', text: 'Am F weird' },
  { type: 'chord', chord: { name: 'G', startFret: 1,
    strings: [null, null, 'o', 'o', 'o', null],
    frets: [3, 2, null, null, null, 3], barres: [] } },
  { type: 'notes', text: 'hi' },
] };
ensureBlocks(sec);
assert.deepEqual(sec.blocks[0].chips.map((c) => c.name), ['Am', 'F', 'G']); // v199 duplicate chords merged
assert.deepEqual(sec.blocks[0].leftover, ['weird']);
assert.deepEqual(sec.blocks[0].chips[2].voicing.frets, [3, 2, 0, 0, 0, 3]);
assert.equal(sec.blocks[0].chips[2].voicing.custom, true);
assert.equal(sec.blocks.filter((b) => b.type === 'chords').length, 1);
ensureBlocks(sec); // idempotent
assert.equal(sec.blocks[0].chips.length, 3);

const html = sectionBlocksHtml(sec, { richOpen: true });
assert(html.includes('v198-chip'), 'chips render');
assert(!html.includes('▦'), 'v211: no preview toggle, all diagrams by default');
assert(html.includes('v198-all'), 'v211: all diagrams grid by default');
assert(!html.includes('chord-chip-remove'), 'popup has no delete');
assert(html.includes('＋ Chords'), 'add chord button in add row');
assert(!html.includes('>Chords</div>\n        <textarea'), 'no plain-text chords');
assert(html.includes('weird'), 'leftover kept');

// Shared actions: voicing cycle is per-chip, preview-all toggles.
const song = { sections: [sec] };
let saved = 0;
const el = (dataset) => ({ dataset });
const before = [...sec.blocks[0].chips[0].voicing.frets];
assert.equal(handleChordAction(song, 'chord-voicing',
  el({ sec: 's1', block: '0', chip: '0', dir: '1' }), () => saved++, () => {}), true);
assert.notDeepEqual(sec.blocks[0].chips[0].voicing.frets, before);
assert.equal(saved, 1);
const allHtml = sectionBlocksHtml(sec, {});
assert(allHtml.includes('v198-all'), 'v211: all-diagrams grid is the default');
assert.equal(handleChordAction(song, 'chord-create-chip',
  el({ sec: 's1', block: '0' }), () => {}, () => {}), 'create');

console.log(`chord-chips: ${voicings} voicings analyzer-confirmed, migration/render/actions OK`);

// v203 NOW PLAYING bottom half: strip default, single on chip tap,
// tap again back to strip, no ▦ / voicing info / ✕ there.
chipUi.openKey = null; chipUi.previewKeys.clear();
const dispHtml = sectionBlocksHtml(sec, { displayOnly: true, only: ['chords'] });
assert(dispHtml.includes('v203-strip'), 'strip renders by default');
assert.equal((dispHtml.match(/v203-cell"/g) || []).length, 3, 'strip cell per chip in order');
assert(!dispHtml.includes('▦'), 'no preview-all button in NOW PLAYING');
assert(!dispHtml.includes('voicing '), 'no voicing info in NOW PLAYING');
assert(!dispHtml.includes('✕'), 'no close x in NOW PLAYING');
assert.equal(handleChordAction(song, 'chord-chip',
  el({ sec: 's1', block: '0', chip: '1' }), () => {}, () => {}), true);
const singleHtml = sectionBlocksHtml(sec, { displayOnly: true, only: ['chords'] });
assert(singleHtml.includes('v202-bottom') && !singleHtml.includes('v203-strip'),
  'single chord state replaces strip');
assert(singleHtml.includes('data-action="chord-chip-edit"'),
  'single diagram opens chord editor');
assert(!singleHtml.includes('voicing ') && !singleHtml.includes('✕'),
  'single state: no voicing info, no x (tap empty closes, v211)');
assert.equal(handleChordAction(song, 'chord-chip-edit',
  el({ sec: 's1', block: '0', chip: '1' }), () => {}, () => {}), 'edit');
assert.equal(chipUi.createTarget.chipIndex, 1);
assert.equal(handleChordAction(song, 'chord-chip',
  el({ sec: 's1', block: '0', chip: '1' }), () => {}, () => {}), true);
assert(sectionBlocksHtml(sec, { displayOnly: true, only: ['chords'] }).includes('v203-strip'),
  'tap same chip again returns to strip');
console.log('v203 strip/single/editor-tap OK');

// v204: tap small box -> real section note (card book page, richOpen
// with edit fingering), no Practice-only overlay variant.
import { readFileSync } from 'node:fs';
const pv = readFileSync(new URL('../js/practice-view.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
assert(pv.includes('data-action="open-section-note"'), 'box taps to section note');
assert(!pv.includes('v201-section-notes'), 'divergent overlay gone');
assert(/import \{[^}]*openSongSectionInLibrary[^}]*\} from '.\/library\.js'/.test(app), 'v205: openSongSectionInLibrary actually imported (v204 tap threw ReferenceError)');
handleChordAction(song, 'chord-chip', el({ sec: 's1', block: '0', chip: '0' }), () => {}, () => {});
const richHtml = sectionBlocksHtml(sec, { richOpen: true });
assert(richHtml.includes('v198-edit-fingering') || richHtml.includes('chord-chip-edit'),
  'section note keeps edit fingering');
console.log('v204 tap-to-section-note OK');

// v206: Practice section picker = song card sections layout (shared
// component), row tap jumps/loops, no divergent section-play rows.
{
  const fs = await import('node:fs');
  const pv = fs.readFileSync(new URL('../js/practice-view.js', import.meta.url), 'utf8');
  const card = fs.readFileSync(new URL('../js/song-card.js', import.meta.url), 'utf8');
  const sb = fs.readFileSync(new URL('../js/section-blocks.js', import.meta.url), 'utf8');
  const pr = fs.readFileSync(new URL('../js/practice.js', import.meta.url), 'utf8');
  assert(sb.includes('export function sectionsListHtml'), 'v206: shared sectionsListHtml');
  assert(pv.includes("sectionsListHtml(song, { rowAction: 'practice-section'"), 'v206: picker uses shared list');
  assert(card.includes('sectionsListHtml(song, { editing: ui.sectionEdit, controls: true })'), 'v206: card uses shared list');
  assert(!pv.includes('section-play'), 'v206: divergent picker rows gone');
  assert(pr.includes("action === 'section-check'"), 'v206: learned check works in Practice');
  console.log('v206 shared sections layout OK');
}

// v207: Practice picker has drag + delete (full controls) and is
// sized live to the small box bottom edge.
{
  const fs = await import('node:fs');
  const pv = fs.readFileSync(new URL('../js/practice-view.js', import.meta.url), 'utf8');
  const pr = fs.readFileSync(new URL('../js/practice.js', import.meta.url), 'utf8');
  assert(pv.includes("rowAction: 'practice-section', activeId: cur && cur.id, activeLoopId:"),
    'v207: picker renders drag/delete controls');
  assert(pr.includes("action === 'delete-section'"), 'v207: delete works in Practice');
  assert(pv.includes('wirePracticeSectionDrag'), 'v207: drag wired in Practice');
  assert(pv.includes('sizeSectionsOverlay') && pv.includes("'.current-section'"),
    'v207: picker sized to small box bottom');
  const { sectionsListHtml } = await import('../js/section-blocks.js');
  const rows = sectionsListHtml({ sections: [
    { id: 'a', name: 'Intro', start: '0:00', end: '0:20' },
    { id: 'b', name: 'Verse', start: '0:20', end: '0:50' },
  ] }, { rowAction: 'practice-section', controls: true });
  assert.equal((rows.match(/v186-drag-handle/g) || []).length, 2, 'v207: drag handle per row');
  assert.equal((rows.match(/delete-section/g) || []).length, 2, 'v207: delete per row');
  console.log('v207 picker drag/delete/size OK');
}

// v208: start fret numeric + immediate. "6" must label 6,7,8,9,10
// (not 60,61,62,63), draft frets offset numerically, input handler
// re-renders grid/candidates in place without a fingering edit.
{
  const { normalizeStartFret } = await import('../js/section-blocks.js');
  const { chordEditorSvg, draftFrets, handleChordEditorInput } = await import('../js/song-card.js');
  const { ui } = await import('../js/library-ui.js');
  assert.equal(normalizeStartFret('6'), 6);
  assert.equal(normalizeStartFret(''), 1);
  assert.equal(normalizeStartFret('99'), 24);
  const draft = { name: '', startFret: '6', strings: Array(6).fill(null),
    frets: [1, null, null, null, null, null], barres: [{ fret: '1', fromStr: 0, toStr: 5 }] };
  const svg = chordEditorSvg(draft);
  for (const n of [6, 7, 8, 9, 10]) assert(svg.includes(`>${n}</text>`), `v208: label ${n}`);
  assert(!svg.includes('>60</text>') && !svg.includes('>61</text>'), 'v208: no 60/61 concat labels');
  assert.deepEqual(draftFrets(draft), [6, 6, 6, 6, 6, 6], 'v208: numeric offset incl. string barre fret');
  // Immediate apply: simulate typing 6 into the field.
  ui.chordEdit = { secId: 's1', blockIndex: 0, chipIndex: null,
    draft: { name: '', startFret: 1, strings: Array(6).fill(null),
      frets: [1, 3, 3, 2, 1, 1], barres: [] } };
  const grid = { innerHTML: '' }; const cand = { innerHTML: '' };
  const nameInput = { placeholder: '' };
  const editor = { querySelector: (sel) => sel.includes('grid') ? grid
    : sel.includes('candidates') ? cand : nameInput };
  const input = { dataset: { chordField: 'startFret' }, value: '6', closest: () => editor };
  assert.equal(handleChordEditorInput(input, { sections: [] }), true);
  assert.equal(ui.chordEdit.draft.startFret, 6, 'v208: stored as number');
  assert(grid.innerHTML.includes('>6</text>') && grid.innerHTML.includes('>9</text>'),
    'v208: grid re-rendered immediately on input');
  assert(cand.innerHTML.includes('sounds like'), 'v208: analyzer re-ran immediately');
  ui.chordEdit = null;
  console.log('v208 start-fret numeric/immediate OK');
}

// v209 batch
{
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const { fretsToDiagram, chordDiagramSvg } = await import('../js/section-blocks.js');
  // (5) v210: barre NEVER inferred — preset voicings carry it,
  // custom fingerings only when explicitly saved.
  assert.equal(fretsToDiagram('Bm', [null,2,4,4,3,2]).barres.length, 1, 'v210: Bm preset barre');
  assert.equal(fretsToDiagram('Bb', [null,1,3,3,3,1]).barres.length, 1, 'v210: Bb preset barre');
  assert.equal(fretsToDiagram('F', [1,3,3,2,1,1]).barres.length, 1, 'v210: F preset barre');
  assert.equal(fretsToDiagram('C', [null,3,2,0,1,0]).barres.length, 0, 'v210: C no barre');
  assert.equal(fretsToDiagram('A', [null,0,2,2,2,0]).barres.length, 0, 'v210: A open no barre');
  // custom fingering identical to Bm preset but no barre activated
  assert.equal(fretsToDiagram('Bm', [null,2,4,4,3,2], undefined, true).barres.length, 0,
    'v210: custom no-barre stays no-barre');
  assert.equal(fretsToDiagram('Bm', [null,2,4,4,3,2], [], true).barres.length, 0,
    'v210: custom empty barres stays empty');
  // arbitrary 2-at-min shape, not a preset: no inference
  assert.equal(fretsToDiagram('X', [null,2,4,4,3,2]).barres.length, 0, 'v210: no inference');
  const explicit = fretsToDiagram('X', [null,0,2,2,2,0], [{fret:2,fromStr:2,toStr:4}], true);
  assert.equal(explicit.barres.length, 1, 'v210: explicit custom barre kept');
  assert(chordDiagramSvg(fretsToDiagram('Bm',[null,2,4,4,3,2]), 'tiny').includes('<rect'),
    'v210: preset barre rect in tiny strip diagram');
  assert(!chordDiagramSvg(fretsToDiagram('Bm',[null,2,4,4,3,2], undefined, true), 'tiny').includes('#9060cc'),
    'v210: custom no-barre has no barre rect');
  const app = read('../js/app.js'); const card = read('../js/song-card.js');
  const css = read('../styles.css');
  assert(app.includes("classList.contains('v188-start-fret')") && app.includes('.select()'),
    'v209: start fret select-all on tap');
  assert(card.includes("data-action=\"book-layer\"") && card.includes('v209-book-tabs'),
    'v209: filters in section edit fullscreen');
  assert(css.includes('.v198-candidates { flex-wrap: nowrap; overflow-x: auto'),
    'v209: sounds-like one scrollable row');
  assert(css.includes('height: 40px'), 'v209: fixed candidates height, no diagram shift');
  assert(app.includes("closest('.v186-drag-handle')) return"),
    'v209: drag handle click never opens notes');
  assert(app.includes('sectionNoteFromPractice') && app.includes("switchTab('practice')"),
    'v209: close returns to Practice');
  // (3) centered: fretboard span centered in svg width
  const { chordEditorSvg } = await import('../js/song-card.js');
  const svg = chordEditorSvg({ name:'F', startFret:1, strings:Array(6).fill(null),
    frets:[1,3,3,2,1,1], barres:[{fret:1,fromStr:0,toStr:5}] });
  const w = Number(svg.match(/width="([\d.]+)"/)[1]);
  assert.equal(w, 324, 'v210: editor svg width (wide barre-pill gutter)');
  // v210: barre pill clear of first-string dots (cx=72, r=12 -> 60)
  assert(svg.includes('width="42" height="26" rx="13"'), 'v210: barre pill rendered');
  assert(svg.includes('data-action="chord-barre"'), 'v210: barre tap target');
  console.log('v209/v210 batch OK');
}

// v211: Chords rename, default all diagrams, tap-empty unselect,
// suggestions from memory (current song voicing first), diagram reorder.
{
  const { chordMemory, chordSuggestions } =
    await import('../js/section-blocks.js');
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert(read('../js/practice-view.js').includes("['play', 'Chords']"), 'v211: Chords tab small box');
  assert(read('../js/song-card.js').includes("['play', 'Chords']"), 'v211: Chords tab fullscreen');
  assert(!read('../js/practice-view.js').includes("'Play'"), 'v211: no Play label');
  // selected single: empty detailed area carries close action
  chipUi.openKey = 's1|0|1';
  const single = sectionBlocksHtml(sec, { displayOnly: true, only: ['chords'] });
  assert(single.includes('v202-bottom" data-action="chord-chip-close"'),
    'v211: tap empty detailed diagram unselects');
  const richSingle = sectionBlocksHtml(sec, { richOpen: true });
  assert(richSingle.includes('v198-popup" data-action="chord-chip-close"'),
    'v211: tap empty popup unselects');
  chipUi.openKey = null;
  assert(sectionBlocksHtml(sec, { displayOnly: true, only: ['chords'] }).includes('v203-strip'),
    'v211: default strip all diagrams');
  // memory: current song voicing prioritized over other song
  const cur = { id: 'cur', sections: [{ id: 'a', blocks: [{ type: 'chords', leftover: [],
    chips: [{ name: 'Am7', voicing: { frets: [5,7,5,5,5,5], custom: true } }] }] }] };
  const other = { id: 'oth', sections: [{ id: 'b', blocks: [{ type: 'chords', leftover: [],
    chips: [{ name: 'Am7', voicing: { frets: [null,0,2,0,1,0] } },
            { name: 'Am9', voicing: { frets: [null,0,2,4,1,0] } },
            { name: 'G7', voicing: { frets: [3,2,0,0,0,1] } }] }] }] };
  const mem = chordMemory([other, cur], cur);
  assert.equal(mem[0].name, 'Am7'); assert.equal(mem[0].current, true);
  assert.deepEqual(mem[0].voicing.frets, [5,7,5,5,5,5], 'v211: current voicing wins');
  assert.deepEqual(chordSuggestions(mem, 'Am').map((m) => m.name), ['Am7', 'Am9']);
  assert.deepEqual(chordSuggestions(mem, 'Am7'), [], 'exact match not suggested');
  // v214: remembered voicing reuse now lives in the editor name search
  // reorder diagrams persists chip order
  const namesBefore = sec.blocks[0].chips.map((c) => c.name);
  let reorderSaved = 0;
  assert.equal(handleChordAction(song, 'chord-reorder',
    el({ sec: 's1', block: '0', from: '0', to: '2' }), () => reorderSaved++, () => {}), true);
  assert.deepEqual(sec.blocks[0].chips.map((c) => c.name),
    [namesBefore[1], namesBefore[2], namesBefore[0]], 'v211: reorder applied');
  assert.equal(reorderSaved, 1, 'v211: reorder saved');
  assert(read('../js/app.js').includes("closest('.v203-cell, .v198-all-cell')"),
    'v211: diagram drag wired');
  console.log('v211 chords/default/suggest/reorder OK');
}

// v212: barre toggle — v211 tap-outside unselect must not swallow
// editor SVG taps (№ pill/dots/head are rects, not buttons).
{
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert(app.includes("closest('.v188-editor, .v203-chord-editor,"),
    'v212: editor excluded from unselect intercept');
  assert(app.includes("'.v198-chip.sel:not(.v188-editor .v198-chip)'"),
    'v212: candidate chip in editor is not the selected pill');
  console.log('v212 barre toggle intercept OK');
}

// v214: one add-chord button, two-way name<->diagram, pill context,
// empty layer -> creator.
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const blocks = read('../js/section-blocks.js');
  assert(!blocks.includes('v198-add-form'), 'v214: no separate add search bar');
  assert(blocks.includes('＋ Chords'), 'v217: one add chord button in add row');
  const card = read('../js/song-card.js');
  assert(card.includes('chord-search-pick') && card.includes('applyChordNameToDraft'),
    'v214: name search changes diagram');
  assert(card.includes('renameDraftFromFingering'), 'v214: fingering changes name');
  assert(read('../js/practice-view.js').includes('data-layer="${layer}" data-create="${layerEmpty}"'),
    'v214: box carries pill + empty context');
  assert(read('../js/library.js').includes('ui.bookLayer = layer'),
    'v214: fullscreen same pill active');
  assert(card.includes('openSectionCreator'), 'v214: empty -> creator');
  const { curatedChordNames } = await import('../js/chord-chips.js');
  assert(curatedChordNames('Am').includes('Am7'), 'v214: curated suggestions');
  console.log('v214 add-chord/context/creator OK');
}

// v215: add/edit same page; voicing switch right of diagram in both.
{
  const { readFileSync } = await import('node:fs');
  const card = readFileSync(new URL('../js/song-card.js', import.meta.url), 'utf8');
  assert(card.includes('v215-grid-row') && card.includes('v215-voicing-side'),
    'v215: voicing switch right of diagram');
  assert(card.includes('draftVoicings(song, d)'),
    'v215: draft-driven voicings (add + edit)');
  assert(!card.includes('chipVoicings(chip)'),
    'v215: no edit-only voicing row');
  assert(card.includes("ui.chordEdit.chipIndex !== null"),
    'v215: delete only in edit');
  console.log('v215 add/edit unified + voicing side OK');
}

// v216: ONE add-chord button; voicing switch survives rename.
{
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const blocks = read('../js/section-blocks.js');
  assert(blocks.includes('＋ Chords'), 'v217: + Chords back in add row');
  assert(!blocks.includes('＋ add chord'),
    'v217: standalone add chord inside block removed');
  const card = read('../js/song-card.js');
  assert(card.includes('chordEditorGridHtml(song, nd)'),
    'v216: rename re-renders grid WITH voicing column');
  assert(!card.includes('grid.innerHTML = chordEditorSvg(nd)'),
    'v216: rename no longer wipes voicing switch');
  assert(card.includes('chordEditorGridHtml(song, d)'),
    'v216: start-fret update keeps voicing column');
  const { sectionBlocksHtml } = await import('../js/section-blocks.js');
  const sec = { id: 's1', blocks: [{ type: 'chords', chips: [], leftover: [] }] };
  const html = sectionBlocksHtml(sec, { richOpen: true, only: ['chords', 'notes'] });
  assert((html.match(/＋ Chords/g) || []).length === 1
    && html.indexOf('＋ Notes') < html.indexOf('＋ Chords'),
    'v217: exactly one, beside Notes');
  const sec2 = { id: 's2', blocks: [] };
  const html2 = sectionBlocksHtml(sec2, { richOpen: true, only: ['chords', 'notes'] });
  assert((html2.match(/＋ Chords/g) || []).length === 1,
    'v217: one button when no chords block yet');
  console.log('v217 button beside Notes + voicing survives rename OK');
}

// v218: saving first chord from empty section. ensureBlocks must
// not reassign sec.blocks — openSectionCreator holds the array,
// checks chordsBlock() (which re-runs ensureBlocks), then pushes;
// a reassigned array made the push land in a stale copy and the
// editor got blockIndex -1, so Save silently did nothing.
{
  const { ensureBlocks, chordsBlock } = await import('../js/section-blocks.js');
  const sec = { id: 'empty', blocks: [] };
  const blocks = ensureBlocks(sec);
  if (!chordsBlock(sec)) blocks.push({ type: 'chords', chips: [], leftover: [] });
  assert(sec.blocks.length === 1 && sec.blocks[0].type === 'chords',
    'v218: creator push lands in sec.blocks');
  assert(blocks.indexOf(chordsBlock(sec)) === 0,
    'v218: editor blockIndex is 0, not -1');
  console.log('v218 empty-section first chord save OK');
}
