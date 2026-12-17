// Shared section blocks editor (v197, chord chips v198): ONE editor
// component rendered in two places — the song card book page and
// Practice NOW PLAYING — editing the same sec.blocks, the single
// source of truth. sec.note/sec.chords are only a derived cache
// (syncSecFromBlocks) for readers like search; never edited directly.
// Chords are chips {name, voicing:{frets, custom?}} per section
// (per-song voicings); plain-text chords and old chord-diagram
// blocks migrate into chips in ensureBlocks, unparseable text is
// kept as block.leftover so nothing is lost.

import { esc } from './library-ui.js';
import {
  parseChordText, parseChordName, voicingsFor, chipVoicings, chipVoicingIndex,
} from './chord-chips.js';
import { analyzeChord } from './chord-analyzer.js';

// v208: start fret is always a number (clamped 1..24). Input fields
// hand us strings; "6" + 1 === "61" was the 60/61/62 label bug.
export function normalizeStartFret(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(24, Math.max(1, n)) : 1;
}

// Old chord-diagram block -> chip with that fingering as custom voicing.
function chipFromDiagram(chord) {
  const start = normalizeStartFret(chord.startFret);
  const frets = Array(6).fill(null);
  (chord.strings || []).forEach((v, i) => {
    if (v === 'o') frets[i] = 0;
    else if (v === 'x') frets[i] = null;
  });
  (chord.frets || []).forEach((v, i) => {
    if (v !== null && v !== undefined) frets[i] = start + Number(v) - 1;
  });
  (chord.barres || []).forEach((b) => {
    for (let i = b.fromStr; i <= b.toStr; i++) {
      if (frets[i] === null) frets[i] = start + Number(b.fret) - 1;
    }
  });
  const barres = (chord.barres || []).map((b) => ({
    fret: start + Number(b.fret) - 1, fromStr: b.fromStr, toStr: b.toStr }));
  return { name: chord.name || '?',
    voicing: { frets, custom: true, ...(barres.length ? { barres } : {}) } };
}

export function ensureBlocks(sec) {
  if (!Array.isArray(sec.blocks)) {
    sec.blocks = [];
    const note = sec.note || sec.notes || '';
    if (note.trim()) sec.blocks.push({ type: 'notes', text: note });
    if ((sec.chords || '').trim()) {
      const { chips, leftover } = parseChordText(sec.chords);
      sec.blocks.push({ type: 'chords', chips, leftover });
    }
    return sec.blocks;
  }
  // v198 migration, idempotent: text chords + diagram blocks -> chips.
  // v218: mutate in place — never reassign sec.blocks, or callers
  // holding the array (openSectionCreator) push into a stale copy
  // and the new block (and its first saved chord) silently vanishes.
  const migrated = sec.blocks.map((b) => {
    if (b.type === 'chords' && !Array.isArray(b.chips)) {
      const { chips, leftover } = parseChordText(b.text || '');
      return { type: 'chords', chips, leftover };
    }
    if (b.type === 'chord' && b.chord) {
      return { type: 'chords', chips: [chipFromDiagram(b.chord)], leftover: [] };
    }
    if (b.type === 'chords' && !Array.isArray(b.leftover)) b.leftover = [];
    return b;
  });
  sec.blocks.splice(0, sec.blocks.length, ...migrated);
  // v199: merge duplicate chords blocks into the first (one row only).
  const first = sec.blocks.find((b) => b.type === 'chords');
  if (first) {
    const kept = sec.blocks.filter((b) => {
      if (b.type !== 'chords' || b === first) return true;
      first.chips = [...(first.chips || []), ...(b.chips || [])];
      first.leftover = [...(first.leftover || []), ...(b.leftover || [])];
      return false;
    });
    sec.blocks.splice(0, sec.blocks.length, ...kept);
  }
  return sec.blocks;
}

export function syncSecFromBlocks(sec) {
  const blocks = sec.blocks || [];
  const notes = blocks.find((b) => b.type === 'notes');
  sec.notes = notes ? notes.text : '';
  sec.note = sec.notes;
  sec.chords = blocks.filter((b) => b.type === 'chords')
    .flatMap((b) => [...(b.chips || []).map((c) => c.name), ...(b.leftover || [])])
    .join(' ');
}

