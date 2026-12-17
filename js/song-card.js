// Song card (v184 old Guitar Journal structure) + book pages +
// lick/chord editors. Split out of library.js in v192 cleanup;
// behavior unchanged.

import {
  state, save, uid, collectionById, songById, updateSong, deleteSong,
  toggleSongCollection, renameCollection, reorderCollection, effectiveTuning,
} from './store.js';
import { deleteAudio } from './audio-store.js';
import { ui, esc, buzz } from './library-ui.js';
import {
  ensureBlocks, syncSecFromBlocks, emptyLick, emptyChord, lickTabText,
  chordDiagramSvg, sectionBlocksHtml, handleBlockInput,
  handleChordAction, chipUi, fretsToDiagram, chordsBlock,
  chordMemory, chordSuggestions,
  parseClock, sectionsProgressHtml, sectionsListHtml, normalizeStartFret,
  normalizeSmartSections, reorderSectionsChronological,
  unmappedGaps, materializeGap,
} from './section-blocks.js';
import { analyzeChord } from './chord-analyzer.js';
import { parseChordName, defaultVoicing, curatedChordNames, voicingsFor } from './chord-chips.js';

// --- Song card ---

function fieldRow(label, field, value, attrs = '') {
  return `<label class="field-row">
    <span class="field-label">${label}</span>
    <input class="text-input field-input" type="text" data-field="${field}"
      value="${esc(value)}" autocomplete="off" ${attrs}>
  </label>`;
}

// Genre (v185, old mechanics): stored as a '; '-joined string on song.genre.
export function genreList(song) {
  return String(song.genre || '').split(';').map((g) => g.trim()).filter(Boolean);
}
export function allGenres() {
  return [...new Set(state.songs.flatMap((x) => genreList(x)))].sort();
}
function setGenres(song, list) {
  updateSong(song.id, { genre: [...new Set(list.map((g) => g.trim()).filter(Boolean))].join('; ') });
}
function genreChipBox(song) {
  const mine = genreList(song);
  const chips = mine.map((g) => `<span class="v185-genre-chip">${esc(g)}
      <button class="v185-genre-x" data-action="genre-remove" data-value="${esc(g)}"
        aria-label="Remove ${esc(g)}">✕</button></span>`).join('');
  const suggestions = allGenres().filter((g) => !mine.includes(g))
    .map((g) => `<button class="v185-genre-suggest" data-action="genre-add"
      data-value="${esc(g)}">＋ ${esc(g)}</button>`).join('');
  return `<div class="field-row v185-genre-row">
    <span class="field-label">Genre <span class="v185-genre-hint">separate with ;</span></span>
    <div class="v185-genre-box">${chips}
      <input class="v185-genre-input" type="text" data-genre-input placeholder="Add genre…"
        autocomplete="off" enterkeyhint="done">
    </div>
    ${suggestions ? `<div class="v185-genre-suggestions">${suggestions}</div>` : ''}
  </div>`;
}

// Key autocomplete (v186, old mechanics + common keys): suggestions from
// keys already used in the library first, then common major/minor keys.
// Tap fills + saves; typing filters.
const COMMON_KEYS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
  .flatMap((r) => [r, `${r}m`]);

function keySuggestions(query) {
  const q = String(query || '').trim().toLowerCase();
  const library = [...new Set(state.songs.map((x) => (x.key || '').trim()).filter(Boolean))];
  const seen = new Set(library);
  const all = [...library, ...COMMON_KEYS.filter((k) => !seen.has(k))];
  if (!q) return all.slice(0, 18);
  const starts = all.filter((k) => k.toLowerCase().startsWith(q));
  const includes = all.filter((k) => !k.toLowerCase().startsWith(q) && k.toLowerCase().includes(q));
  return [...starts, ...includes].slice(0, 12);
}

function keyFieldRow(song) {
  return `<label class="field-row v186-key-row">
    <span class="field-label">Key</span>
    <input class="text-input field-input" type="text" data-field="key" data-key-input
      value="${esc(song.key)}" placeholder="Cm" autocomplete="off">
    <div class="v186-key-suggestions" hidden></div>
  </label>`;
}

// Saved tunings (v195, old app modal — no chips): Fields row is a
// tappable display; modal lists state.tunings, tap applies, ✕ removes
// from the saved list only (songs keep their tuning).
function tuningFieldRow(song) {
  return `<button type="button" class="field-row v195-tuning-row" data-action="tunings-open">
    <span class="field-label">Tuning</span>
    <span class="v195-tuning-value">${esc(effectiveTuning(song))}</span>
    <span class="v195-tuning-chev">›</span>
  </button>`;
}

function tuningsModal(song) {
  if (!ui.tuningsOpen) return '';
  const list = Array.isArray(state.tunings) ? state.tunings : [];
  const rows = list.map((t) => {
    const current = t === effectiveTuning(song);
    return `<div class="v195-tuning-item${current ? ' current' : ''}"
        data-action="tuning-pick" data-value="${esc(t)}">
      <span class="v195-tuning-name">${esc(t)}${current ? ' ✓' : ''}</span>
      <button type="button" class="v195-tuning-del" data-action="tuning-delete"
        data-value="${esc(t)}" aria-label="Remove ${esc(t)} from saved tunings">✕</button>
    </div>`;
  }).join('') || '<p class="empty-line small">No saved tunings yet.</p>';
  return `<div class="v195-modal-backdrop" data-action="tunings-close">
    <div class="v195-modal" data-action="tunings-modal" role="dialog" aria-label="Manage Tunings">
      <div class="v195-modal-title">Manage Tunings</div>
      <div class="v195-tuning-list">${rows}</div>
      ${ui.tuningsError ? `<p class="v195-tuning-error">${esc(ui.tuningsError)}</p>` : ''}
      <div class="v195-tuning-add">
        <input class="text-input" type="text" data-tuning-add placeholder="New tuning…"
          autocomplete="off" enterkeyhint="done">
        <button type="button" class="accent-btn v195-tuning-add-btn" data-action="tuning-add">Add</button>
      </div>
      <div class="v195-modal-foot">
        <button type="button" class="v195-modal-quiet" data-action="tuning-clear">Clear</button>
        <button type="button" class="v195-modal-quiet done" data-action="tunings-close">Done</button>
      </div>
    </div>
  </div>`;
}

function commitTuningAdd(root, rerender) {
  const input = root.querySelector('[data-tuning-add]');
  const song = songById(ui.view.songId);
  if (!input || !song) return;
  const name = input.value.trim();
  if (!name) return;
  if (!Array.isArray(state.tunings)) state.tunings = [];
  if (state.tunings.some((t) => t.toLowerCase() === name.toLowerCase())) {
    ui.tuningsError = `"${name}" is already saved`;
    rerender();
    const again = root.querySelector('[data-tuning-add]');
    if (again) { again.focus(); again.select(); }
    return;
  }
  state.tunings.push(name);
  ui.tuningsError = '';
  ui.tuningsOpen = false;
  updateSong(song.id, { tuning: name }); // saves state incl. tunings
  buzz(10);
  rerender();
}

function updateKeySuggestionBox(input) {
  const box = input.closest('.v186-key-row')?.querySelector('.v186-key-suggestions');
  if (!box) return;
  const list = keySuggestions(input.value)
    .filter((k) => k !== input.value.trim());
  if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.innerHTML = list.map((k) => `<button type="button" class="v186-key-suggest"
    data-action="key-pick" data-value="${esc(k)}">${esc(k)}</button>`).join('');
  box.hidden = false;
}

function hideKeySuggestionBox(input) {
  const box = input.closest('.v186-key-row')?.querySelector('.v186-key-suggestions');
  if (box) box.hidden = true;
}

// --- Song card helpers (v184: old Guitar Journal structure) ---

