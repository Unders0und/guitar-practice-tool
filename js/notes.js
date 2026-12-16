// Notes tab (slice 5): everything captured on Today, kept.
// This week -> Last week -> week groups -> month groups, search + filter,
// plus song notes (key / BPM / chords / comments follow the song).

import {
  TRACK_COLORS, state, titleCase, categoryColor,
  addNote, deleteNote, updateNote, effectiveTuning,
} from './store.js';

const buzz = (ms = 15) => { if (navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c]
));

const ui = {
  search: '',
  filter: 'all', // all | weekly | jam | freedom | day | songs
  keepSearchFocus: false,
  editorOpen: false,
  editorTrack: 'day',
  editingId: null,
  collapsed: new Set(), // group keys the user folded
  expanded: new Set(), // old groups the user unfolded
};

const FILTERS = [
  ['all', 'All'],
  ['weekly', 'Weekly'],
  ['jam', 'Jam'],
  ['freedom', 'Freedom'],
  ['day', 'Day'],
  ['songs', 'Songs'],
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseDate(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function sundayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}

const fmtDay = (d) => `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

function noteTag(note) {
  if (note.track === 'weekly') {
    return {
      label: note.category ? `Weekly · ${titleCase(note.category)}` : 'Weekly',
      color: categoryColor(note.category),
    };
  }
  if (note.track === 'jam') return { label: 'Jam', color: TRACK_COLORS.jam };
  if (note.track === 'freedom') return { label: 'Freedom', color: TRACK_COLORS.freedom };
  return { label: 'Day note', color: '#9d9dc7' };
}

// Which shelf a note belongs on, relative to today.
function groupFor(note, todaySunday) {
  const date = parseDate(note.date);
  const weeksAgo = Math.round((todaySunday - sundayOf(date)) / (7 * 86400000));
  if (weeksAgo <= 0) return { key: 'this-week', title: 'This week', open: true, rank: 0 };
  if (weeksAgo === 1) return { key: 'last-week', title: 'Last week', open: true, rank: 1 };
  if (weeksAgo <= 5) {
    const sun = sundayOf(date);
    return {
      key: `week-${sun.getFullYear()}-${sun.getMonth()}-${sun.getDate()}`,
      title: `Week of ${sun.getDate()} ${MONTHS[sun.getMonth()]}`,
      open: false,
      rank: 1 + weeksAgo,
    };
  }
  return {
    key: `month-${date.getFullYear()}-${date.getMonth()}`,
    title: `${MONTHS_FULL[date.getMonth()]} ${date.getFullYear()}`,
    open: false,
    rank: 100 + (todaySunday.getFullYear() - date.getFullYear()) * 12
      + (todaySunday.getMonth() - date.getMonth()),
  };
}

function matchesSearch(haystack) {
  const q = ui.search.trim().toLowerCase();
  return !q || haystack.toLowerCase().includes(q);
}

function visibleNotes() {
  return state.notes
    .filter((n) => ui.filter === 'all' || n.track === ui.filter)
    .filter((n) => matchesSearch(`${n.text} ${noteTag(n).label} ${n.date}`))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0) || String(b.date).localeCompare(String(a.date)));
}

function songNoteSongs() {
  return state.songs
    .filter((s) => [s.notes, s.chords, s.key, s.bpm, s.tuning, s.tone]
      .some((v) => String(v || '').trim()))
    .filter((s) => matchesSearch(
      `${s.title} ${s.artist} ${s.notes} ${s.chords} ${s.key} ${s.bpm} ${effectiveTuning(s)} ${s.tone}`,
    ))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function noteCard(note) {
  const tag = noteTag(note);
  if (ui.editingId === note.id) {
    return `<form class="day-note-editor note-edit-form" data-id="${note.id}">
      <textarea class="note-edit-input" aria-label="Edit note">${esc(note.text)}</textarea>
      <div class="editor-actions">
        <button class="save-note-btn" type="submit">Save</button>
        <button class="cancel-btn" type="button" data-action="notes-edit-cancel">Cancel</button>
      </div>
    </form>`;
  }
  return `<div class="day-note-card" style="--card:${tag.color}">
    <p class="day-note-text">${esc(note.text)}</p>
    <div class="day-note-meta">
      <span class="tag-dot"></span>
      <span>${esc(tag.label)}</span>
      <span>·</span>
      <span>${esc(fmtDay(parseDate(note.date)))}</span>
      <button class="trash-btn note-edit-btn" data-action="notes-edit" data-id="${note.id}"
        aria-label="Edit note">✎</button>
      <button class="trash-btn" data-action="notes-delete" data-id="${note.id}"
        aria-label="Delete note">🗑</button>
    </div>
  </div>`;
}

function songNoteCard(song) {
  const chips = [
    song.key && `Key ${song.key}`,
    song.bpm && `${song.bpm} BPM`,
    effectiveTuning(song),
    song.chords,
    song.tone && `Tone: ${song.tone}`,
  ].filter(Boolean);
  return `<button class="day-note-card song-note-card" data-action="open-song-library"
      data-id="${song.id}" style="--card:var(--accent-2)">
    <p class="song-note-title">${esc(song.title)}${song.artist
      ? ` <span class="song-note-artist">· ${esc(song.artist)}</span>` : ''}</p>
    ${song.notes ? `<p class="day-note-text">${esc(song.notes)}</p>` : ''}
    ${chips.length ? `<span class="song-row-chips">${chips.map((c) =>
      `<span class="mini-chip">${esc(c)}</span>`).join('')}</span>` : ''}
  </button>`;
}

function editor() {
  if (!ui.editorOpen) {
    return '<button class="note-pill-btn" data-action="notes-add-open">+ Note</button>';
  }
  const tracks = [['day', 'Day'], ['weekly', 'Weekly'], ['jam', 'Jam'], ['freedom', 'Freedom']];
  return `<form class="day-note-editor notes-add-form">
    <div class="chip-wrap notes-track-row">
      ${tracks.map(([value, label]) => `<button type="button"
        class="chip small${ui.editorTrack === value ? ' on' : ''}"
        data-action="notes-editor-track" data-track="${value}">${label}</button>`).join('')}
    </div>
    <textarea class="notes-add-input" placeholder="Anything worth remembering…"
      aria-label="New note"></textarea>
    <div class="editor-actions">
      <button class="save-note-btn" type="submit">Save note</button>
      <button class="cancel-btn" type="button" data-action="notes-add-cancel">Cancel</button>
    </div>
  </form>`;
}

export function renderNotes(root) {
  const notes = ui.filter === 'songs' ? [] : visibleNotes();
  const songs = (ui.filter === 'all' || ui.filter === 'songs') ? songNoteSongs() : [];
  const todaySunday = sundayOf(new Date());

  const groups = new Map();
  for (const note of notes) {
    const g = groupFor(note, todaySunday);
    if (!groups.has(g.key)) groups.set(g.key, { ...g, notes: [] });
    groups.get(g.key).notes.push(note);
  }
  const groupList = [...groups.values()].sort((a, b) => a.rank - b.rank);

  const searching = ui.search.trim().length > 0;
  const groupsHtml = groupList.map((g) => {
    const open = searching || (g.open
      ? !ui.collapsed.has(g.key)
      : ui.expanded.has(g.key));
    return `<section class="notes-group">
      <button class="notes-group-head" data-action="notes-toggle-group" data-key="${g.key}"
        data-open="${open ? '1' : '0'}" aria-expanded="${open}">
        <span>${esc(g.title)}</span>
        <span class="notes-group-count">${g.notes.length}</span>
        <span class="chev${open ? ' open' : ''}">›</span>
      </button>
      ${open ? `<div class="day-notes">${g.notes.map(noteCard).join('')}</div>` : ''}
    </section>`;
  }).join('');

  const songsHtml = songs.length ? `<section class="notes-group">
      <h2 class="notes-group-title">Song notes</h2>
      <div class="day-notes">${songs.map(songNoteCard).join('')}</div>
    </section>` : '';

  const empty = !notes.length && !songs.length
    ? `<div class="placeholder notes-empty">
        <h1>Notes</h1>
        <p>${searching || ui.filter !== 'all'
          ? 'Nothing here matches that yet.'
          : 'Notes you leave on Today collect here, week by week. No backlog, just memory.'}</p>
      </div>`
    : '';

  root.innerHTML = `
    <header class="notes-header">
      <p class="eyebrow">Guitar journal</p>
      <h1 class="notes-title">Notes</h1>
    </header>
    <input class="text-input search-input notes-search" type="search"
      placeholder="Search notes, songs, chords…" value="${esc(ui.search)}"
      autocomplete="off" enterkeyhint="search" aria-label="Search notes">
    <div class="chip-wrap">
      ${FILTERS.map(([value, label]) => `<button class="chip small${ui.filter === value ? ' on' : ''}"
        data-action="notes-filter" data-filter="${value}">${label}</button>`).join('')}
    </div>
    ${editor()}
    ${groupsHtml}
    ${songsHtml}
    ${empty}`;

  if (ui.keepSearchFocus) {
    ui.keepSearchFocus = false;
    const input = root.querySelector('.notes-search');
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
  if (ui.editorOpen) {
    const input = root.querySelector('.notes-add-input');
    if (input && document.activeElement !== input) input.focus();
  }
  if (ui.editingId) {
    const input = root.querySelector('.note-edit-input');
    if (input) input.focus();
  }
}

export function handleNotesAction(action, el, rerender) {
  if (action === 'notes-filter') {
    ui.filter = el.dataset.filter;
    rerender();
  } else if (action === 'notes-toggle-group') {
    const key = el.dataset.key;
    if (el.dataset.open === '1') {
      ui.collapsed.add(key);
      ui.expanded.delete(key);
    } else {
      ui.expanded.add(key);
      ui.collapsed.delete(key);
    }
    rerender();
  } else if (action === 'notes-add-open') {
    ui.editorOpen = true;
    rerender();
  } else if (action === 'notes-add-cancel') {
    ui.editorOpen = false;
    rerender();
  } else if (action === 'notes-editor-track') {
    // Keep whatever was typed while switching the tag.
    const input = document.querySelector('.notes-add-input');
    const draft = input ? input.value : '';
    ui.editorTrack = el.dataset.track;
    rerender();
    const next = document.querySelector('.notes-add-input');
    if (next) { next.value = draft; next.focus(); }
  } else if (action === 'notes-edit') {
    ui.editingId = el.dataset.id;
    rerender();
  } else if (action === 'notes-edit-cancel') {
    ui.editingId = null;
    rerender();
  } else if (action === 'notes-delete') {
    deleteNote(el.dataset.id);
    if (ui.editingId === el.dataset.id) ui.editingId = null;
    buzz(10);
    rerender();
  }
}

export function handleNotesSubmit(form, rerender) {
  if (form.classList.contains('notes-add-form')) {
    const text = form.querySelector('.notes-add-input').value.trim();
    if (!text) return;
    addNote(ui.editorTrack, text);
    ui.editorOpen = false;
    ui.filter = 'all';
    ui.search = '';
    buzz(15);
    rerender();
  } else if (form.classList.contains('note-edit-form')) {
    const text = form.querySelector('.note-edit-input').value.trim();
    if (text) updateNote(form.dataset.id, text);
    ui.editingId = null;
    buzz(10);
    rerender();
  }
}

export function handleNotesInput(el, rerender) {
  if (el.classList.contains('notes-search')) {
    ui.search = el.value;
    ui.keepSearchFocus = true;
    rerender();
  }
}