export function chordsBlock(sec) {
  return ensureBlocks(sec).find((b) => b.type === 'chords') || null;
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
  // v202: 'tiny' = even smaller than preview-all mini, for the
  // NOW PLAYING bottom half. Big diagram stays editing/fullscreen.
  const tiny = mini === 'tiny';
  const CELL = tiny ? 10 : mini ? 14 : 20; const HEAD = tiny ? 12 : mini ? 16 : 22;
  const NUM_F = Math.max(5, ...(chord.frets || []).filter((v) => v != null).map(Number), 5);
  const w = 6 * CELL + (mini ? 8 : 16); const h = HEAD + NUM_F * CELL + (tiny ? 4 : mini ? 8 : 14);
  const ox = mini ? 4 : 8; const oy = HEAD;
  let s = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block">`;
  s += `<line x1="${ox}" y1="${oy}" x2="${ox + 5 * CELL}" y2="${oy}" stroke="#888" stroke-width="${mini ? 2 : 3}"/>`;
  for (let f = 1; f <= NUM_F; f++) s += `<line x1="${ox}" y1="${oy + f * CELL}" x2="${ox + 5 * CELL}" y2="${oy + f * CELL}" stroke="#2a2a2a"/>`;
  for (let st = 0; st < 6; st++) s += `<line x1="${ox + st * CELL}" y1="${oy}" x2="${ox + st * CELL}" y2="${oy + NUM_F * CELL}" stroke="#333" stroke-width="1.2"/>`;
  for (let st = 0; st < 6; st++) {
    const v = (chord.strings || [])[st]; const cx = ox + st * CELL; const cy = oy - HEAD / 2; const r = tiny ? 3 : mini ? 4 : 6;
    if (v === 'o') s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#aaa" stroke-width="1.5"/>`;
    else if (v === 'x') s += `<line x1="${cx - r}" y1="${cy - r}" x2="${cx + r}" y2="${cy + r}" stroke="#666" stroke-width="1.5"/><line x1="${cx + r}" y1="${cy - r}" x2="${cx - r}" y2="${cy + r}" stroke="#666" stroke-width="1.5"/>`;
  }
  (chord.barres || []).forEach((b) => {
    const x1 = ox + b.fromStr * CELL; const x2 = ox + b.toStr * CELL; const cy = oy + (Number(b.fret) - 1) * CELL + CELL / 2;
    s += `<rect x="${x1 - CELL / 2 + 2}" y="${cy - CELL / 2 + 3}" width="${x2 - x1 + CELL - 4}" height="${CELL - 6}" rx="${CELL / 2}" fill="#9060cc"/>`;
  });
  for (let st = 0; st < 6; st++) {
    const f = Number((chord.frets || [])[st]);
    if (f !== null && f !== undefined && f >= 1 && f <= NUM_F) {
      s += `<circle cx="${ox + st * CELL}" cy="${oy + (f - 1) * CELL + CELL / 2}" r="${tiny ? 3.5 : mini ? 4 : 7}" fill="#c9a0ff"/>`;
    }
  }
  const startFret = normalizeStartFret(chord.startFret);
  if (startFret > 1 && !mini) s += `<text x="${ox - 4}" y="${oy + CELL / 2 + 4}" text-anchor="end" font-size="9" fill="#888">${startFret}fr</text>`;
  return `${s}</svg>`;
}

function chordBlockHtml(b, i) {
  const chord = b.chord || emptyChord();
  return `<div class="v188-chord-block" data-action="chord-open" data-index="${i}" role="button">
    ${chordDiagramSvg(chord)}
    <span class="v188-chord-name">${esc(chord.name || '?')}</span>
  </div>`;
}



// --- Chord chips (v198) ---

// Ephemeral chip UI state, shared by card + Practice rendering.
export const chipUi = { openKey: null, previewKeys: new Set(), createTarget: null };
const blockKey = (sec, i) => `${sec.id}|${i}`;

// Chip frets -> diagram object for chordDiagramSvg.
// v210: barre is NEVER inferred from a fingering (v209 inference
// reverted — it forced barres Andrew never activated). A barre
// renders only when explicitly saved on the chip (editor), or when
// the fingering is a preset/curated voicing that carries one.
// Custom fingerings (custom=true) use saved barres only.
export function fretsToDiagram(name, frets, savedBarres, custom = false) {
  const pos = (frets || []).filter((x) => x !== null && x > 0);
  const hasOpen = (frets || []).some((x) => x === 0);
  const startFret = !pos.length || hasOpen || Math.min(...pos) <= 1
    ? 1 : Math.min(...pos);
  const strings = (frets || []).map((x) => (x === null ? 'x' : x === 0 ? 'o' : null));
  const rel = (frets || []).map((x) => (x !== null && x > 0 ? x - startFret + 1 : null));
  let abs = [];
  if (Array.isArray(savedBarres) && savedBarres.length) {
    abs = savedBarres;
  } else if (!custom) {
    const parsed = parseChordName(name);
    const key = (frets || []).join(',');
    const preset = parsed && voicingsFor(parsed)
      .find((v) => v.frets.join(',') === key);
    if (preset && preset.barres) abs = preset.barres;
  }
  const barres = abs.map((b) => ({
    fret: Number(b.fret) - startFret + 1,
    fromStr: b.fromStr, toStr: b.toStr,
  })).filter((b) => b.fret >= 1);
  return { name, startFret, strings, frets: rel, barres };
}

function chipNotes(chip) {
  const frets = chip.voicing && chip.voicing.frets;
  if (!frets) return '';
  const { candidates, notes } = analyzeChord(frets);
  const match = candidates.find((c) => c.name === chip.name);
  return (match ? match.notes : notes).join(' ');
}

function chipDiagramHtml(sec, blockIdx, chipIdx, chip, mini = false) {
  const frets = chip.voicing && chip.voicing.frets;
  if (!frets) return '<p class="empty-line small">No diagram yet.</p>';
  return chordDiagramSvg(fretsToDiagram(chip.name, frets, chip.voicing.barres, !!chip.voicing.custom), mini);
}

