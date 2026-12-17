// Shared section blocks editor (v197): ONE editor component rendered
// in two places — the song card book page and Practice NOW PLAYING —
// editing the same sec.blocks, the single source of truth.
// sec.note/sec.chords are only a derived cache (syncSecFromBlocks)
// for readers like search; they are never edited directly.

import { esc } from './library-ui.js';

// Book blocks: notes/chords live inside section pages (lick + chord-diagram
// blocks come with those editors). Migrate legacy sec.note/sec.chords once.
export function ensureBlocks(sec) {
  if (Array.isArray(sec.blocks)) return sec.blocks;
  sec.blocks = [];
  const note = sec.note || sec.notes || '';
  if (note.trim()) sec.blocks.push({ type: 'notes', text: note });
  if ((sec.chords || '').trim()) sec.blocks.push({ type: 'chords', text: sec.chords });
  return sec.blocks;
}

export function syncSecFromBlocks(sec) {
  const blocks = sec.blocks || [];
  const notes = blocks.find((b) => b.type === 'notes');
  const chords = blocks.find((b) => b.type === 'chords');
  sec.notes = notes ? notes.text : '';
  sec.note = sec.notes; // Practice reads sec.note / sec.chords
  sec.chords = chords ? chords.text : '';
}

export const emptyLick = () => ({ name: '', tuning: 'EADGBe', beats: Array.from({ length: 4 }, () => Array(6).fill(null)), notes: '' });
export const emptyChord = () => ({ name: '', startFret: 1, strings: Array(6).fill(null), frets: Array(6).fill(null), barres: [] });
const LICK_TUNINGS = {
  EADGBe: ['e', 'B', 'G', 'D', 'A', 'E'],
  DADGBe: ['e', 'B', 'G', 'D', 'A', 'D'],
  EbAbDbGbBbeb: ['eb', 'Bb', 'Gb', 'Db', 'Ab', 'Eb'],
  DGCFAd: ['d', 'A', 'F', 'C', 'G', 'D'],
  DADGBd: ['d', 'B', 'G', 'D', 'A', 'D'],
};
const lickStrings = (tuning) => LICK_TUNINGS[tuning] || String(tuning || 'EADGBe').split('').reverse();

export function lickTabText(lick) {
  const strings = lickStrings(lick.tuning || 'EADGBe');
  const beats = lick.beats || [];
  if (!beats.length) return strings.map((x) => `${x}|`).join('\n');
  const widths = beats.map((beat) => Math.max(2, ...beat.map((v) => (v !== null && v !== '' ? String(v).length : 1))));
  return strings.map((str, si) => {
    const cells = beats.map((beat, bi) => {
      const v = beat[si]; const w = widths[bi];
      return v !== null && v !== '' ? String(v).padEnd(w, '-') : '-'.repeat(w);
    }).join('-');
    return `${str.padStart(2, '.')}|${cells}-|`;
  }).join('\n');
}

function lickBlockHtml(b, i) {
  const lick = b.lick || emptyLick();
  return `<div class="v188-lick-block" data-action="lick-open" data-index="${i}" role="button">
    <div class="v188-block-head"><span class="v188-lick-name">🎸 ${esc(lick.name || 'Unnamed lick')}</span>
      <span class="v188-dim">${(lick.beats || []).length} beats</span></div>
    <pre class="v188-tab">${esc(lickTabText(lick))}</pre>
    ${lick.notes ? `<div class="v188-lick-notes">${esc(lick.notes)}</div>` : ''}
  </div>`;
}

