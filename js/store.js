// State + persistence. Local-first: everything lives in localStorage.

// Category colours are theme-independent (same in Guitar Space).
export const CATEGORIES = [
  { name: 'REI', color: '#e07a5f' },
  { name: 'JACK WHITE', color: '#d64545' },
  { name: 'RHYTHM', color: '#2a9d8f' },
  { name: 'SPEED', color: '#e9c46a' },
  { name: 'TAPPING', color: '#8b7fd4' },
  { name: 'IMPROVISATION', color: '#5b8dd9' },
  { name: 'CREATION', color: '#6ab04c' },
  { name: 'FRETBOARD', color: '#d470a8' },
];

// Cyberpunk track colours; weekly uses the picked category's colour,
// with #fcee0a as the no-focus fallback / week-strip dot.
export const TRACK_COLORS = { weekly: '#fcee0a', jam: '#ff2a6d', freedom: '#05d9e8' };
const KEY = 'gpt-state-v1';

export function titleCase(name) {
  return name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function categoryColor(name) {
  const cat = CATEGORIES.find((c) => c.name === name);
  return cat ? cat.color : TRACK_COLORS.weekly;
}

export function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function emptyDay() {
  return {
    weekly: { checked: false, played: false, workedOn: false },
    jam: { checked: false, played: false, workedOn: false },
    freedom: { checked: false },
  };
}

// --- Library (slice 2): songs as rich objects, collections of songs. ---

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const STANDING = [
  ['jw', 'JW', '#d64545'],
  ['rei', 'REI', '#e07a5f'],
  ['rhythm', 'RHYTHM', '#2a9d8f'],
  ['speed', 'SPEED', '#e9c46a'],
  ['tapping', 'TAPPING', '#8b7fd4'],
  ['jam', 'JAM', '#ff2a6d'],
];

function seedCollections() {
  return [
    ...STANDING.map(([id, name, color]) => ({ id, name, kind: 'standing', color })),
    ...STANDING.map(([id, name, color]) => (
      { id: `${id}-workout`, name: `${name} Workout`, kind: 'workout', color }
    )),
    { id: 'techniques', name: 'Techniques', kind: 'custom', color: '#8b7fd4' },
    { id: 'solo', name: 'Solo', kind: 'custom', color: '#5b8dd9' },
  ];
}

// Smart collections are computed from song fields, never stored.
export const SMART_COLLECTIONS = [
  { id: 'all', name: 'All Songs', color: '#05d9e8', test: () => true },
  { id: 'ear-completed', name: '耳コピー完了', color: '#6ab04c', test: (s) => s.earCopy === 'completed' },
  { id: 'ear-in-progress', name: '耳コピー中', color: '#e9c46a', test: (s) => s.earCopy === 'in-progress' },
];

export function isSmartCollection(id) {
  return SMART_COLLECTIONS.some((c) => c.id === id);
}

export function collectionById(id) {
  return SMART_COLLECTIONS.find((c) => c.id === id)
    || state.collections.find((c) => c.id === id)
    || null;
}

export function songsInCollection(id) {
  const smart = SMART_COLLECTIONS.find((c) => c.id === id);
  if (smart) return state.songs.filter(smart.test);
  const members = state.songs.filter((s) => s.collectionIds.includes(id));
  // v187 manual order: collection.songOrder (lazy — absent until first
  // drag, then display order at that moment becomes the stored order).
  // Members not in songOrder (added later, any path) append in library
  // order; stale ids in songOrder are ignored.
  const col = state.collections.find((c) => c.id === id);
  if (!col || !Array.isArray(col.songOrder) || !col.songOrder.length) return members;
  const rank = new Map(col.songOrder.map((sid, i) => [sid, i]));
  return members
    .map((song, i) => [song, i])
    .sort((a, b) => (rank.get(a[0].id) ?? 1e9 + a[1]) - (rank.get(b[0].id) ?? 1e9 + b[1]))
    .map(([song]) => song);
}

// v187: persist a playlist's manual song order (prunes stale ids,
// appends any members missing from the given order).
export function reorderCollection(id, orderedIds) {
  const col = state.collections.find((c) => c.id === id);
  if (!col) return;
  const memberIds = new Set(
    state.songs.filter((s) => s.collectionIds.includes(id)).map((s) => s.id));
  const seen = new Set();
  col.songOrder = [];
  for (const sid of orderedIds) {
    if (memberIds.has(sid) && !seen.has(sid)) { seen.add(sid); col.songOrder.push(sid); }
  }
  for (const sid of memberIds) if (!seen.has(sid)) col.songOrder.push(sid);
  save();
}

// v187: rename a playlist. Everything internal keys off id; only
// Spotify Push/Import matches by name. Duplicate names (trimmed,
// case-insensitive, incl. smart collections) are refused.
export function renameCollection(id, name) {
  const col = state.collections.find((c) => c.id === id);
  const clean = String(name || '').trim();
  if (!col || !clean) return { ok: false, reason: 'empty' };
  const dupe = [...SMART_COLLECTIONS, ...state.collections]
    .some((c) => c.id !== id && c.name.trim().toLowerCase() === clean.toLowerCase());
  if (dupe) return { ok: false, reason: 'duplicate' };
  col.name = clean;
  save();
  return { ok: true };
}

export function songById(id) {
  return state.songs.find((s) => s.id === id) || null;
}

const CUSTOM_COLORS = ['#05d9e8', '#ff2a6d', '#e9c46a', '#6ab04c', '#8b7fd4', '#d470a8', '#2a9d8f'];

export function addCollection(name) {
  const customCount = state.collections.filter((c) => c.kind === 'custom').length;
  const collection = {
    id: uid(),
    name,
    kind: 'custom',
    color: CUSTOM_COLORS[customCount % CUSTOM_COLORS.length],
  };
  state.collections.push(collection);
  save();
  return collection;
}

export function deleteCollection(id) {
  state.collections = state.collections.filter((c) => c.id !== id);
  for (const song of state.songs) {
    song.collectionIds = song.collectionIds.filter((c) => c !== id);
  }
  save();
}

export function songByYoutubeId(videoId) {
  if (!videoId) return null;
  return state.songs.find((s) => (s.audio && s.audio.youtubeId === videoId)
    || (s.sourceUrl || '').includes(`v=${videoId}`)) || null;
}

export function addSong({
  title, artist = '', collectionId = null,
  status = 'want', earCopy = 'none', audio = null, sourceUrl = '',
}) {
  const song = {
    id: uid(),
    title,
    artist,
    status,
    earCopy,
    tuning: '',
    key: '',
    bpm: '',
    chords: '',
    notes: '',
    tone: '',
    sections: [],
    collectionIds: [],
    sourceUrl,
    // Practice (slice 3): audio source + remembered A/B, speed, loop.
    audio: audio || { kind: null, url: null, youtubeId: null, fileName: null },
    practice: { a: null, b: null, speed: 1, loop: false },
    createdAt: Date.now(),
  };
  if (collectionId === 'ear-in-progress') song.earCopy = 'in-progress';
  if (collectionId === 'ear-completed') song.earCopy = 'completed';
  if (collectionId && !isSmartCollection(collectionId)) {
    song.collectionIds.push(collectionId);
    const col = state.collections.find((c) => c.id === collectionId);
    if (col && Array.isArray(col.songOrder)) col.songOrder.push(song.id);
  }
  state.songs.push(song);
  save();
  return song;
}

// v223: adding a song that is already in the library from search must
// still put it in the chosen playlist. Before this, songFromResult
// returned the existing song untouched, so "✓ Added" showed but the
// song never landed in e.g. JAM Workout. Idempotent: re-adding a
// member changes nothing (and never toggles it out).
export function addSongToCollection(songId, collectionId) {
  const song = songById(songId);
  if (!song || !collectionId) return song;
  if (collectionId === 'ear-in-progress') song.earCopy = 'in-progress';
  else if (collectionId === 'ear-completed') song.earCopy = 'completed';
  else if (!isSmartCollection(collectionId) && !song.collectionIds.includes(collectionId)) {
    song.collectionIds.push(collectionId);
    const col = state.collections.find((c) => c.id === collectionId);
    if (col && Array.isArray(col.songOrder) && !col.songOrder.includes(songId)) {
      col.songOrder.push(songId);
    }
  }
  save();
  return song;
}

export function updateSong(id, patch) {
  const song = songById(id);
  if (!song) return null;
  Object.assign(song, patch);
  save();
  return song;
}

export function deleteSong(id) {
  state.songs = state.songs.filter((s) => s.id !== id);
  for (const col of state.collections) {
    if (Array.isArray(col.songOrder)) col.songOrder = col.songOrder.filter((x) => x !== id);
  }
  save();
}

export function toggleSongCollection(songId, collectionId) {
  const song = songById(songId);
  if (!song) return;
  const col = state.collections.find((c) => c.id === collectionId);
  if (song.collectionIds.includes(collectionId)) {
    song.collectionIds = song.collectionIds.filter((id) => id !== collectionId);
    if (col && Array.isArray(col.songOrder)) {
      col.songOrder = col.songOrder.filter((x) => x !== songId);
    }
  } else {
    song.collectionIds.push(collectionId);
    if (col && Array.isArray(col.songOrder) && !col.songOrder.includes(songId)) {
      col.songOrder.push(songId);
    }
  }
  save();
}

// Focus category -> standing collection id (others have no playlist yet).
const FOCUS_COLLECTION = { SPEED: 'speed', 'JACK WHITE': 'jw', REI: 'rei', RHYTHM: 'rhythm', TAPPING: 'tapping' };

export function focusCollectionId() {
  return (state.focus && FOCUS_COLLECTION[state.focus]) || null;
}

// This week's setup (This week tab): explicit picks win over inference.
export function setWeekSetup(patch) {
  state.weekSetup = { ...(state.weekSetup || {}), ...patch };
  save();
}

export function weekSetup() {
  return state.weekSetup || {};
}

// Current workout song: the This-week pick if it is still in the workout
// shelf, else the first song there. (No learning/learned/want tags.)
export function workoutSong(collectionId) {
  if (!collectionId) return null;
  const shelf = songsInCollection(`${collectionId}-workout`);
  const setup = weekSetup();
  const pickedId = collectionId === 'jam'
    ? setup.jamWorkoutSongId
    : setup.weeklyWorkoutSongId;
  const picked = shelf.find((s) => s.id === pickedId);
  if (picked) return picked;
  return [...shelf].sort((a, b) => a.createdAt - b.createdAt)[0] || null;
}

export function jamSong() {
  const id = weekSetup().jamSongId;
  return songsInCollection('jam').find((s) => s.id === id) || null;
}

// v195 saved tunings (old app): seeded once when absent — tunings
// already used in the library first (case-insensitive dedupe, library
// spelling wins), then the old defaults. An intentionally emptied
// list ([]) stays empty.
export const DEFAULT_TUNING = 'EADGBE';
// v196: empty tuning means standard — effective tuning defaults to
// EADGBE everywhere it is shown/matched; stored '' is never rewritten.
export function effectiveTuning(song) {
  return String((song && song.tuning) || '').trim() || DEFAULT_TUNING;
}
export const DEFAULT_TUNINGS = ['EADGBE', 'Drop D', 'DADGBE', 'Open G', 'Half Step Down'];
export function seedTunings(songs) {
  const out = []; const seen = new Set();
  const push = (t) => {
    const clean = String(t || '').trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase()); out.push(clean);
  };
  for (const song of songs || []) push(song.tuning);
  for (const t of DEFAULT_TUNINGS) push(t);
  return out;
}