function voicingArrows(sec, blockIdx, chipIdx, chip) {
  const list = chipVoicings(chip);
  if (list.length < 2) return '';
  const idx = chipVoicingIndex(chip);
  const attrs = `data-sec="${sec.id}" data-block="${blockIdx}" data-chip="${chipIdx}"`;
  return `<span class="v198-voicing-nav">
    <button class="v198-arrow" data-action="chord-voicing" data-dir="-1" ${attrs} aria-label="Previous voicing">‹</button>
    <span class="v188-dim">voicing ${idx + 1}/${list.length}${list[idx] && list[idx].kind === 'custom' ? ' · yours' : ''}</span>
    <button class="v198-arrow" data-action="chord-voicing" data-dir="1" ${attrs} aria-label="Next voicing">›</button>
  </span>`;
}

function chordsBlockHtml(sec, b, i, opts) {
  const chips = b.chips || [];
  const key = blockKey(sec, i);
  const openIdx = chipUi.openKey && chipUi.openKey.startsWith(`${key}|`)
    ? Number(chipUi.openKey.split('|')[2]) : null;
  const chipBtns = chips.map((chip, ci) => `<button class="v198-chip${ci === openIdx ? ' sel' : ''}"
      data-action="chord-chip" data-sec="${sec.id}" data-block="${i}" data-chip="${ci}">${esc(chip.name)}</button>`).join('');
  let popup = '';
  if (opts.displayOnly && chips.length && openIdx === null) {
    // v203 NOW PLAYING bottom half, default state: strip of small
    // diagrams in chip order (duplicates kept), tiny name above
    // each, ~5 visible, sideways scroll for more. This replaces
    // the ▦ preview-all in NOW PLAYING. Tap a diagram (or chip)
    // to show only that chord.
    popup = `<div class="v203-strip">${chips.map((chip, ci) => `
      <button class="v203-cell" data-action="chord-chip" data-sec="${sec.id}"
          data-block="${i}" data-chip="${ci}" title="Show ${esc(chip.name)}">
        <span class="v203-cell-name">${esc(chip.name)}</span>
        ${chipDiagramHtml(sec, i, ci, chip, 'tiny')}
      </button>`).join('')}
    </div>`;
  } else if (openIdx !== null && chips[openIdx]) {
    const chip = chips[openIdx];
    if (opts.displayOnly) {
      // v203 NOW PLAYING bottom half, single-chord state: only
      // this chord — diagram + name + notes, no voicing info, no
      // ✕ (tap the chip again to go back to the strip). Tapping
      // the diagram opens the chord editor (fingering + voicing).
      popup = `<div class="v202-bottom" data-action="chord-chip-close" data-sec="${sec.id}"
          data-block="${i}" data-chip="${openIdx}" title="Tap empty space to show all chords">
        <button class="v202-bottom-diagram v203-diagram-btn" data-action="chord-chip-edit"
            data-sec="${sec.id}" data-block="${i}" data-chip="${openIdx}"
            title="Tap diagram to edit"
            aria-label="Edit ${esc(chip.name)} fingering and voicing">${chipDiagramHtml(sec, i, openIdx, chip, 'tiny')}</button>
        <div class="v202-bottom-info">
          <div><b>${esc(chip.name)}</b> <span class="v188-dim">${esc(chipNotes(chip))}</span></div>
          <div class="v188-dim v203-edit-hint">tap diagram to edit</div>
        </div>
      </div>`;
    } else {
      popup = `<div class="v198-popup" data-action="chord-chip-close" data-sec="${sec.id}"
          data-block="${i}" data-chip="${openIdx}" title="Tap empty space to show all chords">
        <div class="v198-popup-head"><b>${esc(chip.name)}</b>
          <span class="v188-dim">${esc(chipNotes(chip))}</span>
          ${voicingArrows(sec, i, openIdx, chip)}
          <button class="v198-chip-x" data-action="chord-chip-close" data-sec="${sec.id}"
            data-block="${i}" data-chip="${openIdx}" aria-label="Close">✕ Close</button>
        </div>
        <div class="v198-popup-diagram">${chipDiagramHtml(sec, i, openIdx, chip)}</div>
        ${opts.richOpen ? `<button class="v198-edit-fingering" data-action="chord-chip-edit"
          data-sec="${sec.id}" data-block="${i}" data-chip="${openIdx}">✎ edit fingering</button>` : ''}
      </div>`;
    }
  }
  // v211: default view ALWAYS shows all chord diagrams (strip in
  // NOW PLAYING above; grid here), in chip order, duplicates kept.
  // Selecting a pill shows only that chord; tapping outside / on
  // empty space in the detailed diagram unselects back to all.
  // Long-press a little diagram and drag to reorder (app.js).
  let all = '';
  if (!opts.displayOnly && openIdx === null && chips.length) {
    const cells = chips.map((chip, ci) => `<div class="v198-all-cell" data-sec="${sec.id}"
          data-block="${i}" data-chip="${ci}">
          <b>${esc(chip.name)}</b>
          <button class="v198-all-diagram" data-action="chord-chip"
            data-sec="${sec.id}" data-block="${i}" data-chip="${ci}"
            title="Show ${esc(chip.name)}">${chipDiagramHtml(sec, i, ci, chip, true)}</button>
          ${voicingArrows(sec, i, ci, chip)}
        </div>`).join('');
    all = `<div class="v198-all">${cells}</div>
      <p class="v188-dim v198-all-hint">tap a diagram for details · long-press + drag to reorder</p>`;
  }
  return `<div class="v184-block v198-chords">
    ${opts.displayOnly ? '' : '<div class="v184-block-label">Chords</div>'}
    <div class="v198-chip-row">
      ${chipBtns || '<span class="v188-dim">No chords yet</span>'}
    </div>
    ${popup}${all}
    ${(b.leftover || []).length ? `<p class="v198-leftover">${esc(b.leftover.join(' '))}</p>` : ''}
  </div>`;
}

