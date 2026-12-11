// State + persistence. Local-first: everything lives in localStorage.

export const CATEGORIES = [
  { name: 'REI', color: '#f472b6' },
  { name: 'JACK WHITE', color: '#d4d4d8' },
  { name: 'RHYTHM', color: '#fb923c' },
  { name: 'SPEED', color: '#facc15' },
  { name: 'TAPPING', color: '#38bdf8' },
  { name: 'IMPROVISATION', color: '#a78bfa' },
  { name: 'CREATION', color: '#34d399' },
  { name: 'FRETBOARD', color: '#f87171' },
];

export const TRACK_COLORS = { jam: '#c084fc', freedom: '#2dd4bf' };
const KEY = 'gpt-state-v1';

export function titleCase(name) {
  return name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function categoryColor(name) {
  const cat = CATEGORIES.find((c) => c.name === name);
  return cat ? cat.color : '#a855f7';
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

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { focus: null, crossed: [], touches: {}, notes: [], ...JSON.parse(raw) };
  } catch { /* corrupted state -> start clean */ }
  return { focus: null, crossed: [], touches: {}, notes: [] };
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
  if (!state.crossed.includes(name)) state.crossed.push(name);
  // Full rotation done: start a fresh cycle with the current focus crossed.
  if (state.crossed.length >= CATEGORIES.length) state.crossed = [name];
  save();
}

export function uncross(name) {
  state.crossed = state.crossed.filter((c) => c !== name);
  save();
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