function load() {
  const fresh = {
    focus: null, focusPickedDate: null, crossed: [], touches: {}, notes: [],
    songs: [], collections: seedCollections(), lastPracticeSongId: null, weekSetup: {},
    tunings: null,
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...fresh, ...JSON.parse(raw) };
      // Migrate pre-focusPickedDate state gracefully.
      if (s.focus && !s.focusPickedDate) s.focusPickedDate = dateKey();
      // Migrate pre-Library state: seed collections, empty songs.
      if (!Array.isArray(s.songs)) s.songs = [];
      if (!Array.isArray(s.collections) || !s.collections.length) s.collections = seedCollections();
      // Migrate pre-Practice songs: audio source + practice settings.
      for (const song of s.songs) {
        if (!song.audio) song.audio = { kind: null, url: null, youtubeId: null, fileName: null };
        if (!song.practice) song.practice = { a: null, b: null, speed: 1, loop: false };
      }
      if (!('lastPracticeSongId' in s)) s.lastPracticeSongId = null;
      if (!Array.isArray(s.tunings)) s.tunings = seedTunings(s.songs);
      if (!s.weekSetup || typeof s.weekSetup !== 'object') s.weekSetup = {};
      // Migrate pre-TAPPING shelves: playable mirrors the rotation
      // repertoire (REI/JW/RHYTHM/SPEED/TAPPING) plus Jam, and Working
      // on mirrors it with a workout shelf for each.
      const ensureShelf = (shelf, beforeId) => {
        if (s.collections.some((c) => c.id === shelf.id)) return;
        const at = s.collections.findIndex((c) => c.id === beforeId);
        if (at >= 0) s.collections.splice(at, 0, shelf);
        else s.collections.push(shelf);
      };
      ensureShelf({ id: 'tapping', name: 'TAPPING', kind: 'standing', color: '#8b7fd4' }, 'jam');
      ensureShelf({ id: 'tapping-workout', name: 'TAPPING Workout', kind: 'workout', color: '#8b7fd4' }, 'jam-workout');
      return s;
    }
  } catch { /* corrupted state -> start clean */ }
  fresh.tunings = seedTunings(fresh.songs);
  return fresh;
}