function fmtClock(sec) {
  if (sec == null || !Number.isFinite(sec)) return '';
  const t = Math.round(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function songDurationSec(song) {
  if (song.durationMs) return song.durationMs / 1000;
  return parseClock(song.duration);
}

function collectionsBlock(song) {
  const chips = state.collections.map((c) => {
    const member = song.collectionIds.includes(c.id);
    return `<button class="collection-chip${member ? ' member' : ''}"
      data-action="toggle-collection" data-id="${c.id}" style="--cat:${c.color}"
      aria-pressed="${member}">${esc(c.name)}</button>`;
  }).join('');
  return `<div class="chip-wrap v184-playlists">${chips}</div>`;
}


// --- v188: lick editor + chord diagrams (faithful old-app port) ---
const LICK_TUNINGS = {
  EADGBe: ['e', 'B', 'G', 'D', 'A', 'E'],
  DADGBe: ['e', 'B', 'G', 'D', 'A', 'D'],
  EbAbDbGbBbeb: ['eb', 'Bb', 'Gb', 'Db', 'Ab', 'Eb'],
  DGCFAd: ['d', 'A', 'F', 'C', 'G', 'D'],
  DADGBd: ['d', 'B', 'G', 'D', 'A', 'D'],
};
const LICK_TUNING_OPTIONS = [
  ['EADGBe', 'Standard (EADGBe)'], ['DADGBe', 'Drop D'],
  ['EbAbDbGbBbeb', 'Eb Standard'], ['DGCFAd', 'D Standard'],
  ['DADGBd', 'Open D'], ['custom', 'Custom…'],
];
const clone = (x) => JSON.parse(JSON.stringify(x));
const lickStrings = (tuning) => LICK_TUNINGS[tuning] || String(tuning || 'EADGBe').split('').reverse();

function lickEditorView() {
  const d = ui.lickEdit.draft;
  const strings = lickStrings(d.tuning || 'EADGBe');
  const isCustom = !LICK_TUNINGS[d.tuning];
  const cols = d.beats.map((beat, bi) => `<div class="v188-beat-col">
      <button class="v188-beat-rm" data-action="lick-remove-beat" data-beat="${bi}" aria-label="Remove beat">×</button>
      ${strings.map((_, si) => `<input class="v188-cell${beat[si] !== null && beat[si] !== '' ? ' on' : ''}" type="text"
        inputmode="numeric" maxlength="2" placeholder="–" value="${beat[si] !== null && beat[si] !== '' ? esc(beat[si]) : ''}"
        data-lick-cell data-beat="${bi}" data-string="${si}" autocomplete="off" aria-label="Beat ${bi + 1} string ${si + 1}">`).join('')}
    </div>`).join('');
  return `<div class="v188-editor">
    <div class="v188-editor-head">
      <input class="text-input v188-name-input" type="text" placeholder="Lick name…"
        data-lick-field="name" value="${esc(d.name)}" autocomplete="off">
      <button class="v184-book-close" data-action="lick-close" aria-label="Close lick editor">✕</button>
    </div>
    <pre class="v188-tab v188-tab-preview" id="lick-tab-preview">${esc(lickTabText(d))}</pre>
    <div class="v188-grid-wrap">
      <div class="v188-string-labels">${strings.map((x) => `<span>${esc(x)}</span>`).join('')}</div>
      <div class="v188-grid">${cols}</div>
      <button class="v188-add-beat" data-action="lick-add-beat" aria-label="Add beats">＋</button>
    </div>
    <div class="v188-editor-row">
      <label class="v188-dim">Tuning:</label>
      <select class="v188-select" data-lick-tuning>
        ${LICK_TUNING_OPTIONS.map(([v, label]) => `<option value="${v}"${(isCustom ? 'custom' : d.tuning) === v ? ' selected' : ''}>${label}</option>`).join('')}
      </select>
      ${isCustom ? `<input class="text-input v188-custom-tuning" type="text" data-lick-field="customTuning"
        value="${esc(d.customTuning ?? d.tuning)}" placeholder="EADGBe" autocomplete="off">` : ''}
    </div>
    <textarea class="song-notes v188-lick-notes-input" data-lick-field="notes"
      placeholder="Lick notes — feel, context, tempo…">${esc(d.notes)}</textarea>
    <div class="v188-editor-actions">
      <button class="v188-delete" data-action="lick-delete">Delete</button>
      <button class="v188-cancel" data-action="lick-close">Cancel</button>
      <button class="accent-btn v188-save" data-action="lick-save">Save</button>
    </div>
  </div>`;
}

export function chordEditorSvg(d) {
  const CELL = 36; const HEAD = 48; const LABEL = 18; const NUM_F = 5; // v189 taller head
  // v210: wide left gutter holds a distinct barre pill per fret row,
  // clear of the first string's dots (they used to cover the fret
  // numbers). Equal padding both sides keeps the board centered.
  const ox = CELL * 2; const oy = HEAD;
  const w = ox + 5 * CELL + ox; const h = HEAD + NUM_F * CELL + LABEL;
  const names = ['E', 'A', 'D', 'G', 'B', 'e'];
  let s = `<svg class="v188-chord-grid" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  (d.barres || []).forEach((b) => {
    const x1 = ox + b.fromStr * CELL; const x2 = ox + b.toStr * CELL; const cy = oy + (Number(b.fret) - 1) * CELL + CELL / 2;
    s += `<rect x="${x1 - CELL / 2 + 4}" y="${cy - CELL / 2 + 6}" width="${x2 - x1 + CELL - 8}" height="${CELL - 12}" rx="${CELL / 2}" fill="#9060cc"/>`;
  });
  for (let f = 0; f <= NUM_F; f++) {
    s += `<line x1="${ox}" x2="${ox + 5 * CELL}" y1="${oy + f * CELL}" y2="${oy + f * CELL}" stroke="${f === 0 ? '#bbb' : '#333'}" stroke-width="${f === 0 ? 3 : 1}"/>`;
  }
  for (let st = 0; st < 6; st++) {
    s += `<line x1="${ox + st * CELL}" x2="${ox + st * CELL}" y1="${oy}" y2="${oy + NUM_F * CELL}" stroke="#444" stroke-width="1.5"/>`;
  }
  for (let f = 0; f < NUM_F; f++) {
    const cy = oy + f * CELL + CELL / 2;
    const barred = (d.barres || []).some((b) => Number(b.fret) === f + 1);
    // Barre pill: obvious tap target, number inside, filled when on.
    s += `<rect x="6" y="${cy - 13}" width="42" height="26" rx="13" fill="${barred ? '#9060cc' : 'none'}" stroke="${barred ? '#c9a0ff' : '#3a3a4a'}" stroke-width="1.5"/>`;
    s += `<text x="27" y="${cy + 4}" text-anchor="middle" font-size="12" fill="${barred ? '#fff' : '#999'}"${barred ? ' font-weight="bold"' : ''}>${normalizeStartFret(d.startFret) + f}</text>`;
    s += `<rect class="v188-hit" x="0" y="${oy + f * CELL + 1}" width="${ox - CELL / 2 - 4}" height="${CELL - 2}" fill="transparent" data-action="chord-barre" data-fret="${f + 1}"/>`;
  }
  for (let st = 0; st < 6; st++) {
    const val = d.strings[st]; const cx = ox + st * CELL; const cy = oy - HEAD / 2;
    if (val === 'o') s += `<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="#eee" stroke-width="2.5"/>`;
    else if (val === 'x') {
      const r = 8;
      s += `<line x1="${cx - r}" y1="${cy - r}" x2="${cx + r}" y2="${cy + r}" stroke="#bbb" stroke-width="2.5"/><line x1="${cx + r}" y1="${cy - r}" x2="${cx - r}" y2="${cy + r}" stroke="#bbb" stroke-width="2.5"/>`;
    } else s += `<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="#3a3a4a" stroke-width="1.5" stroke-dasharray="3 3"/>`;
    s += `<rect class="v188-hit v189-head-hit" x="${cx - CELL / 2}" y="2" width="${CELL}" height="${HEAD - 4}" fill="#fff" fill-opacity="0.01" data-action="chord-head" data-string="${st}"/>`;
    s += `<text x="${cx}" y="${oy + NUM_F * CELL + LABEL - 2}" text-anchor="middle" font-size="11" fill="#888">${names[st]}</text>`;
  }
  for (let f = 0; f < NUM_F; f++) {
    for (let st = 0; st < 6; st++) {
      const cx = ox + st * CELL; const cy = oy + f * CELL + CELL / 2;
      if (Number(d.frets[st]) === f + 1) s += `<circle cx="${cx}" cy="${cy}" r="${CELL / 2 - 6}" fill="#c9a0ff"/>`;
      s += `<rect class="v188-hit" x="${cx - CELL / 2 + 1}" y="${oy + f * CELL + 1}" width="${CELL - 2}" height="${CELL - 2}" fill="transparent" data-action="chord-dot" data-string="${st}" data-fret="${f + 1}"/>`;
    }
  }
  return `${s}</svg>`;
}

// Editor draft (strings/frets relative to startFret) -> absolute frets.
export function draftFrets(d) {
  const start = normalizeStartFret(d.startFret);
  const frets = Array(6).fill(null);
  (d.strings || []).forEach((v, i) => { if (v === 'o') frets[i] = 0; });
  (d.frets || []).forEach((v, i) => {
    if (v !== null && v !== undefined) frets[i] = start + Number(v) - 1;
  });
  (d.barres || []).forEach((b) => {
    for (let i = b.fromStr; i <= b.toStr; i++) {
      if (frets[i] === null) frets[i] = start + Number(b.fret) - 1;
    }
  });
  return frets;
}

// v203: chord editor shared with Practice (tap single diagram in
// NOW PLAYING opens it as an overlay there). One editor, two places.
export function chordEditorOpen() { return !!ui.chordEdit; }
export function closeChordEditor() { ui.chordEdit = null; }

export function openChordEditor(song, t) {
  const sec = song.sections.find((x) => x.id === t.secId);
  const block = sec && ensureBlocks(sec)[t.blockIndex];
  const chip = block && t.chipIndex !== null ? block.chips[t.chipIndex] : null;
  const draft = chip && chip.voicing && chip.voicing.frets
    ? { ...emptyChord(), ...fretsToDiagram(chip.name, chip.voicing.frets, chip.voicing.barres, !!chip.voicing.custom) }
    : emptyChord();
  if (chip) draft.name = chip.name;
  ui.chordEdit = { ...t, draft };
}



// Oolimo-style: analyzer names the fingering, Andrew picks.
function chordCandidates(song, d) {
  return analyzeChord(draftFrets(d), effectiveTuning(song)).candidates.slice(0, 4);
}
function chordCandidatesHtml(song, d) {
  const analysis = analyzeChord(draftFrets(d), effectiveTuning(song));
  const candidates = analysis.candidates.slice(0, 8);
  if (!candidates.length) return '<div class="v198-candidates v209-candidates-empty"></div>';
  return `<div class="v198-candidates">
      <span class="v188-dim">sounds like</span>
      ${candidates.map((c) => `<button class="v198-chip${d.name === c.name ? ' sel' : ''}"
        data-action="chord-name-pick" data-name="${esc(c.name)}">${esc(c.name)}</button>`).join('')}
      ${analysis.remarks.length ? `<span class="v188-dim v209-candidates-remark">${esc(analysis.remarks[0])}</span>` : ''}
    </div>`;
}

// v214: name field doubles as quick search — memory (current song
// first) + curated names. Typing/picking a name changes the diagram;
// editing the fingering changes the name via the analyzer.
function chordSearchSuggestions(song, query) {
  const memory = chordSuggestions(chordMemory(state.songs, song), query);
  const seen = new Set(memory.map((m) => m.name));
  const curated = curatedChordNames(query).filter((n) => !seen.has(n))
    .map((name) => ({ name, current: false }));
  return [...memory, ...curated].slice(0, 10);
}
function chordSearchHtml(song, d) {
  const list = chordSearchSuggestions(song, d.name);
  if (!list.length) return '';
  return `<div class="v198-candidates v214-search">
    ${list.map((m) => `<button class="v198-chip${m.current ? ' current' : ''}"
      data-action="chord-search-pick" data-name="${esc(m.name)}"
      title="${m.current ? 'from this song' : 'suggestion'}">${esc(m.name)}</button>`).join('')}
  </div>`;
}
function applyChordNameToDraft(song, name) {
  const parsed = parseChordName(name);
  if (!parsed) return false;
  const remembered = chordMemory(state.songs, song).find((m) => m.name === parsed.name);
  const voicing = remembered ? remembered.voicing : defaultVoicing(parsed);
  if (!voicing) return false;
  ui.chordEdit.draft = { ...emptyChord(),
    ...fretsToDiagram(parsed.name, voicing.frets, voicing.barres, !!voicing.custom),
    name: parsed.name };
  return true;
}
function renameDraftFromFingering(song) {
  const top = chordCandidates(song, ui.chordEdit.draft)[0];
  if (top) ui.chordEdit.draft.name = top.name;
}

// v215: add and edit are the same page. Voicing switch lives on the
// right side of the diagram in both, driven by the draft (not the
// saved chip), so switching only takes effect on Save. List:
// remembered voicing (current song first) + curated voicings; a
// custom draft fingering not in the list is prepended as "yours".
function draftVoicings(song, d) {
  const parsed = parseChordName(d.name);
  if (!parsed) return { list: [], idx: 0 };
  const list = [];
  const seen = new Set();
  const push = (v) => {
    if (!v || !v.frets) return;
    const key = v.frets.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ frets: v.frets, kind: v.kind || (v.custom ? 'custom' : 'curated'),
      ...(v.barres ? { barres: v.barres } : {}) });
  };
  const remembered = chordMemory(state.songs, song).find((m) => m.name === parsed.name);
  if (remembered) push({ ...remembered.voicing, kind: remembered.voicing.custom ? 'custom' : 'remembered' });
  voicingsFor(parsed).forEach(push);
  const cur = draftFrets(d);
  const hasFingering = cur.some((f) => f !== null && f !== undefined);
  let idx = hasFingering ? list.findIndex((v) => v.frets.join(',') === cur.join(',')) : -1;
  if (hasFingering && idx < 0) {
    const barres = (d.barres || []).map((b) => ({
      fret: normalizeStartFret(d.startFret) + Number(b.fret) - 1,
      fromStr: b.fromStr, toStr: b.toStr }));
    list.unshift({ frets: cur, kind: 'custom', ...(barres.length ? { barres } : {}) });
    idx = 0;
  }
  return { list, idx: Math.max(0, idx) };
}

// v216: grid + voicing column as one unit. Surgical updates
// (rename / start fret) must re-render BOTH — replacing the grid
// wrap with the SVG alone wiped the voicing switch after renaming.
function chordEditorGridHtml(song, d) {
  const { list: voicings, idx: vIdx } = draftVoicings(song, d);
  const multi = voicings.length > 1;
  const voicingHtml = `<div class="v215-voicing-side${multi ? '' : ' dim'}">
      <span class="v188-dim">voicing</span>
      <button class="v198-arrow" data-action="chord-editor-voicing" data-dir="-1" ${multi ? '' : 'disabled'} aria-label="Previous voicing">‹</button>
      <span class="v188-dim">${voicings.length ? `${vIdx + 1}/${voicings.length}` : '–'}${voicings[vIdx] && voicings[vIdx].kind === 'custom' ? ' · yours' : ''}</span>
      <button class="v198-arrow" data-action="chord-editor-voicing" data-dir="1" ${multi ? '' : 'disabled'} aria-label="Next voicing">›</button>
    </div>`;
  return `${chordEditorSvg(d)}${voicingHtml}`;
}

export function chordEditorView(song) {
  const d = ui.chordEdit.draft;
  const candidates = chordCandidates(song, d);
  return `<div class="v188-editor">
    <div class="v188-editor-head">
      <input class="text-input v188-name-input" type="text"
        placeholder="${candidates.length ? esc(candidates[0].name) : 'Chord name…'}"
        data-chord-field="name" value="${esc(d.name)}" autocomplete="off">
      <button class="v184-book-close" data-action="chord-close" aria-label="Close chord editor">✕</button>
    </div>
    <div data-chord-search>${chordSearchHtml(song, d)}</div>
    <div data-chord-candidates>${chordCandidatesHtml(song, d)}</div>
    <div class="v188-editor-row">
      <label class="v188-dim">Start fret:</label>
      <input class="text-input v188-start-fret" type="text" inputmode="numeric"
        data-chord-field="startFret" value="${normalizeStartFret(d.startFret)}" maxlength="2" autocomplete="off">
      <span class="v188-dim">tap № pill for barre · tap above string for ○/×</span>
    </div>
    <div class="v188-chord-grid-wrap v215-grid-row">${chordEditorGridHtml(song, d)}</div>
    <div class="v188-editor-actions">
      ${ui.chordEdit.chipIndex !== null && ui.chordEdit.chipIndex !== undefined ? '<button class="v188-delete" data-action="chord-delete">Delete</button>' : ''}
      <button class="v188-cancel" data-action="chord-close">Cancel</button>
      <button class="accent-btn v188-save" data-action="chord-save">Save</button>
    </div>
  </div>`;
}

// v214: empty layer tap goes straight to its creator.
export function openSectionCreator(song, sec, kind) {
  const blocks = ensureBlocks(sec);
  if (kind === 'chords') {
    if (!chordsBlock(sec)) blocks.push({ type: 'chords', chips: [], leftover: [] });
    save();
    openChordEditor(song, { secId: sec.id,
      blockIndex: blocks.indexOf(chordsBlock(sec)), chipIndex: null });
  } else if (kind === 'licks') {
    blocks.push({ type: 'lick', lick: emptyLick() });
    save();
    ui.lickEdit = { blockIndex: blocks.length - 1, draft: emptyLick() };
  } else if (kind === 'notes') {
    if (!blocks.some((b) => b.type === 'notes')) {
      blocks.push({ type: 'notes', text: '' });
      syncSecFromBlocks(sec);
      save();
    }
  }
}

function currentBookSection(song) {
  return ui.bookPage != null && ui.bookPage >= 1 ? song.sections[ui.bookPage - 1] : null;
}

function bookView(song) {
  const secs = song.sections || [];
  const total = secs.length;
  const page = Math.min(ui.bookPage, total);
  let title; let body;
  if (page === 0) {
    title = 'Personal Notes';
    body = `<textarea class="song-notes v184-book-notes" data-field="notes"
      placeholder="Personal notes…">${esc(song.notes)}</textarea>`;
  } else {
    const sec = secs[page - 1];
    title = `${sec.name || `Section ${page}`}  ${page}/${total}`;
    // v209: same filters/layers as the NOW PLAYING small box
    // (Chords/Licks/Notes/Song), editing stays rich here.
    const layer = ['play', 'licks', 'notes', 'song'].includes(ui.bookLayer) ? ui.bookLayer : 'play';
    const tabs = [['play', 'Chords'], ['licks', 'Licks'],
      ['notes', 'Notes'], ['song', 'Song']].map(([k, label]) =>
      `<button class="v199-layer-tab${layer === k ? ' sel' : ''}"
        data-action="book-layer" data-layer="${k}">${label}</button>`).join('');
    let layerBody = '';
    if (layer === 'licks') {
      layerBody = sectionBlocksHtml(sec, { richOpen: true, only: ['lick'], add: ['lick'],
        empty: 'No licks in this section yet.' });
    } else if (layer === 'notes') {
      layerBody = `${sectionBlocksHtml(sec, { richOpen: true, only: ['notes'], add: ['notes'],
        empty: 'No section notes yet.' })}
        <div class="v184-label">Song notes</div>
        <textarea class="song-notes" data-field="notes"
          placeholder="Personal notes…">${esc(song.notes)}</textarea>`;
    } else if (layer === 'song') {
      const rows = [['Key', song.key], ['BPM', song.bpm],
        ['Tuning', effectiveTuning(song)], ['Genre', song.genre], ['Tone', song.tone]]
        .filter(([, v]) => v).map(([k, v]) =>
          `<div class="v199-song-row"><span>${k}</span><span>${esc(v)}</span></div>`).join('');
      layerBody = rows || '<p class="empty-line small">No song info yet.</p>';
    } else {
      layerBody = sectionBlocksHtml(sec, { richOpen: true, only: ['chords', 'notes'],
        add: ['notes', 'chords'] });
    }
    body = `<div class="v209-book-tabs">${tabs}</div>${layerBody}`;
  }
  return `<div class="v184-book">
    <div class="v184-book-head">
      <span class="v184-book-title">${esc(title)}</span>
      <button class="v184-book-close" data-action="book-close" aria-label="Close book">✕</button>
    </div>
    <div class="v184-book-feed">${body}</div>
    <div class="v184-book-nav">
      <button class="v184-book-arrow" data-action="book-prev" ${page === 0 ? 'disabled' : ''} aria-label="Previous page">◀</button>
      <button class="v184-book-arrow" data-action="book-next" ${page >= total ? 'disabled' : ''} aria-label="Next page">▶</button>
    </div>
  </div>`;
}

export function resetCardUi() {
  ui.cardTab = 'notes';
  ui.playlistsOpen = false;
  ui.sectionEdit = false;
  ui.bookPage = null;
  ui.deleteConfirm = false;
  ui.lickEdit = null; ui.chordEdit = null;
  ui.tuningsOpen = false; ui.tuningsError = '';
}

export function songView(songId, from) {
  const song = songById(songId);
  if (!song) return null; // caller falls back to Library home
  song.sections = song.sections || [];
  const fromName = from === 'search' ? 'Search results'
    : from && collectionById(from) ? collectionById(from).name : 'Library';
  const keyBpm = [song.key, song.bpm ? `${song.bpm} BPM` : ''].filter(Boolean).join(' · ');
  const chips = [
    keyBpm ? `<button class="v184-chip keybpm" data-action="meta-fields">${esc(keyBpm)}</button>` : '',
    `<button class="v184-chip tuning" data-action="meta-fields">${esc(effectiveTuning(song))}</button>`,
    ...genreList(song).map((g) => `<button class="v184-chip genre" data-action="meta-fields">${esc(g)}</button>`),
  ].join('') || '<button class="v184-chip add" data-action="meta-fields">＋ key · BPM · tuning</button>';
  const memberNames = state.collections
    .filter((c) => song.collectionIds.includes(c.id)).map((c) => c.name).join(' · ');
  const spotifyLink = song.spotifyUrl
    ? `<a class="spotify-open-link" href="${esc(song.spotifyUrl)}" target="_blank" rel="noopener noreferrer">Open in Spotify ↗</a>`
    : (song.sourceUrl
      ? `<a class="spotify-open-link" href="${esc(song.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open source ↗</a>` : '');
  const deleteBlock = ui.deleteConfirm
    ? `<span class="delete-confirm-inline">Delete?
        <button class="danger-btn" data-action="delete-song-confirm">Delete</button>
        <button class="cancel-btn" data-action="delete-song-cancel">Cancel</button></span>`
    : '<button class="v184-delete" data-action="delete-song">Delete</button>';

  let body;
  if (ui.lickEdit) {
    body = lickEditorView();
  } else if (ui.chordEdit) {
    body = chordEditorView(song);
  } else if (ui.bookPage != null) {
    body = bookView(song);
  } else {
    const tab = ui.cardTab;
    const tabs = [['notes', 'Notes'], ['tone', 'Tone'], ['fields', 'Fields']]
      .map(([v, label]) => `<button class="v184-tab${tab === v ? ' on' : ''}"
        data-action="card-tab" data-value="${v}">${label}</button>`).join('');
    let panel = '';
    if (tab === 'tone') {
      panel = `<div class="v184-label">Tone Notes</div>
        <textarea class="song-notes v184-tone" data-field="tone"
          placeholder="Pocket-amp patch…">${esc(song.tone)}</textarea>`;
    } else if (tab === 'fields') {
      panel = `<div class="field-grid">
          ${tuningFieldRow(song)}
          ${keyFieldRow(song)}
          ${fieldRow('BPM', 'bpm', song.bpm, 'placeholder="120" inputmode="numeric"')}
          ${fieldRow('Duration', 'durationText', fmtClock(songDurationSec(song)), 'placeholder="3:30" inputmode="numeric"')}
        </div>
        ${genreChipBox(song)}
        ${fieldRow('Source', 'sourceUrl', song.sourceUrl, 'placeholder="https://…" inputmode="url"')}`;
    } else {
      panel = `<div class="v184-label">Personal Notes</div>
        <textarea class="song-notes" data-field="notes"
          placeholder="Chords, licks, reminders…">${esc(song.notes)}</textarea>
        ${sectionsProgressHtml(song)}
        <div class="v184-sections-head">
          <span>Sections</span>
          <button class="v184-edit-toggle" data-action="sections-edit-toggle">${ui.sectionEdit ? 'Done' : 'Edit'}</button>
        </div>
        ${sectionsListHtml(song, { editing: ui.sectionEdit, controls: true })}
        <button class="v184-add-section" data-action="add-section">＋ Add Section</button>`;
    }
    body = `
    <div class="v184-chips">${chips}</div>
    <button class="v184-playlists-row" data-action="playlists-toggle">Playlists: ${esc(memberNames || 'none')} ${ui.playlistsOpen ? '▾' : '›'}</button>
    ${ui.playlistsOpen ? collectionsBlock(song) : ''}
    <div class="v184-tabs">${tabs}</div>
    <div class="v184-panel">${panel}</div>`;
  }

  return `
    <div class="song-head">
      <input class="song-title-input" type="text" data-field="title" value="${esc(song.title)}"
        autocomplete="off" aria-label="Song title">
      <input class="song-artist-input" type="text" data-field="artist" value="${esc(song.artist)}"
        placeholder="Artist" autocomplete="off" aria-label="Artist">
    </div>
    ${sectionsProgressHtml(song)}
    ${body}
    <div class="song-foot-links">${spotifyLink}</div>
    <div class="song-bottom-bar">
      <button class="bar-back-pill" data-action="back-list">‹ ${esc(fromName)}</button>
      <button class="accent-btn practice-song-btn" data-action="practice-song" data-id="${song.id}">▶ Practice</button>
      ${deleteBlock}
    </div>
    ${tuningsModal(song)}`;
}

// Cross-tab entry (Notes -> song card). Back lands on All Songs.

let rowDrag = null;

// v187 rename commit (blur/Enter). Empty or unchanged cancels;
// duplicate keeps the editor open with a notice.
function commitRename(root, input, rerender) {
  const id = input.dataset.renameInput;
  if (ui.renameOpen !== id) return;
  const col = collectionById(id);
  const name = input.value.trim();
  if (!col || !name || name === col.name) {
    ui.renameOpen = null; ui.renameError = '';
    rerender();
    return;
  }
  const res = renameCollection(id, name);
  if (!res.ok) {
    ui.renameError = `"${name}" already exists`;
    rerender();
    const again = root.querySelector('[data-rename-input]');
    if (again) { again.focus(); again.select(); }
    return;
  }
  ui.renameOpen = null; ui.renameError = '';
  buzz(10);
  rerender();
}

export function wireLibraryPointer(root, rerender) {
  if (root.dataset.v186Wired) return;
  root.dataset.v186Wired = '1';

  root.addEventListener('focusin', (e) => {
    if (e.target.dataset && e.target.dataset.keyInput !== undefined
      && Date.now() >= (ui.keySuggestSuppressUntil || 0)) {
      updateKeySuggestionBox(e.target);
    }
  });
  root.addEventListener('focusout', (e) => {
    if (e.target.dataset && e.target.dataset.keyInput !== undefined) {
      const input = e.target;
      setTimeout(() => hideKeySuggestionBox(input), 150);
    }
    if (e.target.dataset && e.target.dataset.renameInput !== undefined) {
      commitRename(root, e.target, rerender);
    }
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.dataset && e.target.dataset.tuningAdd !== undefined) {
      if (e.key === 'Enter') { e.preventDefault(); commitTuningAdd(root, rerender); }
      return;
    }
    if (!e.target.dataset || e.target.dataset.renameInput === undefined) return;
    if (e.key === 'Enter') { e.preventDefault(); commitRename(root, e.target, rerender); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      ui.renameOpen = null; ui.renameError = '';
      rerender();
    }
  });
  // Pick on pointerdown (old app used mousedown) so blur doesn't eat the tap.
  root.addEventListener('pointerdown', (e) => {
    const pick = e.target.closest && e.target.closest('.v186-key-suggest');
    if (pick) {
      e.preventDefault();
      const v = ui.view;
      if (v.type !== 'song') return;
      updateSong(v.songId, { key: pick.dataset.value });
      buzz(10);
      ui.keySuggestSuppressUntil = Date.now() + 400;
      ui.suppressClickUntil = Date.now() + 400;
      rerender();
      const input = root.querySelector('[data-key-input]');
      if (input) input.focus();
      return;
    }
    const secHandle = e.target.closest && e.target.closest('.v186-drag-handle');
    const songHandle = e.target.closest && e.target.closest('.v187-song-drag-handle');
    let row; let rows; let onDrop;
    if (secHandle && ui.view.type === 'song') {
      row = secHandle.closest('.v184-sec-row');
      rows = [...root.querySelectorAll('.v184-sec-row:not(.editing):not(.v213-loop-row):not(.v219-gap-row)')];
      onDrop = (from, to) => {
        const song = songById(ui.view.songId);
        if (!song) return;
        reorderSectionsChronological(song, from, to);
        save();
      };
    } else if (songHandle && ui.view.type === 'main' && ui.folderOpen) {
      row = songHandle.closest('[data-song-row]');
      rows = [...root.querySelectorAll('[data-song-row]')];
      const collectionId = ui.filter;
      onDrop = (from, to) => {
        const ids = rows.map((r) => r.dataset.songRow);
        const [moved] = ids.splice(from, 1);
        ids.splice(to, 0, moved);
        reorderCollection(collectionId, ids);
      };
    } else return;
    const handle = secHandle || songHandle;
    const startIdx = rows.indexOf(row);
    if (startIdx < 0 || rows.length < 2) return;
    e.preventDefault();
    ui.suppressClickUntil = Date.now() + 600;
    const rects = rows.map((r) => r.getBoundingClientRect());
    const heights = rows.map((r, i) => rects[i].height || r.offsetHeight || 44);
    let tops = rects.map((r) => r.top);
    if (tops.every((t) => t === tops[0])) {
      let acc = 0;
      tops = heights.map((h) => { const t = acc; acc += h + 6; return t; });
    }
    rowDrag = {
      rows, heights, tops, startIdx, targetIdx: startIdx,
      startY: e.clientY, pointerId: e.pointerId, onDrop,
    };
    row.classList.add('dragging');
    try { handle.setPointerCapture(e.pointerId); } catch { /* jsdom */ }
  });
  root.addEventListener('pointermove', (e) => {
    if (!rowDrag || e.pointerId !== rowDrag.pointerId) return;
    e.preventDefault();
    const { rows, heights, tops, startIdx } = rowDrag;
    const dy = e.clientY - rowDrag.startY;
    rows[startIdx].style.transform = `translateY(${dy}px)`;
    const center = tops[startIdx] + dy + heights[startIdx] / 2;
    let target = startIdx;
    rows.forEach((r, i) => {
      if (i === startIdx) return;
      const c = tops[i] + heights[i] / 2;
      if (i > startIdx && center > c) target = Math.max(target, i);
      if (i < startIdx && center < c) target = Math.min(target, i);
    });
    rowDrag.targetIdx = target;
    const shift = heights[startIdx] + 6;
    rows.forEach((r, i) => {
      if (i === startIdx) return;
      let t = '';
      if (startIdx < target && i > startIdx && i <= target) t = `translateY(${-shift}px)`;
      if (startIdx > target && i >= target && i < startIdx) t = `translateY(${shift}px)`;
      r.style.transform = t;
    });
  });
  const endDrag = (e) => {
    if (!rowDrag || (e.pointerId !== undefined && e.pointerId !== rowDrag.pointerId)) return;
    const { rows, startIdx, targetIdx, onDrop } = rowDrag;
    rowDrag = null;
    ui.suppressClickUntil = Date.now() + 600;
    rows.forEach((r) => { r.style.transform = ''; r.classList.remove('dragging'); });
    if (targetIdx === startIdx) return;
    onDrop(startIdx, targetIdx);
    buzz(10);
    rerender();
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);
  // Swallow the click that follows a drag / key pick before app delegation.
  root.addEventListener('click', (e) => {
    if (Date.now() < (ui.suppressClickUntil || 0)
      && e.target.closest && e.target.closest('.v184-sec-row, .v186-key-suggest, [data-song-row]')) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
}


// v203: chord editor actions, shared by song card + Practice
// overlay. Returns true when handled.
export function handleChordEditorAction(song, action, el, rerender) {
  if (!ui.chordEdit) return false;
  if (action === 'chord-search-pick') {
    applyChordNameToDraft(song, el.dataset.name);
    buzz(10);
    rerender();
  } else if (action === 'chord-name-pick') {
    ui.chordEdit.draft.name = el.dataset.name;
    buzz(10);
    rerender();
  } else if (action === 'chord-editor-voicing') {
    // v215: draft-driven, identical in add and edit; Save persists.
    if (ui.chordEdit) {
      const d = ui.chordEdit.draft;
      const { list, idx } = draftVoicings(song, d);
      if (list.length > 1) {
        const next = list[(idx + Number(el.dataset.dir) + list.length) % list.length];
        ui.chordEdit.draft = { ...emptyChord(),
          ...fretsToDiagram(d.name, next.frets, next.barres, next.kind === 'custom'),
          name: d.name };
      }
    }
    rerender();
  } else if (action === 'chord-close') {
    ui.chordEdit = null;
    rerender();
  } else if (action === 'chord-dot') {
    if (ui.chordEdit) {
      const d = ui.chordEdit.draft;
      const st = Number(el.dataset.string); const fret = Number(el.dataset.fret);
      d.frets[st] = d.frets[st] === fret ? null : fret;
      if (d.frets[st] !== null) d.strings[st] = null;
      renameDraftFromFingering(song);
      rerender();
    }
  } else if (action === 'chord-head') {
    if (ui.chordEdit) {
      const d = ui.chordEdit.draft;
      const st = Number(el.dataset.string);
      const cur = d.strings[st] ?? null;
      d.strings[st] = cur === null ? 'o' : cur === 'o' ? 'x' : null;
      if (d.strings[st] !== null) d.frets[st] = null;
      renameDraftFromFingering(song);
      rerender();
    }
  } else if (action === 'chord-barre') {
    if (ui.chordEdit) {
      const d = ui.chordEdit.draft;
      const fret = Number(el.dataset.fret);
      if (!Array.isArray(d.barres)) d.barres = [];
      const idx = d.barres.findIndex((b) => Number(b.fret) === fret);
      if (idx >= 0) d.barres.splice(idx, 1);
      else {
        const dots = d.frets.map((v, i) => (v === fret ? i : null)).filter((i) => i !== null);
        if (dots.length >= 2) d.barres.push({ fret, fromStr: dots[0], toStr: dots[dots.length - 1] });
        else if (dots.length === 1) d.barres.push({ fret, fromStr: dots[0], toStr: 5 });
        else d.barres.push({ fret, fromStr: 0, toStr: 5 });
      }
      renameDraftFromFingering(song);
      rerender();
    }
  } else if (action === 'chord-save') {
    const edit = ui.chordEdit;
    const sec = edit && song.sections.find((x) => x.id === edit.secId);
    const block = sec && ensureBlocks(sec)[edit.blockIndex];
    if (sec && block && edit) {
      const d = edit.draft;
      const frets = draftFrets(d);
      const top = analyzeChord(frets, effectiveTuning(song)).candidates[0];
      const name = (d.name || '').trim() || (top && top.name) || '?';
      const barres = (d.barres || []).map((b) => ({
        fret: normalizeStartFret(d.startFret) + Number(b.fret) - 1,
        fromStr: b.fromStr, toStr: b.toStr,
      }));
      const chip = { name, voicing: { frets, custom: true, ...(barres.length ? { barres } : {}) } };
      if (edit.chipIndex !== null && edit.chipIndex !== undefined) {
        block.chips[edit.chipIndex] = chip;
      } else {
        block.chips.push(chip);
      }
      if (!Array.isArray(state.chordLibrary)) state.chordLibrary = [];
      const libEntry = { ...fretsToDiagram(name, frets, barres, true), name };
      const libIdx = state.chordLibrary.findIndex((c) => c.name === name);
      if (libIdx >= 0) state.chordLibrary[libIdx] = libEntry;
      else state.chordLibrary.push(libEntry);
      syncSecFromBlocks(sec);
      save(); buzz(10);
    }
    ui.chordEdit = null;
    rerender();
  } else if (action === 'chord-delete') {
    if (!confirm('Remove this chord?')) return true;
    const edit = ui.chordEdit;
    const sec = edit && song.sections.find((x) => x.id === edit.secId);
    const block = sec && ensureBlocks(sec)[edit.blockIndex];
    if (sec && block && edit.chipIndex !== null && edit.chipIndex !== undefined) {
      block.chips.splice(edit.chipIndex, 1);
      syncSecFromBlocks(sec);
      save();
    }
    ui.chordEdit = null;
    rerender();
  } else {
    return false;
  }
  return true;
}

export function handleChordEditorInput(el, song) {
  if (!(el.dataset && el.dataset.chordField && ui.chordEdit)) return false;
  const d = ui.chordEdit.draft;
  if (el.dataset.chordField === 'startFret') {
    // v208: numeric + applied immediately. Surgical DOM update of
    // grid + analyzer candidates only, so the input keeps focus
    // while typing (full rerender would drop it / reload player).
    const clean = String(el.value).replace(/[^0-9]/g, '').slice(0, 2);
    if (el.value !== clean) el.value = clean;
    d.startFret = normalizeStartFret(clean);
    if (song) renameDraftFromFingering(song);
    const editor = el.closest && el.closest('.v188-editor');
    if (editor) {
      const grid = editor.querySelector('.v188-chord-grid-wrap');
      if (grid) grid.innerHTML = song ? chordEditorGridHtml(song, d) : chordEditorSvg(d);
      if (song) {
        const cand = editor.querySelector('[data-chord-candidates]');
        if (cand) cand.innerHTML = chordCandidatesHtml(song, d);
        const nameInput = editor.querySelector('[data-chord-field="name"]');
        const top = chordCandidates(song, d)[0];
        if (nameInput) { nameInput.placeholder = top ? top.name : 'Chord name…'; nameInput.value = d.name || ''; }
      }
    }
    return true;
  }
  d[el.dataset.chordField] = el.value;
  if (el.dataset.chordField === 'name' && song) {
    // v214: typing a valid name changes the diagram immediately;
    // suggestions update surgically so the input keeps focus.
    const typed = el.value;
    if (applyChordNameToDraft(song, typed)) ui.chordEdit.draft.name = typed;
    const nd = ui.chordEdit.draft;
    const editor = el.closest && el.closest('.v188-editor');
    if (editor) {
      const grid = editor.querySelector('.v188-chord-grid-wrap');
      if (grid) grid.innerHTML = chordEditorGridHtml(song, nd);
      const cand = editor.querySelector('[data-chord-candidates]');
      if (cand) cand.innerHTML = chordCandidatesHtml(song, nd);
      const search = editor.querySelector('[data-chord-search]');
      if (search) search.innerHTML = chordSearchHtml(song, nd);
      const sf = editor.querySelector('[data-chord-field="startFret"]');
      if (sf) sf.value = String(normalizeStartFret(nd.startFret));
    }
  }
  return true;
}

// Blur/change: show the normalized number actually in effect.
export function handleChordEditorChange(el) {
  if (el.dataset && el.dataset.chordField === 'startFret' && ui.chordEdit) {
    ui.chordEdit.draft.startFret = normalizeStartFret(el.value);
    el.value = String(ui.chordEdit.draft.startFret);
    return true;
  }
  return false;
}

export function handleCardAction(action, el, rerender) {
  const v = ui.view;
  const song = songById(v.songId);
  if (!song) return;
  const chordResult = handleChordAction(song, action, el, save, rerender);
  if (chordResult === true) return;
  if (chordResult === 'create' || chordResult === 'edit') {
    openChordEditor(song, chipUi.createTarget);
    rerender();
    return;
  }
  if (handleChordEditorAction(song, action, el, rerender)) return;
  if (action === 'set-earcopy') {
    updateSong(song.id, { earCopy: el.dataset.value });
    buzz(10);
    rerender();
  } else if (action === 'toggle-collection') {
    toggleSongCollection(song.id, el.dataset.id);
    buzz(10);
    rerender();
  } else if (action === 'genre-add') {
    setGenres(song, [...genreList(song), el.dataset.value]);
    buzz(10);
    rerender();
  } else if (action === 'genre-remove') {
    setGenres(song, genreList(song).filter((g) => g !== el.dataset.value));
    rerender();
  } else if (action === 'card-tab') {
    ui.cardTab = el.dataset.value;
    rerender();
  } else if (action === 'meta-fields') {
    ui.cardTab = 'fields';
    ui.bookPage = null;
    rerender();
  } else if (action === 'playlists-toggle') {
    ui.playlistsOpen = !ui.playlistsOpen;
    rerender();
  } else if (action === 'sections-edit-toggle') {
    ui.sectionEdit = !ui.sectionEdit;
    rerender();
  } else if (action === 'section-check') {
    const now = Date.now();
    if (ui.lastCheckTap.id === el.dataset.id && now - ui.lastCheckTap.at < 400) {
      const sec = song.sections.find((x) => x.id === el.dataset.id);
      if (sec) { sec.learned = !sec.learned; save(); buzz(10); }
      ui.lastCheckTap = { id: null, at: 0 };
      rerender();
    } else {
      ui.lastCheckTap = { id: el.dataset.id, at: now };
    }
  } else if (action === 'tunings-open') {
    ui.tuningsOpen = true;
    ui.tuningsError = '';
    rerender();
  } else if (action === 'tunings-close') {
    ui.tuningsOpen = false;
    ui.tuningsError = '';
    rerender();
  } else if (action === 'tunings-modal') {
    // Clicks inside the modal that hit no control: don't fall through
    // to the backdrop's close action.
  } else if (action === 'tuning-pick') {
    updateSong(song.id, { tuning: el.dataset.value });
    ui.tuningsOpen = false;
    ui.tuningsError = '';
    buzz(10);
    rerender();
  } else if (action === 'tuning-delete') {
    // Saved list only — songs using it keep their tuning.
    if (Array.isArray(state.tunings)) {
      state.tunings = state.tunings.filter((t) => t !== el.dataset.value);
      save();
    }
    rerender();
  } else if (action === 'tuning-add') {
    commitTuningAdd(document, rerender);
  } else if (action === 'tuning-clear') {
    updateSong(song.id, { tuning: '' });
    ui.tuningsOpen = false;
    ui.tuningsError = '';
    rerender();
  } else if (action === 'key-pick') {
    updateSong(song.id, { key: el.dataset.value });
    buzz(10);
    rerender();
  } else if (action === 'section-drag-handle') {
    // Drag is pointer-driven (see wireCardPointer); click alone does nothing.
  } else if (action === 'open-book') {
    // v209: a drag (or tap on the drag handle) never opens notes.
    if (Date.now() < (ui.suppressClickUntil || 0)) return;
    const idx = song.sections.findIndex((x) => x.id === el.dataset.id);
    if (idx >= 0) {
      ensureBlocks(song.sections[idx]);
      save();
      ui.bookPage = idx + 1;
      rerender();
      window.scrollTo(0, 0);
    }
  } else if (action === 'book-layer') {
    ui.bookLayer = el.dataset.layer || 'play';
    rerender();
  } else if (action === 'book-close') {
    ui.bookPage = null;
    rerender();
  } else if (action === 'book-prev') {
    if (ui.bookPage > 0) { ui.bookPage -= 1; rerender(); }
  } else if (action === 'book-next') {
    if (ui.bookPage < song.sections.length) {
      ensureBlocks(song.sections[ui.bookPage]);
      save();
      ui.bookPage += 1;
      rerender();
    }
  } else if (action === 'book-add-notes') {
    const sec = song.sections[ui.bookPage - 1];
    if (sec) {
      ensureBlocks(sec).push({ type: 'notes', text: '' });
      syncSecFromBlocks(sec);
      save();
      rerender();
      const areas = document.querySelectorAll('.v184-block-text');
      if (areas.length) areas[areas.length - 1].focus();
    }
  } else if (action === 'book-add-chords') {
    const sec = song.sections[ui.bookPage - 1];
    if (sec) {
      if (!chordsBlock(sec)) {
        ensureBlocks(sec).push({ type: 'chords', chips: [], leftover: [] });
        save();
        rerender();
      }
      const block = chordsBlock(sec);
      const idx = ensureBlocks(sec).indexOf(block);
      openChordEditor(song, { secId: sec.id, blockIndex: idx, chipIndex: null });
      rerender();
    }
  } else if (action === 'book-add-lick') {
    const sec = currentBookSection(song);
    if (sec) {
      const blocks = ensureBlocks(sec);
      blocks.push({ type: 'lick', lick: emptyLick() });
      save();
      ui.lickEdit = { blockIndex: blocks.length - 1, draft: emptyLick() };
      rerender();
    }
  } else if (action === 'lick-open') {
    const sec = currentBookSection(song);
    const block = sec && ensureBlocks(sec)[Number(el.dataset.index)];
    if (block && block.type === 'lick') {
      ui.lickEdit = { blockIndex: Number(el.dataset.index), draft: clone(block.lick || emptyLick()) };
      rerender();
    }
  } else if (action === 'lick-close') {
    ui.lickEdit = null;
    rerender();
  } else if (action === 'lick-save') {
    const sec = currentBookSection(song);
    if (sec && ui.lickEdit) {
      const d = ui.lickEdit.draft;
      d.name = (d.name || '').trim() || 'Unnamed lick';
      if (!LICK_TUNINGS[d.tuning] && !(d.customTuning || '').trim()) d.tuning = 'EADGBe';
      if ((d.customTuning || '').trim()) d.tuning = d.customTuning.trim();
      delete d.customTuning;
      ensureBlocks(sec)[ui.lickEdit.blockIndex] = { type: 'lick', lick: clone(d) };
      save(); buzz(10);
    }
    ui.lickEdit = null;
    rerender();
  } else if (action === 'lick-delete') {
    if (!confirm('Delete this lick?')) return;
    const sec = currentBookSection(song);
    if (sec && ui.lickEdit) {
      ensureBlocks(sec).splice(ui.lickEdit.blockIndex, 1);
      save();
    }
    ui.lickEdit = null;
    rerender();
  } else if (action === 'lick-add-beat') {
    if (ui.lickEdit) {
      for (let i = 0; i < 4; i++) ui.lickEdit.draft.beats.push(Array(6).fill(null));
      rerender();
      const grid = document.querySelector('.v188-grid-wrap');
      if (grid) grid.scrollLeft = 99999;
    }
  } else if (action === 'lick-remove-beat') {
    if (ui.lickEdit && ui.lickEdit.draft.beats.length > 1) {
      ui.lickEdit.draft.beats.splice(Number(el.dataset.beat), 1);
      rerender();
    }
  } else if (action === 'gap-convert') {
    // v219: one tap materializes the unmapped span as a section,
    // then opens its book page for notes/chords.
    const gap = unmappedGaps(song).find((g) => g.id === el.dataset.id)
      || { startSec: Number(el.dataset.start),
           endSec: el.dataset.end === '' ? null : Number(el.dataset.end) };
    if (!Number.isFinite(gap.startSec)) return;
    const sec = materializeGap(song, gap, uid());
    ensureBlocks(sec);
    save();
    buzz(15);
    ui.bookPage = song.sections.indexOf(sec) + 1;
    rerender();
    window.scrollTo(0, 0);
  } else if (action === 'add-section') {
    normalizeSmartSections(song);
    song.sections.push({ id: uid(), name: '', start: '0:00', end: '', loops: [] });
    normalizeSmartSections(song);
    ui.sectionEdit = true;
    save();
    rerender();
    const inputs = document.querySelectorAll('.section-name');
    if (inputs.length) inputs[inputs.length - 1].focus();
  } else if (action === 'delete-loop') {
    const sec = song.sections.find((x) => x.id === el.dataset.id);
    const loop = sec && (sec.loops || []).find((l) => l.id === el.dataset.loop);
    if (!confirm(`Delete loop "${(loop && loop.name) || 'this loop'}"?`)) return;
    sec.loops = sec.loops.filter((l) => l.id !== el.dataset.loop);
    save(); rerender();
  } else if (action === 'delete-section') {
    const sec = song.sections.find((x) => x.id === el.dataset.id);
    if (!confirm(`Delete "${(sec && sec.name) || 'this section'}"?`)) return;
    song.sections = song.sections.filter((x) => x.id !== el.dataset.id);
    if (ui.bookPage != null && ui.bookPage > song.sections.length) ui.bookPage = song.sections.length;
    save();
    rerender();
  } else if (action === 'delete-song') {
    ui.deleteConfirm = true;
    rerender();
  } else if (action === 'delete-song-cancel') {
    ui.deleteConfirm = false;
    rerender();
  } else if (action === 'delete-song-confirm') {
    deleteAudio(song.id).catch(() => {});
    deleteSong(song.id);
    ui.deleteConfirm = false;
    if (v.from === 'search') {
      ui.view = { type: 'search', collectionId: ui.yt.collectionId };
    } else {
      ui.view = { type: 'main' };
      ui.filter = v.from || 'all';
    }
    rerender();
  }
}

// Returns true when the input belonged to the song card.
export function handleCardInput(el, rerender) {
  const v = ui.view;
  if (v.type === 'song') {
    const song = songById(v.songId);
    if (song && el.dataset && el.dataset.lickCell !== undefined && ui.lickEdit) {
      const clean = el.value.replace(/[^0-9x]/gi, '');
      el.value = clean;
      ui.lickEdit.draft.beats[Number(el.dataset.beat)][Number(el.dataset.string)] = clean === '' ? null : clean;
      el.classList.toggle('on', clean !== '');
      const pre = document.getElementById('lick-tab-preview');
      if (pre) pre.textContent = lickTabText(ui.lickEdit.draft);
      return true;
    }
    if (song && el.dataset && el.dataset.lickField && ui.lickEdit) {
      ui.lickEdit.draft[el.dataset.lickField] = el.value;
      return true;
    }
    if (song && handleChordEditorInput(el, song)) return true;
    if (handleBlockInput(song, el, save)) return true;
    if (song && el.dataset && el.dataset.section) {
      const sec = song.sections.find((x) => x.id === el.dataset.section);
      if (sec) { sec[el.dataset.sectionField] = el.value; save(); }
      return true;
    }
    if (song && el.dataset && el.dataset.genreInput !== undefined) {
      if (el.value.includes(';')) {
        setGenres(song, [...genreList(song), ...el.value.split(';')]);
        rerender();
        const input = document.querySelector('[data-genre-input]');
        if (input) input.focus();
      }
      return true;
    }
    if (song && el.dataset && el.dataset.field && el.dataset.field !== 'durationText') {
      updateSong(song.id, { [el.dataset.field]: el.value });
      if (el.dataset.keyInput !== undefined) updateKeySuggestionBox(el);
      return true;
    }
  }
  return false;
}

export function handleCardChange(el, rerender) {
  const v = ui.view;
  if (v.type !== 'song') return;
  const song = songById(v.songId);
  if (!song) return;
  if (handleChordEditorChange(el)) return;

  if (el.dataset.lickTuning !== undefined && ui.lickEdit) {
    if (el.value === 'custom') {
      ui.lickEdit.draft.customTuning = LICK_TUNINGS[ui.lickEdit.draft.tuning] ? '' : ui.lickEdit.draft.tuning;
      ui.lickEdit.draft.tuning = ui.lickEdit.draft.customTuning || '';
    } else {
      ui.lickEdit.draft.tuning = el.value;
      delete ui.lickEdit.draft.customTuning;
    }
    if (rerender) rerender();
    return;
  }
  if (el.dataset.genreInput !== undefined) {
    if (el.value.trim()) { setGenres(song, [...genreList(song), ...el.value.split(';')]); if (rerender) rerender(); }
    return;
  }
  if (el.dataset.blockSection) return; // autosaved on input
  if (el.dataset.section) {
    const sec = song.sections.find((s) => s.id === el.dataset.section);
    if (sec) {
      sec[el.dataset.sectionField] = el.value.trim();
      normalizeSmartSections(song); // re-sort, ends recompute
      if (el.dataset.sectionField === 'start'
        && song.sections.some((x) => x.id !== sec.id
          && Math.abs(parseClock(x.start) - parseClock(sec.start)) < 0.5)) {
        alert('Another section already starts at this time — both are kept, adjust one start.');
      }
      save();
      if (rerender) rerender();
    }
    return;
  }
  if (el.dataset.field === 'durationText') {
    const sec = parseClock(el.value.trim());
    song.durationMs = sec != null && sec > 0 ? Math.round(sec * 1000) : null;
    song.duration = el.value.trim();
    save();
    if (rerender) rerender();
    return;
  }

  const field = el.dataset.field;
  if (!field) return;
  let value = el.value.trim();
  if (field === 'title' && !value) {
    el.value = song.title; // title is required; revert blank
    return;
  }
  if (field === 'sourceUrl' && value && !/^https?:\/\//i.test(value)) {
    value = `https://${value}`;
    el.value = value;
  }
  updateSong(song.id, { [field]: value });
}

export function handleCardSubmit(form, rerender) {
  const v = ui.view;
  if (v.type !== 'song') return false;
  const song = songById(v.songId);
  if (!song) return false;
  return false;
}