// Shared chord-chip actions for card + Practice. Returns true when
// handled, 'create'/'edit' when the card must open the fretboard
// editor (target in chipUi.createTarget), false otherwise.
export function handleChordAction(song, action, el, save, rerender) {
  if (!action.startsWith('chord-')) return false;
  const sec = (song.sections || []).find((x) => x.id === el.dataset.sec);
  if (!sec) return false;
  const block = ensureBlocks(sec)[Number(el.dataset.block)];
  if (!block || block.type !== 'chords') return false;
  const chipIdx = Number(el.dataset.chip);
  const chip = (block.chips || [])[chipIdx];
  const key = blockKey(sec, Number(el.dataset.block));

  if (action === 'chord-reorder') {
    // v211: drag little diagrams to reorder chips, persisted.
    const from = Number(el.dataset.from); const to = Number(el.dataset.to);
    const chips = block.chips || [];
    if (Number.isInteger(from) && Number.isInteger(to)
      && from >= 0 && to >= 0 && from < chips.length && to < chips.length
      && from !== to) {
      const [moved] = chips.splice(from, 1);
      chips.splice(to, 0, moved);
      chipUi.openKey = null;
      syncSecFromBlocks(sec);
      save();
    }
    rerender();
    return true;
  }
  if (action === 'chord-chip') {
    const k = `${key}|${chipIdx}`;
    chipUi.openKey = chipUi.openKey === k ? null : k;
    rerender();
    return true;
  }
  if (action === 'chord-preview-all') {
    if (chipUi.previewKeys.has(key)) chipUi.previewKeys.delete(key);
    else chipUi.previewKeys.add(key);
    rerender();
    return true;
  }
  if (action === 'chord-voicing' && chip) {
    const list = chipVoicings(chip);
    if (list.length > 1) {
      const next = list[(chipVoicingIndex(chip) + Number(el.dataset.dir) + list.length) % list.length];
      chip.voicing = { frets: [...next.frets], ...(next.kind === 'custom' ? { custom: true } : {}),
        ...(next.barres ? { barres: next.barres } : {}) };
      syncSecFromBlocks(sec);
      save();
    }
    rerender();
    return true;
  }
  if (action === 'chord-chip-close') {
    chipUi.openKey = null;
    rerender();
    return true;
  }
  if (action === 'chord-chip-remove' && chip) {
    block.chips.splice(chipIdx, 1);
    chipUi.openKey = null;
    syncSecFromBlocks(sec);
    save();
    rerender();
    return true;
  }
  if (action === 'chord-create-chip') {
    chipUi.createTarget = { secId: sec.id, blockIndex: Number(el.dataset.block), chipIndex: null };
    return 'create';
  }
  if (action === 'chord-chip-edit' && chip) {
    chipUi.createTarget = { secId: sec.id, blockIndex: Number(el.dataset.block), chipIndex: chipIdx };
    return 'edit';
  }
  return false;
}

// v211: chords from memory — every chip ever used, current song
// first (its voicing wins), then other songs by frequency.
export function chordMemory(songs, currentSong) {
  const byName = new Map();
  const scan = (song, current) => {
    for (const sec of song.sections || []) {
      for (const b of ensureBlocks(sec)) {
        if (b.type !== 'chords') continue;
        for (const chip of b.chips || []) {
          if (!chip.name || !chip.voicing) continue;
          const prev = byName.get(chip.name);
          if (!prev) {
            byName.set(chip.name, { name: chip.name, voicing: chip.voicing,
              current: !!current, count: 1 });
          } else {
            prev.count += 1;
            if (current && !prev.current) {
              prev.voicing = chip.voicing; prev.current = true;
            }
          }
        }
      }
    }
  };
  if (currentSong) scan(currentSong, true);
  for (const song of songs || []) if (song !== currentSong) scan(song, false);
  return [...byName.values()].sort((a, b) =>
    (b.current - a.current) || (b.count - a.count) || a.name.localeCompare(b.name));
}

export function chordSuggestions(memory, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  return (memory || []).filter((m) => m.name.toLowerCase().startsWith(q)
    && m.name.toLowerCase() !== q).slice(0, 8);
}

