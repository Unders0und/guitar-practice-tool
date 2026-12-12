// Library tab (goal 2: remember/manage repertoire).
// Collections grid -> song list -> song card. Songs are rich objects;
// edits persist immediately.

import {
  state, save, uid, SMART_COLLECTIONS, collectionById, songsInCollection,
  songById, addCollection, addSong, updateSong, deleteSong,
  toggleSongCollection,
} from './store.js';
import { deleteAudio } from './audio-store.js';

const buzz = (ms = 15) => { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const plural = (n) => `${n} song${n === 1 ? '' : 's'}`;

// Ephemeral UI state (not persisted).
const ui = {
  view: { type: 'collections' }, // | {type:'list', collectionId} | {type:'song', songId, from}
  search: '',
  sort: 'title',
  addSongOpen: false,
  addCollectionOpen: false,
  deleteConfirm: false,
  keepSearchFocus: false,
};

const STATUS = [
  ['want', 'Want'],
  ['learning', 'Learning'],
  ['learned', 'Learned'],
];
const EAR_COPY = [
  ['none', '—'],
  ['in-progress', '耳コピー中'],
  ['completed', '耳コピー完了'],
];
const statusLabel = (s) => (STATUS.find(([v]) => v === s) || STATUS[0])[1];

// --- Collections grid ---

function collectionCard(c) {
  const count = songsInCollection(c.id).length;
  return `<button class="collection-card" data-action="open-collection" data-id="${c.id}"
      style="--cat:${c.color}">
    <span class="collection-name">${esc(c.name)}</span>
    <span class="collection-count">${plural(count)}</span>
  </button>`;
}

function collectionsView() {
  const total = state.songs.length;
  const cards = [...SMART_COLLECTIONS, ...state.collections].map(collectionCard).join('');
  const addForm = ui.addCollectionOpen ? `<form class="inline-form add-collection-form">
      <input class="text-input" type="text" name="name" placeholder="Collection name"
        autocomplete="off" enterkeyhint="done" autofocus>
      <button class="accent-btn" type="submit">Create</button>
      <button class="cancel-btn" type="button" data-action="add-collection-cancel">Cancel</button>
    </form>` : '';
  return `
    <h1 class="lib-title">Library</h1>
    <p class="lib-sub">${plural(total)} in your repertoire</p>
    <div class="collection-grid">
      ${cards}
      <button class="collection-card add-card" data-action="add-collection-open">
        <span class="collection-name">+ Collection</span>
        <span class="collection-count">New collection</span>
      </button>
    </div>
    ${addForm}`;
}

// --- Song list ---

function sortedSongs(songs) {
  const list = [...songs];
  if (ui.sort === 'artist') {
    list.sort((a, b) => (a.artist || '').localeCompare(b.artist || '')
      || a.title.localeCompare(b.title));
  } else if (ui.sort === 'recent') {
    list.sort((a, b) => b.createdAt - a.createdAt);
  } else {
    list.sort((a, b) => a.title.localeCompare(b.title));
  }
  return list;
}

function songRow(song) {
  const chips = [
    song.tuning ? `<span class="mini-chip">${esc(song.tuning)}</span>` : '',
    song.key ? `<span class="mini-chip key-chip">${esc(song.key)}</span>` : '',
    song.earCopy === 'in-progress' ? '<span class="mini-chip ear-chip">耳コピー中</span>' : '',
    song.earCopy === 'completed' ? '<span class="mini-chip ear-chip done">耳コピー完了</span>' : '',
  ].join('');
  return `<button class="song-row" data-action="open-song" data-id="${song.id}">
    <span class="song-row-main">
      <span class="song-row-title">${esc(song.title)}</span>
      ${song.artist ? `<span class="song-row-artist">${esc(song.artist)}</span>` : ''}
      ${chips ? `<span class="song-row-chips">${chips}</span>` : ''}
    </span>
    <span class="status-pill status-${song.status}">${statusLabel(song.status)}</span>
  </button>`;
}

function listView(collectionId) {
  const collection = collectionById(collectionId);
  if (!collection) { ui.view = { type: 'collections' }; return collectionsView(); }

  const q = ui.search.trim().toLowerCase();
  let songs = songsInCollection(collectionId);
  if (q) {
    songs = songs.filter((s) => [s.title, s.artist, s.tuning, s.key]
      .some((f) => (f || '').toLowerCase().includes(q)));
  }
  songs = sortedSongs(songs);

  const sortChips = [['title', 'Title'], ['artist', 'Artist'], ['recent', 'Recent']]
    .map(([v, label]) => `<button class="chip small${ui.sort === v ? ' on' : ''}"
      data-action="sort" data-sort="${v}">${label}</button>`).join('');

  const addForm = ui.addSongOpen ? `<form class="inline-form add-song-form" data-collection="${collectionId}">
      <input class="text-input" type="text" name="title" placeholder="Song title" required
        autocomplete="off" enterkeyhint="next" autofocus>
      <input class="text-input" type="text" name="artist" placeholder="Artist"
        autocomplete="off" enterkeyhint="done">
      <button class="accent-btn" type="submit">Add song</button>
      <button class="cancel-btn" type="button" data-action="add-song-cancel">Cancel</button>
    </form>` : '';

  const body = songs.length
    ? `<div class="song-list">${songs.map(songRow).join('')}</div>`
    : `<p class="empty-line">${q ? 'No songs match that search.' : 'No songs here yet.'}</p>`;

  return `
    <button class="back-btn" data-action="back-collections">‹ Library</button>
    <h1 class="lib-title" style="--cat:${collection.color}">${esc(collection.name)}<span class="focus-dot">.</span></h1>
    <p class="lib-sub">${plural(songsInCollection(collectionId).length)}</p>
    <input class="text-input search-input" type="search" placeholder="Search songs…"
      value="${esc(ui.search)}" autocomplete="off">
    <div class="sort-row">${sortChips}</div>
    ${body}
    ${addForm || '<button class="note-pill-btn add-song-btn" data-action="add-song-open">+ Song</button>'}`;
}

// --- Song card ---

function fieldRow(label, field, value, attrs = '') {
  return `<label class="field-row">
    <span class="field-label">${label}</span>
    <input class="text-input field-input" type="text" data-field="${field}"
      value="${esc(value)}" autocomplete="off" ${attrs}>
  </label>`;
}

function chipRow(label, action, options, current) {
  const chips = options.map(([v, text]) => `<button class="chip small${current === v ? ' on' : ''}"
      data-action="${action}" data-value="${v}">${text}</button>`).join('');
  return `<div class="field-row">
    <span class="field-label">${label}</span>
    <span class="chip-wrap">${chips}</span>
  </div>`;
}

function sectionsBlock(song) {
  const rows = song.sections.map((sec) => `<div class="section-row">
      <input class="text-input section-name" type="text" placeholder="Section"
        data-section="${sec.id}" data-section-field="name" value="${esc(sec.name)}" autocomplete="off">
      <input class="text-input section-time" type="text" placeholder="00:00" inputmode="numeric"
        data-section="${sec.id}" data-section-field="start" value="${esc(sec.start)}" autocomplete="off">
      <span class="section-dash">–</span>
      <input class="text-input section-time" type="text" placeholder="--:--" inputmode="numeric"
        data-section="${sec.id}" data-section-field="end" value="${esc(sec.end)}" autocomplete="off">
      <button class="trash-btn" data-action="delete-section" data-id="${sec.id}"
        aria-label="Delete section">🗑</button>
    </div>`).join('');
  return `<div class="song-block">
    <h2 class="block-heading">Sections</h2>
    ${rows || '<p class="empty-line small">No sections yet — mark the riff, the solo…</p>'}
    <button class="note-pill-btn" data-action="add-section">+ Section</button>
  </div>`;
}

function collectionsBlock(song) {
  const chips = state.collections.map((c) => {
    const member = song.collectionIds.includes(c.id);
    return `<button class="collection-chip${member ? ' member' : ''}"
      data-action="toggle-collection" data-id="${c.id}" style="--cat:${c.color}"
      aria-pressed="${member}">${esc(c.name)}</button>`;
  }).join('');
  return `<div class="song-block">
    <h2 class="block-heading">Collections</h2>
    <div class="chip-wrap">${chips}</div>
  </div>`;
}

function songView(songId, from) {
  const song = songById(songId);
  if (!song) { ui.view = { type: 'collections' }; return collectionsView(); }
  const fromName = from && collectionById(from) ? collectionById(from).name : 'Library';

  const sourceLink = song.sourceUrl
    ? `<a class="source-link" href="${esc(song.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open source ↗</a>`
    : '';

  const deleteBlock = ui.deleteConfirm
    ? `<div class="delete-confirm">
        <span>Delete this song?</span>
        <button class="danger-btn" data-action="delete-song-confirm">Delete</button>
        <button class="cancel-btn" data-action="delete-song-cancel">Cancel</button>
      </div>`
    : '<button class="delete-btn" data-action="delete-song">Delete song</button>';

  return `
    <button class="back-btn" data-action="back-list">‹ ${esc(fromName)}</button>
    <input class="song-title-input" type="text" data-field="title" value="${esc(song.title)}"
      autocomplete="off" aria-label="Song title">
    <input class="song-artist-input" type="text" data-field="artist" value="${esc(song.artist)}"
      placeholder="Artist" autocomplete="off" aria-label="Artist">
    <button class="accent-btn practice-song-btn" data-action="practice-song" data-id="${song.id}">▶ Practice</button>
    ${chipRow('Status', 'set-status', STATUS, song.status)}
    ${chipRow('耳コピー', 'set-earcopy', EAR_COPY, song.earCopy)}
    ${fieldRow('Tuning', 'tuning', song.tuning, 'placeholder="EADGBE, Drop D…"')}
    ${fieldRow('Key', 'key', song.key, 'placeholder="B Harmonic Minor"')}
    ${fieldRow('BPM', 'bpm', song.bpm, 'placeholder="120" inputmode="numeric"')}
    ${fieldRow('Chords', 'chords', song.chords, 'placeholder="Am – F – C – G"')}
    ${fieldRow('Tone', 'tone', song.tone, 'placeholder="Pocket-amp patch"')}
    ${fieldRow('Source', 'sourceUrl', song.sourceUrl, 'placeholder="https://…" inputmode="url"')}
    ${sourceLink}
    <div class="song-block">
      <h2 class="block-heading">Notes</h2>
      <textarea class="song-notes" data-field="notes"
        placeholder="Chords, licks, reminders…">${esc(song.notes)}</textarea>
    </div>
    ${sectionsBlock(song)}
    ${collectionsBlock(song)}
    ${deleteBlock}`;
}

export function renderLibrary(root) {
  const v = ui.view;
  if (v.type === 'list') root.innerHTML = listView(v.collectionId);
  else if (v.type === 'song') root.innerHTML = songView(v.songId, v.from);
  else root.innerHTML = collectionsView();

  if (ui.keepSearchFocus) {
    ui.keepSearchFocus = false;
    const input = root.querySelector('.search-input');
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
}

export function handleLibraryAction(action, el, rerender) {
  const v = ui.view;
  if (action === 'open-collection') {
    ui.view = { type: 'list', collectionId: el.dataset.id };
    ui.search = '';
    ui.addSongOpen = false;
    rerender();
  } else if (action === 'back-collections') {
    ui.view = { type: 'collections' };
    ui.addCollectionOpen = false;
    rerender();
  } else if (action === 'open-song') {
    ui.view = { type: 'song', songId: el.dataset.id, from: v.collectionId || 'all' };
    ui.deleteConfirm = false;
    rerender();
  } else if (action === 'back-list') {
    ui.view = { type: 'list', collectionId: v.from || 'all' };
    ui.deleteConfirm = false;
    rerender();
  } else if (action === 'sort') {
    ui.sort = el.dataset.sort;
    rerender();
  } else if (action === 'add-song-open') {
    ui.addSongOpen = true;
    rerender();
  } else if (action === 'add-song-cancel') {
    ui.addSongOpen = false;
    rerender();
  } else if (action === 'add-collection-open') {
    ui.addCollectionOpen = true;
    rerender();
  } else if (action === 'add-collection-cancel') {
    ui.addCollectionOpen = false;
    rerender();
  } else if (v.type === 'song') {
    const song = songById(v.songId);
    if (!song) return;
    if (action === 'set-status') {
      updateSong(song.id, { status: el.dataset.value });
      buzz(10);
      rerender();
    } else if (action === 'set-earcopy') {
      updateSong(song.id, { earCopy: el.dataset.value });
      buzz(10);
      rerender();
    } else if (action === 'toggle-collection') {
      toggleSongCollection(song.id, el.dataset.id);
      buzz(10);
      rerender();
    } else if (action === 'add-section') {
      song.sections.push({ id: uid(), name: '', start: '', end: '' });
      save();
      rerender();
      const inputs = document.querySelectorAll('.section-name');
      if (inputs.length) inputs[inputs.length - 1].focus();
    } else if (action === 'delete-section') {
      song.sections = song.sections.filter((s) => s.id !== el.dataset.id);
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
      ui.view = { type: 'list', collectionId: v.from || 'all' };
      rerender();
    }
  }
}

export function handleLibrarySubmit(form, rerender) {
  if (form.classList.contains('add-song-form')) {
    const title = form.elements.title.value.trim();
    if (!title) return;
    const song = addSong({
      title,
      artist: form.elements.artist.value.trim(),
      collectionId: form.dataset.collection,
    });
    buzz(15);
    ui.addSongOpen = false;
    ui.view = { type: 'song', songId: song.id, from: form.dataset.collection };
    rerender();
  } else if (form.classList.contains('add-collection-form')) {
    const name = form.elements.name.value.trim();
    if (!name) return;
    const collection = addCollection(name);
    buzz(15);
    ui.addCollectionOpen = false;
    ui.view = { type: 'list', collectionId: collection.id };
    ui.search = '';
    rerender();
  }
}

// Search typing: re-render list, keep focus + caret.
export function handleLibraryInput(el, rerender) {
  if (el.classList.contains('search-input')) {
    ui.search = el.value;
    ui.keepSearchFocus = true;
    rerender();
  }
}

// Song-card field edits save on change (blur) without re-rendering,
// so tabbing through fields never loses focus.
export function handleLibraryChange(el) {
  const v = ui.view;
  if (v.type !== 'song') return;
  const song = songById(v.songId);
  if (!song) return;

  if (el.dataset.section) {
    const sec = song.sections.find((s) => s.id === el.dataset.section);
    if (sec) {
      sec[el.dataset.sectionField] = el.value.trim();
      save();
    }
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