// Chord diagram SVG (old renderChordDiagramHTML). strings[0]=low E.
export function chordDiagramSvg(chord, mini = false) {
  const CELL = mini ? 14 : 20; const HEAD = mini ? 16 : 22; const NUM_F = 5;
  const w = 6 * CELL + (mini ? 8 : 16); const h = HEAD + NUM_F * CELL + (mini ? 8 : 14);
  const ox = mini ? 4 : 8; const oy = HEAD;
  let s = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">`;
  s += `<line x1="${ox}" y1="${oy}" x2="${ox + 5 * CELL}" y2="${oy}" stroke="#888" stroke-width="${mini ? 2 : 3}"/>`;
  for (let f = 1; f <= NUM_F; f++) s += `<line x1="${ox}" y1="${oy + f * CELL}" x2="${ox + 5 * CELL}" y2="${oy + f * CELL}" stroke="#2a2a2a"/>`;
  for (let st = 0; st < 6; st++) s += `<line x1="${ox + st * CELL}" y1="${oy}" x2="${ox + st * CELL}" y2="${oy + NUM_F * CELL}" stroke="#333" stroke-width="1.2"/>`;
  for (let st = 0; st < 6; st++) {
    const v = (chord.strings || [])[st]; const cx = ox + st * CELL; const cy = oy - HEAD / 2; const r = mini ? 4 : 6;
    if (v === 'o') s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#aaa" stroke-width="1.5"/>`;
    else if (v === 'x') s += `<line x1="${cx - r}" y1="${cy - r}" x2="${cx + r}" y2="${cy + r}" stroke="#666" stroke-width="1.5"/><line x1="${cx + r}" y1="${cy - r}" x2="${cx - r}" y2="${cy + r}" stroke="#666" stroke-width="1.5"/>`;
  }
  (chord.barres || []).forEach((b) => {
    const x1 = ox + b.fromStr * CELL; const x2 = ox + b.toStr * CELL; const cy = oy + (b.fret - 1) * CELL + CELL / 2;
    s += `<rect x="${x1 - CELL / 2 + 2}" y="${cy - CELL / 2 + 3}" width="${x2 - x1 + CELL - 4}" height="${CELL - 6}" rx="${CELL / 2}" fill="#9060cc"/>`;
  });
  for (let st = 0; st < 6; st++) {
    const f = (chord.frets || [])[st];
    if (f !== null && f !== undefined && f >= 1 && f <= NUM_F) {
      s += `<circle cx="${ox + st * CELL}" cy="${oy + (f - 1) * CELL + CELL / 2}" r="${mini ? 4 : 7}" fill="#c9a0ff"/>`;
    }
  }
  if ((chord.startFret || 1) > 1 && !mini) s += `<text x="${ox - 4}" y="${oy + CELL / 2 + 4}" text-anchor="end" font-size="9" fill="#888">${chord.startFret}fr</text>`;
  return `${s}</svg>`;
}

function chordBlockHtml(b, i) {
  const chord = b.chord || emptyChord();
  return `<div class="v188-chord-block" data-action="chord-open" data-index="${i}" role="button">
    ${chordDiagramSvg(chord)}
    <span class="v188-chord-name">${esc(chord.name || '?')}</span>
  </div>`;
}


// The editor itself. opts.add: which add buttons to show
// ('notes'|'lick'|'chord'|'chords'); opts.richOpen: lick/chord
// blocks tappable to open their editors (song card; Practice shows
// them read-only to stay calm, same rendering).
export function sectionBlocksHtml(sec, opts = {}) {
  const add = opts.add || ['notes', 'lick', 'chord', 'chords'];
  const blocks = ensureBlocks(sec);
  let body = blocks.map((b, i) => {
    if (b.type === 'lick') return opts.richOpen ? lickBlockHtml(b, i)
      : lickBlockHtml(b, i).replace(' data-action="lick-open"', '').replace(' role="button"', '');
    if (b.type === 'chord') return opts.richOpen ? chordBlockHtml(b, i)
      : chordBlockHtml(b, i).replace(' data-action="chord-open"', '').replace(' role="button"', '');
    return `<div class="v184-block">
        <div class="v184-block-label">${b.type === 'chords' ? 'Chords' : 'Notes'}</div>
        <textarea class="song-notes v184-block-text" data-block-section="${sec.id}"
          data-block-index="${i}" placeholder="${b.type === 'chords' ? 'Am – F – C – G' : 'Notes…'}">${esc(b.text)}</textarea>
      </div>`;
  }).join('')
    || '<p class="empty-line small">Nothing here yet.</p>';
  const btn = {
    notes: '<button class="v184-add-block" data-action="book-add-notes">＋ Notes</button>',
    lick: '<button class="v184-add-block lick" data-action="book-add-lick">🎸 ＋ Lick</button>',
    chord: '<button class="v184-add-block chord" data-action="book-add-chord">𝄖 ＋ Chord</button>',
    chords: '<button class="v184-add-block chords" data-action="book-add-chords">＋ Chords</button>',
  };
  body += `<div class="v184-add-blocks">${add.map((k) => btn[k]).join('')}</div>`;
  return body;
}

// Shared input handler for block textareas, both screens.
// Returns true when the input was a block edit.
export function handleBlockInput(song, el, save) {
  if (!song || !el.dataset || !el.dataset.blockSection) return false;
  const sec = (song.sections || []).find((x) => x.id === el.dataset.blockSection);
  if (sec) {
    ensureBlocks(sec);
    const block = sec.blocks[Number(el.dataset.blockIndex)];
    if (block) { block.text = el.value; syncSecFromBlocks(sec); save(); }
  }
  return true;
}