export const state = load();

export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function day(key = dateKey()) {
  if (!state.touches[key]) state.touches[key] = emptyDay();
  return state.touches[key];
}

export function peekDay(key) {
  return state.touches[key] || null;
}

// Next uncrossed category after the current focus, wrapping around.
export function suggestedNext() {
  const start = state.focus ? CATEGORIES.findIndex((c) => c.name === state.focus) : -1;
  for (let i = 1; i <= CATEGORIES.length; i++) {
    const cat = CATEGORIES[(start + i) % CATEGORIES.length];
    if (!state.crossed.includes(cat.name)) return cat.name;
  }
  return null;
}

export function pickFocus(name) {
  state.focus = name;
  state.focusPickedDate = dateKey();
  if (!state.crossed.includes(name)) state.crossed.push(name);
  // Full rotation done: start a fresh cycle with the current focus crossed.
  if (state.crossed.length >= CATEGORIES.length) state.crossed = [name];
  save();
}

export function uncross(name) {
  state.crossed = state.crossed.filter((c) => c !== name);
  save();
}

export function toggleCross(name) {
  if (state.crossed.includes(name)) uncross(name);
  else { state.crossed.push(name); save(); }
}

// Focus runs until the coming Saturday after it was picked
// (picked today -> this Saturday; picked on Saturday -> next Saturday).
export function untilDate() {
  const base = state.focusPickedDate || dateKey();
  const [y, m, d] = base.split('-').map(Number);
  const picked = new Date(y, m - 1, d);
  let offset = (6 - picked.getDay() + 7) % 7;
  if (offset === 0) offset = 7;
  const until = new Date(picked);
  until.setDate(picked.getDate() + offset);
  return until;
}