// The editor itself. opts.add: which add buttons to show
// ('notes'|'lick'|'chords'); opts.richOpen: lick blocks tappable +
// create/edit chord fingering (song card). opts.displayOnly (v201,
// Practice NOW PLAYING): display + tap only — no add form/buttons,
// notes render as text; adding/editing happens on the song card.
// opts.empty: quiet empty-state text when nothing renders.
export function sectionBlocksHtml(sec, opts = {}) {
  const add = opts.add || ['notes', 'lick', 'chords'];
  const blocks = ensureBlocks(sec);
  const only = opts.only || null;
  let chordsShown = false;
  let body = blocks.map((b, i) => {
    if (only && !only.includes(b.type)) return '';
    if (b.type === 'chords') { if (chordsShown) return ''; chordsShown = true; }
    if (b.type === 'lick') return opts.richOpen ? lickBlockHtml(b, i)
      : lickBlockHtml(b, i).replace(' data-action="lick-open"', '').replace(' role="button"', '');
    if (b.type === 'chords') {
      if (opts.displayOnly && !(b.chips || []).length && !(b.leftover || []).length) return '';
      return chordsBlockHtml(sec, b, i, opts);
    }
    if (opts.displayOnly) {
      if (!(b.text || '').trim()) return '';
      return `<div class="v184-block">
        <p class="v201-notes-text">${esc(b.text)}</p>
      </div>`;
    }
    return `<div class="v184-block">
        <div class="v184-block-label">Notes</div>
        <textarea class="song-notes v184-block-text" data-block-section="${sec.id}"
          data-block-index="${i}" placeholder="Notes…">${esc(b.text)}</textarea>
      </div>`;
  }).join('')
    || `<p class="empty-line small">${esc(opts.empty || 'Nothing here yet.')}</p>`;
  const btn = {
    notes: '<button class="v184-add-block" data-action="book-add-notes">＋ Notes</button>',
    lick: '<button class="v184-add-block lick" data-action="book-add-lick">🎸 ＋ Lick</button>',
    chords: '<button class="v184-add-block chords" data-action="book-add-chords">＋ Chords</button>',
  };
  // v217: ONE add-chord button, in the add row beside ＋ Notes
  // (Andrew: v216 removed the wrong one). The chords block itself
  // carries no standalone button; book-add-chords creates the
  // block if needed and opens the unified editor.
  const addBtns = add;
  if (!opts.displayOnly && addBtns.length) {
    body += `<div class="v184-add-blocks">${addBtns.map((k) => btn[k]).join('')}</div>`;
  }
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
    if (block && block.type === 'notes') { block.text = el.value; syncSecFromBlocks(sec); save(); }
  }
  return true;
}