// Which parts of a track were done on a given day.
// A plain check-out with no part chosen counts as the whole track done.
function partsDone(t) {
  if (!t || !t.checked) return { played: false, workedOn: false };
  if (!t.played && !t.workedOn) return { played: true, workedOn: true };
  return { played: !!t.played, workedOn: !!t.workedOn };
}

// Daily suggestion from yesterday's touches: suggest the tracks/parts
// that were skipped. Returns { text, order } where order lists track
// keys in suggested-first order (Freedom always last, handled by caller).
export function dailySuggestion() {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = peekDay(dateKey(y));
  const weeklyName = state.focus ? titleCase(state.focus) : 'Weekly';

  if (!yesterday) {
    const name = state.focus ? weeklyName : titleCase(suggestedNext() || 'SPEED');
    return { text: `Daily suggestion: ${name}.`, order: ['weekly', 'jam'] };
  }

  const items = [];
  for (const track of ['weekly', 'jam']) {
    const done = partsDone(yesterday[track]);
    const missing = [];
    if (!done.played) missing.push('playlist');
    if (!done.workedOn) missing.push('workout');
    if (missing.length) {
      items.push({ track, missing, untouched: missing.length === 2 });
    }
  }

  if (!items.length) {
    return { text: 'All caught up — play what you love.', order: ['weekly', 'jam'] };
  }

  // Untouched tracks first, then partial ones.
  items.sort((a, b) => Number(b.untouched) - Number(a.untouched));
  const label = (it) => {
    const name = it.track === 'weekly' ? weeklyName : 'Jam';
    return it.untouched ? name : `${name} (${it.missing[0]})`;
  };
  const order = items.map((it) => it.track);
  for (const t of ['weekly', 'jam']) if (!order.includes(t)) order.push(t);
  return { text: `Daily suggestion: ${items.map(label).join(', ')}.`, order };
}

export function addNote(track, text) {
  state.notes.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    date: dateKey(),
    track,
    category: track === 'weekly' ? state.focus : null,
    text,
    ts: Date.now(),
  });
  save();
}

export function todaysNotes(track) {
  const today = dateKey();
  return state.notes.filter((n) => n.date === today && n.track === track);
}

export function allTodaysNotes() {
  const today = dateKey();
  return state.notes
    .filter((n) => n.date === today)
    .sort((a, b) => (a.ts || 0) - (b.ts || 0)); // oldest first
}

export function deleteNote(id) {
  state.notes = state.notes.filter((n) => n.id !== id);
  save();
}

export function updateNote(id, text) {
  const note = state.notes.find((n) => n.id === id);
  if (!note) return;
  note.text = text;
  save();
}