// --- v206: ONE sections list layout, two places ---
// Song card sections and Practice section picker render the same
// rows/progress bar; only the row action differs (open-book vs
// practice-section jump/loop). Drag/delete controls render in both
// places via opts.controls (v207); inline edit inputs stay card-only.
export function parseClock(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const parts = String(v).trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

// --- v213 smart sections ---
// Chronological spine, A-point only: effective end = explicit override
// (stored end differing from next start), else next section's start,
// else song duration, else open. Nested = named loop points inside a
// section sharing ALL its content (no separate blocks).
export function fmtClock(sec) {
  if (sec == null || !Number.isFinite(sec)) return '--:--';
  const t = Math.max(0, Math.round(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
export function songDurationSec(song) {
  return song.durationMs ? song.durationMs / 1000 : parseClock(song.duration);
}
export function normalizeSmartSections(song) {
  if (!song) return [];
  song.sections = song.sections || [];
  // Legacy nested sections (parentId) -> loop points on the parent.
  const tops = song.sections.filter((x) => !x.parentId);
  const kids = song.sections.filter((x) => x.parentId);
  for (const kid of kids) {
    const parent = tops.find((x) => x.id === kid.parentId);
    if (!parent) { tops.push(kid); delete kid.parentId; continue; }
    parent.loops = parent.loops || [];
    if (!parent.loops.some((l) => l.id === kid.id)) {
      parent.loops.push({ id: kid.id, name: kid.name || 'Loop',
        start: kid.start, end: kid.end });
    }
    // Preserve any distinct child content on the parent (shared now).
    if (Array.isArray(kid.blocks) && kid.blocks.length) {
      parent.blocks = [...(parent.blocks || []), ...kid.blocks];
    }
  }
  song.sections = tops;
  for (const sec of song.sections) {
    if (parseClock(sec.start) == null) sec.start = '0:00';
    sec.loops = (sec.loops || []).filter((l) =>
      parseClock(l.start) != null && parseClock(l.end) != null
      && parseClock(l.end) > parseClock(l.start))
      .sort((a, b) => parseClock(a.start) - parseClock(b.start));
  }
  song.sections.sort((a, b) => parseClock(a.start) - parseClock(b.start));
  song.sections.forEach((sec, i) => {
    const end = parseClock(sec.end);
    const next = song.sections[i + 1];
    const nextStart = next ? parseClock(next.start) : null;
    // Stored end equal to next start (or invalid) is computed, not override.
    if (end == null || end <= parseClock(sec.start)
      || (nextStart != null && Math.abs(end - nextStart) < 0.5)) sec.end = '';
  });
  return song.sections;
}
export function effectiveEndSec(song, sec) {
  const secs = song.sections || [];
  const i = secs.indexOf(sec);
  const override = parseClock(sec.end);
  if (override != null && override > parseClock(sec.start)) return override;
  const next = i >= 0 ? secs[i + 1] : null;
  if (next) return parseClock(next.start);
  return songDurationSec(song);
}
// --- v219 unmapped gaps ---
// Auto-derived timeline entries for the uncovered spans (before the
// first section, between an end-override and the next start, after
// the last section's end). Never stored: converting one materializes
// a real section (materializeGap). durationSec overrides the song's
// stored duration (Practice knows the player's real duration).
const GAP_EPS = 0.5;
export function unmappedGaps(song, durationSec) {
  const secs = normalizeSmartSections(song);
  const total = durationSec != null && durationSec > 0
    ? durationSec : songDurationSec(song);
  const gaps = [];
  const add = (from, to) => {
    if (from == null || (to != null && to - from < GAP_EPS)) return;
    gaps.push({ id: `gap:${Math.round(from * 10)}-${to == null ? 'end' : Math.round(to * 10)}`,
      gap: true, name: 'Unmapped', startSec: from, endSec: to,
      start: fmtClock(from), end: to == null ? '' : fmtClock(to) });
  };
  if (!secs.length) { add(0, total); return gaps; }
  add(0, parseClock(secs[0].start));
  secs.forEach((sec, i) => {
    const end = effectiveEndSec(song, sec);
    const next = secs[i + 1];
    if (next) add(end, parseClock(next.start));
    else if (end != null) add(end, total);
  });
  return gaps;
}
// Chronological spine incl. gaps: [{kind:'gap',gap}|{kind:'section',sec}]
export function timelineEntries(song, durationSec) {
  const secs = normalizeSmartSections(song);
  const gaps = unmappedGaps(song, durationSec);
  const entries = [
    ...secs.map((sec) => ({ kind: 'section', sec, startSec: parseClock(sec.start),
      endSec: effectiveEndSec(song, sec) })),
    ...gaps.map((gap) => ({ kind: 'gap', gap, startSec: gap.startSec, endSec: gap.endSec })),
  ].sort((a, b) => a.startSec - b.startSec);
  return entries;
}
// One tap converts a gap into a real section (placeholder name).
// End == next section's start is computed by normalize (boundary
// kept); after-last stores the duration as its end.
export function materializeGap(song, gap, id) {
  normalizeSmartSections(song);
  const used = new Set(song.sections.map((x) => x.name));
  let n = song.sections.length + 1;
  while (used.has(String(n).padStart(2, '0'))) n += 1;
  const sec = { id, name: String(n).padStart(2, '0'),
    start: fmtClock(gap.startSec),
    end: gap.endSec == null ? '' : fmtClock(gap.endSec), loops: [] };
  song.sections.push(sec);
  normalizeSmartSections(song);
  return sec;
}
// --- v221 transport point navigation ---
// ⏮/⏭ walk timeline points: beginning -> A -> B -> next A -> ...
// Points are every timeline entry start/end (sections, unmapped
// gaps, nested loop points) plus any custom A/B, deduped/sorted
// and bounded by duration when known. A boundary shared by two
// entries (B == next A) is ONE point owned by the entry starting
// there, so landing on it shows that next entry in NOW PLAYING.
export function transportEntries(song, durationSec) {
  const entries = timelineEntries(song, durationSec).map((e) => ({
    ...e, id: e.kind === 'gap' ? e.gap.id : e.sec.id,
  }));
  for (const sec of song.sections || []) {
    for (const loop of sec.loops || []) {
      entries.push({ kind: 'loop', sec, loop, id: `loop:${loop.id}`,
        startSec: parseClock(loop.start), endSec: parseClock(loop.end) });
    }
  }
  return entries.filter((e) => e.startSec != null)
    .sort((a, b) => a.startSec - b.startSec
      || ((a.endSec ?? Infinity) - (b.endSec ?? Infinity)));
}
export function transportPoints(song, durationSec, practice) {
  const total = durationSec != null && durationSec > 0
    ? durationSec : songDurationSec(song);
  const raw = [0];
  for (const e of transportEntries(song, durationSec)) {
    raw.push(e.startSec, e.endSec);
  }
  if (practice) raw.push(practice.a, practice.b);
  if (total) raw.push(total);
  const points = [];
  for (const t of raw.filter((x) => x != null && Number.isFinite(x) && x >= 0)
    .sort((a, b) => a - b)) {
    if (total && t > total) continue;
    if (!points.length || t - points[points.length - 1] > 0.01) points.push(t);
  }
  return points;
}
function transportEntryAt(song, t, durationSec) {
  const entries = transportEntries(song, durationSec);
  // Deepest containing entry (nested loop beats its parent; at a
  // shared boundary the entry starting there wins).
  const containing = entries.filter((e) =>
    t >= e.startSec && (e.endSec == null || t < e.endSec));
  if (containing.length) {
    return containing.sort((a, b) => b.startSec - a.startSec
      || ((a.endSec ?? Infinity) - (b.endSec ?? Infinity)))[0];
  }
  // At/past the final end: the entry that ends there (or last).
  const ending = entries.filter((e) => e.endSec != null && Math.abs(e.endSec - t) <= 0.01);
  if (ending.length) return ending.sort((a, b) => b.startSec - a.startSec)[0];
  return entries.filter((e) => e.startSec <= t).pop() || entries[0] || null;
}
const POINT_EPS = 0.05;
export function transportTarget(song, t, dir, durationSec, practice) {
  // v222: a playhead reported past the duration (stale/ended
  // player) counts as AT the end, so ⏮ goes to the previous
  // point (last section B / gap start), not the end point again.
  const total = durationSec != null && durationSec > 0
    ? durationSec : songDurationSec(song);
  if (!Number.isFinite(t) || t < 0) t = 0;
  if (total && t > total) t = total;
  const points = transportPoints(song, durationSec, practice);
  let time = dir > 0
    ? points.find((x) => x > t + POINT_EPS)
    : [...points].reverse().find((x) => x < t - POINT_EPS);
  // v222: ⏭ at/after the last point wraps to the first point
  // (beginning). ⏮ at the beginning still stays.
  if (time == null && dir > 0 && points.length > 1) time = points[0];
  if (time == null) return null;
  const entry = transportEntryAt(song, time, durationSec);
  const current = transportEntryAt(song, t, durationSec);
  return { time, entry, current,
    crossed: !entry || !current || entry.id !== current.id };
}
export function duplicateStartIds(song) {
  const seen = new Map(); const dup = new Set();
  for (const sec of song.sections || []) {
    const st = parseClock(sec.start);
    if (seen.has(st)) { dup.add(sec.id); dup.add(seen.get(st)); }
    else seen.set(st, sec.id);
  }
  return dup;
}
// Drag reorder under chronological rule: sections take the start-time
// slots in their new order, so the list stays chronological.
export function reorderSectionsChronological(song, from, to) {
  normalizeSmartSections(song);
  const starts = song.sections.map((x) => x.start);
  const [moved] = song.sections.splice(from, 1);
  if (!moved) return;
  song.sections.splice(to, 0, moved);
  song.sections.forEach((sec, i) => { sec.start = starts[i]; });
  normalizeSmartSections(song);
}
// Deepest containing section/loop at time t. In an unmapped span
// (v219) sec is null and gap carries the derived entry; upcoming
// only when a section starts later but no gap covers t (overlap
// edge), kept for callers that predate gaps.
export function sectionAtTime(song, t, durationSec) {
  normalizeSmartSections(song);
  const secs = song.sections;
  const gap = unmappedGaps(song, durationSec).find((g) =>
    t >= g.startSec && (g.endSec == null || t < g.endSec)) || null;
  if (gap) return { sec: null, loop: null, upcoming: false, gap };
  if (!secs.length) return { sec: null, loop: null, upcoming: false, gap: null };
  let cur = null;
  for (const sec of secs) {
    const st = parseClock(sec.start); const en = effectiveEndSec(song, sec);
    if (t >= st && (en == null || t < en)) cur = sec;
  }
  if (!cur) {
    const next = secs.find((sec) => parseClock(sec.start) > t);
    return next ? { sec: next, loop: null, upcoming: true, gap: null }
      : { sec: secs[secs.length - 1], loop: null, upcoming: false, gap: null };
  }
  const loop = (cur.loops || []).find((l) =>
    t >= parseClock(l.start) && t < parseClock(l.end)) || null;
  return { sec: cur, loop, upcoming: false, gap: null };
}

export function sectionHasContent(sec) {
  if (Array.isArray(sec.blocks)) return sec.blocks.some((b) => (b.text || '').trim()
    || (b.type === 'lick' && b.lick && (b.lick.beats || []).some((row) => row.some((v) => v !== null && v !== '')))
    || (b.type === 'chords' && ((b.chips || []).length || (b.leftover || []).length)));
  return Boolean((sec.note || sec.notes || '').trim() || (sec.chords || '').trim());
}

// Segment width = section length / song duration (equal widths
// without a duration), learned green, rest gray.
export function sectionsProgressHtml(song, durationSec) {
  const entries = timelineEntries(song, durationSec);
  if (!entries.length) return '<div class="v184-progress"><div class="v184-seg" style="flex:1"></div></div>';
  const total = durationSec != null && durationSec > 0
    ? durationSec : songDurationSec(song);
  let segs = '';
  if (total) {
    segs = entries.map((e) => {
      const to = e.endSec == null ? total : e.endSec;
      const width = ((to - e.startSec) / total) * 100;
      if (width <= 0) return '';
      const cls = e.kind === 'gap' ? 'v184-seg v219-gap-seg'
        : `v184-seg${e.sec.learned ? ' learned' : ''}`;
      return `<div class="${cls}" style="width:${width}%"></div>`;
    }).join('');
  }
  if (!segs) {
    segs = entries.map((e) => `<div class="v184-seg${e.kind === 'gap' ? ' v219-gap-seg' : e.sec.learned ? ' learned' : ''}" style="flex:1"></div>`).join('');
  }
  return `<div class="v184-progress">${segs}</div>`;
}

export function gapRowHtml(gap, opts = {}) {
  const range = `${gap.start}–${gap.end || '--:--'}`;
  const action = opts.rowAction === 'practice-section'
    ? 'practice-gap' : 'gap-convert';
  return `<div class="v184-sec-row v219-gap-row${opts.activeGapId === gap.id ? ' active' : ''}"
      data-action="${action}" data-id="${gap.id}"
      data-start="${gap.startSec}" data-end="${gap.endSec == null ? '' : gap.endSec}"
      title="${opts.rowAction === 'practice-section' ? 'Jump to unmapped span' : 'Make this a section'}">
    <span class="v184-sec-name v219-gap-name">Unmapped</span>
    <span class="v184-sec-time">${range}</span>
    <button class="v219-gap-add" data-action="gap-convert" data-id="${gap.id}"
      data-start="${gap.startSec}" data-end="${gap.endSec == null ? '' : gap.endSec}"
      aria-label="Make ${range} a section" title="Make this a section">＋</button>
  </div>`;
}

export function sectionRowHtml(sec, idx, opts = {}) {
  const check = `<button class="v184-check${sec.learned ? ' learned' : ''}" data-action="section-check"
      data-id="${sec.id}" title="Double-tap to toggle learned"
      aria-label="Learned">${sec.learned ? '☑' : '☐'}</button>`;
  const del = `<button class="v184-sec-del" data-action="delete-section" data-id="${sec.id}"
      aria-label="Delete section">✕</button>`;
  if (opts.editing) {
    return `<div class="v184-sec-row editing">
      <input class="text-input section-name" type="text" placeholder="Section"
        data-section="${sec.id}" data-section-field="name" value="${esc(sec.name)}" autocomplete="off">
      <input class="text-input section-time" type="text" placeholder="00:00" inputmode="numeric"
        data-section="${sec.id}" data-section-field="start" value="${esc(sec.start)}" autocomplete="off">
      <span class="section-dash">–</span>
      <input class="text-input section-time" type="text" placeholder="--:--" inputmode="numeric"
        data-section="${sec.id}" data-section-field="end" value="${esc(sec.end)}" autocomplete="off">
      ${check}${del}
    </div>`;
  }
  const drag = opts.controls ? `<button class="v186-drag-handle" data-action="section-drag-handle" data-id="${sec.id}"
      aria-label="Drag to reorder" title="Drag to reorder">≡</button>` : '';
  return `<div class="v184-sec-row${opts.activeId === sec.id ? ' active' : ''}" data-action="${opts.rowAction || 'open-book'}" data-id="${sec.id}">
    ${drag}
    <span class="v184-sec-name">${esc(sec.name || `Section ${idx + 1}`)}${sectionHasContent(sec) ? ' <span class="v184-page-mark">📄</span>' : ''}${opts.duplicate ? ' <span class="v213-dup" title="Another section starts at the same time">⚠ same start</span>' : ''}</span>
    <span class="v184-sec-time">${esc(sec.start || '0:00')}–${opts.song ? fmtClock(effectiveEndSec(opts.song, sec)) : esc(sec.end || '--:--')}</span>
    ${check}${opts.controls ? del : ''}
  </div>`;
}

export function sectionsListHtml(song, opts = {}) {
  const secs = normalizeSmartSections(song);
  const dup = duplicateStartIds(song);
  const gaps = unmappedGaps(song, opts.durationSec);
  const items = [
    ...secs.map((sec, i) => ({ at: parseClock(sec.start), html: (() => {
      const main = sectionRowHtml(sec, i, { ...opts, song, duplicate: dup.has(sec.id) });
      const loops = (sec.loops || []).map((l) => `<div class="v184-sec-row v213-loop-row${opts.activeLoopId === l.id ? ' active' : ''}"
          data-action="${opts.rowAction === 'practice-section' ? 'practice-loop' : 'open-book'}"
          data-id="${sec.id}" data-loop="${l.id}">
          <span class="v184-sec-name">↳ ${esc(l.name || 'Loop')}</span>
          <span class="v184-sec-time">${esc(l.start)}–${esc(l.end)} ↻</span>
          ${opts.controls ? `<button class="v184-sec-del" data-action="delete-loop" data-id="${sec.id}" data-loop="${l.id}" aria-label="Delete loop">✕</button>` : ''}
        </div>`).join('');
      return main + loops;
    })() })),
    ...gaps.map((gap) => ({ at: gap.startSec, html: gapRowHtml(gap, opts) })),
  ].sort((a, b) => a.at - b.at);
  return items.map((x) => x.html).join('')
    || `<p class="empty-line small">${opts.empty || 'No sections yet — mark the riff, the solo…'}</p>`;
}
