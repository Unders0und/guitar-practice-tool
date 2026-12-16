// Library tab (goal 2: remember/manage repertoire).
// Collections grid -> song list -> song card. Songs are rich objects;
// edits persist immediately.

import {
  state, save, uid, SMART_COLLECTIONS, collectionById, songsInCollection,
  songById, songByYoutubeId, addCollection, deleteCollection, addSong, updateSong, deleteSong,
  toggleSongCollection, renameCollection, reorderCollection, isSmartCollection,
} from './store.js';
import { deleteAudio } from './audio-store.js';
import { searchSongs, parseSongTitle, formatDuration, scoreSongMatch } from './search.js';
import {
  spotifyState, isConnected, redirectUri, beginSpotifyLogin, fetchMyPlaylists,
  syncSpotify, saveClientId, saveMapping, disconnectSpotify, suggestCollectionId,
  applySuggestedMappings, cleanupUnmappedSpotifySongs, spotifyEmbedHtml,
  previewPush, pushAllToSpotify, pushCollectionToSpotify,
  previewPushByName, pushByName, previewImportByName, importByName,
  listSpotifyPlaylists, previewImportOne, importOne,
  hideUnmappedPlaylists, restoreHiddenPlaylists,
} from './spotify.js';
import { loadQueue } from './player.js';

const buzz = (ms = 15) => { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const plural = (n) => `${n} song${n === 1 ? '' : 's'}`;

// Ephemeral UI state (not persisted).
const ui = {
  folderOpen: false,
  view: { type: 'main' }, // | {type:'song', songId, from} | {type:'search', collectionId}
  filter: 'all',
  search: '',
  sort: 'manual', // v187: manual playlist order is the default
  addSongOpen: false,
  addCollectionOpen: false,
  deleteConfirm: false,
  keepSearchFocus: false,
  // In-app YouTube search (slice 4). collectionId null = Library top.
  yt: { status: 'idle', query: '', results: [], collectionId: null, token: 0, added: new Set(), pickFor: null },
  spotify: { busy: '', error: '', notice: '', setupOpen: false, cleanupConfirm: false },
  spotifyPlayingId: null,
  selectMode: false,
  selectedSongs: new Set(),
  moveOpen: false,
  deleteSelectedConfirm: false,
  filterOpen: false,
  filters: { artist: '', key: '', tuning: '', genre: '', bpmMin: '', bpmMax: '', state: '' },
  // Song card (v184, old Guitar Journal structure)
  cardTab: 'notes', playlistsOpen: false, sectionEdit: false,
  bookPage: null, // null closed; 0 personal notes; 1..N sections
  renameOpen: null, renameError: '', // v187 playlist rename
  lickEdit: null, // v188 {blockIndex, draft}
  chordPicker: false, chordQuery: '', // v188 chord picker
  chordEdit: null, // v188 {blockIndex|null, draft}
  lastCheckTap: { id: null, at: 0 },
};

const EAR_COPY = [
  ['none', '—'],
  ['in-progress', '耳コピー中'],
  ['completed', '耳コピー完了'],
];

// --- Collections grid ---

function shelfCard(c) {
  const songs = songsInCollection(c.id);
  const preview = songs.slice(0, 2).map((x) => x.title).join(' · ');
  return `<button class="shelf-card${songs.length ? '' : ' is-empty'}"
      data-action="open-collection" data-id="${c.id}" style="--cat:${c.color}">
    <span class="shelf-top"><span class="shelf-dot"></span>
      <span class="shelf-count">${songs.length || '—'}</span></span>
    <span class="shelf-name">${esc(c.name)}</span>
    <span class="shelf-preview">${esc(preview || 'Nothing here yet')}</span>
  </button>`;
}

function shelfRow(c, hint = '') {
  const count = songsInCollection(c.id).length;
  return `<button class="shelf-row${count ? '' : ' is-empty'}"
      data-action="open-collection" data-id="${c.id}" style="--cat:${c.color}">
    <span class="shelf-dot"></span>
    <span class="shelf-row-name">${esc(c.name)}</span>
    ${hint ? `<span class="shelf-row-hint">${esc(hint)}</span>` : ''}
    <span class="shelf-row-count">${count || ''}</span>
    <span class="shelf-chev">›</span>
  </button>`;
}

// --- Spotify sync (PKCE) ---


// --- Bulk audio finder ---
const bulk = { running: false, stop: false, done: 0, total: 0, attached: 0, skipped: 0, current: '' };

function songsWithoutAudio() {
  return state.songs.filter((song) => !(song.audio && song.audio.kind));
}

export function renderBulkAudioSection() {
  const missing = songsWithoutAudio().length;
  if (bulk.running) {
    return `<section class="lib-section bulk-audio">
      <h2 class="lib-section-title">Finding audio…</h2>
      <p class="lib-section-sub">${bulk.done}/${bulk.total} · attached ${bulk.attached} · skipped ${bulk.skipped}</p>
      <p class="empty-line small">${esc(bulk.current)}</p>
      <button class="quiet-btn" data-action="bulk-find-stop">Stop</button>
    </section>`;
  }
  return `<section class="lib-section bulk-audio">
    <h2 class="lib-section-title">Practice audio</h2>
    <p class="lib-section-sub">${missing
      ? `${missing} songs have no audio yet. Find the best YouTube match for each — ranked by artist, title and duration.`
      : 'Every song has audio. 🎸'}</p>
    ${bulk.total && bulk.done ? `<p class="spotify-notice">Last run: attached ${bulk.attached}, skipped ${bulk.skipped}.</p>` : ''}
    ${missing ? '<button class="accent-btn attach-wide" data-action="bulk-find-audio">▶ Find audio for all songs</button>' : ''}
  </section>`;
}

async function runBulkFind(rerender) {
  const queue = songsWithoutAudio();
  bulk.running = true; bulk.stop = false;
  bulk.done = 0; bulk.total = queue.length; bulk.attached = 0; bulk.skipped = 0;
  rerender();
  for (const song of queue) {
    if (bulk.stop) break;
    bulk.current = [song.artist, song.title].filter(Boolean).join(' — ');
    rerender();
    try {
      const { results } = await searchSongs(
        [song.artist, song.title].filter(Boolean).join(' '),
      );
      const best = [...results].sort(
        (a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a),
      )[0];
      if (best && scoreSongMatch(song, best) > 0) {
        updateSong(song.id, {
          audio: { kind: 'youtube', url: null, youtubeId: best.videoId, fileName: null },
          sourceUrl: song.sourceUrl || `https://www.youtube.com/watch?v=${best.videoId}`,
        });
        bulk.attached += 1;
      } else {
        bulk.skipped += 1;
      }
    } catch {
      bulk.skipped += 1;
    }
    bulk.done += 1;
    rerender();
    await new Promise((resolve) => { setTimeout(resolve, 350); });
  }
  bulk.running = false;
  bulk.current = '';
  buzz(20);
  rerender();
}


const pushState = { busy: '', error: '', notice: '', preview: null };

export function renderPushSection() {
  if (!isConnected()) {
    return `<section class="lib-section">
      <h2 class="lib-section-title">Spotify</h2>
      <p class="lib-section-sub">Same name = same playlist. Push sends app playlists to Spotify, Import brings them back — diff preview first, nothing moves until you confirm.</p>
      <button class="accent-btn" data-action="spotify-connect">Connect Spotify</button>
    </section>`;
  }
  const pv = pushState.preview;
  const picker = pushState.importList ? `<div class="finder-list">${pushState.importList.map((pl) => `
      <button class="finder-row" data-action="import-pick" data-id="${pl.id}" data-name="${esc(pl.name)}">
        <span class="song-row-main"><span class="song-row-title">${esc(pl.name)}</span>
        <span class="song-row-artist">${pl.total} songs</span></span><span class="shelf-chev">›</span>
      </button>`).join('')}</div>
    <button class="quiet-btn" data-action="push-cancel">Cancel</button>` : '';
  const rowsHtml = pv ? (pv.rows.length
    ? `<div class="finder-list">${pv.rows.map((r) => `
        <p class="spotify-result">${esc(r.name)}${r.create ? (pv.kind === 'push' ? ' (new on Spotify)' : ' (new in app)') : ''}: +${r.add.length} −${r.remove.length}</p>`).join('')}</div>
      <button class="accent-btn attach-wide" data-action="${pv.kind}-confirm" ${pushState.busy ? 'disabled' : ''}>
        ${pushState.busy ? 'Working…' : pv.kind === 'push' ? 'Push these changes' : 'Import these changes'}</button>
      <button class="quiet-btn" data-action="push-cancel">Cancel</button>`
    : '<p class="spotify-notice">Everything already matches.</p>') : '';
  return `<section class="lib-section">
    <h2 class="lib-section-title">Spotify</h2>
    <p class="lib-section-sub">Same name = same playlist. Diff preview first — nothing moves until you confirm.</p>
    ${pushState.error ? `<p class="attach-error">${esc(pushState.error)}</p>` : ''}
    ${pushState.notice ? `<p class="spotify-notice">${esc(pushState.notice)}</p>` : ''}
    ${rowsHtml}${picker}
    <div class="spotify-actions">
      <button class="accent-btn" data-action="push-preview" ${pushState.busy ? 'disabled' : ''}>
        ${pushState.busy === 'preview' ? 'Checking…' : 'Push ↑'}</button>
      <button class="quiet-btn" data-action="import-preview" ${pushState.busy ? 'disabled' : ''}>
        ${pushState.busy === 'import-preview' ? 'Checking…' : 'Import ↓'}</button>
      <button class="quiet-btn" data-action="spotify-disconnect">Disconnect</button>
    </div>
  </section>`;
}

export function renderSpotifySection() {
  const sp = spotifyState();
  const u = ui.spotify;
  const error = u.error || sp.lastError || '';
  const head = `<section class="lib-section spotify-section">
      <h2 class="lib-section-title">Spotify sync</h2>`;
  const messages = `${error ? `<p class="spotify-error">${esc(error)}</p>` : ''}
    ${u.notice ? `<p class="spotify-notice">${esc(u.notice)}</p>` : ''}`;
  if (!sp.clientId || u.setupOpen) {
    return `${head}
      <p class="lib-section-sub">One-time setup: create a free app at
        <a class="week-inline-link" href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com/dashboard</a>,
        add this exact Redirect URI, then paste the Client ID here.</p>
      <p class="spotify-redirect">${esc(redirectUri())}</p>
      <form class="inline-form spotify-client-form">
        <input class="text-input" type="text" name="clientId" placeholder="Spotify Client ID"
          value="${esc(sp.clientId || '')}" autocomplete="off" autocapitalize="off" spellcheck="false">
        <button class="accent-btn" type="submit">Save</button>
        ${sp.clientId ? '<button class="cancel-btn" type="button" data-action="spotify-setup-close">Cancel</button>' : ''}
      </form>
      ${messages}
    </section>`;
  }
  if (!isConnected()) {
    return `${head}
      <p class="lib-section-sub">Connect Spotify, map playlists to playlists, sync. Songs keep their notes and audio.</p>
      <div class="spotify-actions">
        <button class="accent-btn" data-action="spotify-connect" ${u.busy ? 'disabled' : ''}>Connect Spotify</button>
        <button class="quiet-btn" data-action="spotify-setup-open">Change Client ID</button>
      </div>
      ${messages}
    </section>`;
  }
  const playlists = sp.playlists || [];
  const mappings = sp.mappings || {};
  const shelves = state.collections;
  const hidden = new Set(sp.hiddenPlaylists || []);
  const visiblePlaylists = playlists.filter((pl) => mappings[pl.id] || !hidden.has(pl.id));
  const ordered = [...visiblePlaylists].sort((a, b) => {
    const rank = (pl) => (mappings[pl.id] ? 0 : suggestCollectionId(pl.name) ? 1 : 2);
    return rank(a) - rank(b);
  });
  const rows = ordered.map((pl) => {
    const mapped = mappings[pl.id] || '';
    const suggested = !mapped ? suggestCollectionId(pl.name) : null;
    const options = [`<option value="">— not synced —</option>`]
      .concat(shelves.map((c) => `<option value="${c.id}"${mapped === c.id ? ' selected' : ''}>${esc(c.name)}</option>`))
      .join('');
    return `<div class="spotify-playlist-row">
      <span class="spotify-playlist-main">
        <span class="spotify-playlist-name">${esc(pl.name)}</span>
        <span class="spotify-playlist-sub">${pl.total} songs${suggested ? ` · suggested: ${esc((collectionById(suggested) || {}).name || suggested)}` : ''}</span>
      </span>
      <select class="spotify-map-select" data-playlist="${pl.id}" aria-label="Playlist for ${esc(pl.name)}">${options}</select>
    </div>`;
  }).join('');
  const last = sp.lastSyncAt
    ? `<p class="spotify-last">Last sync ${new Date(sp.lastSyncAt).toLocaleString()}</p>` : '';
  const results = (sp.lastSyncResults || []).map((r) =>
    `<p class="spotify-result">${esc(r.name)} → ${esc((collectionById(r.collectionId) || {}).name || r.collectionId)}: ${r.total} songs, +${r.added} new${r.removed ? `, −${r.removed} left playlist` : ''}${r.skipped ? ` · ${r.skipped} skipped of ${r.raw} raw` : ''}</p>`).join('');
  return `${head}
    <p class="lib-section-sub">Map each playlist to a playlist here, then sync. Removed songs only lose playlist membership.</p>
    <div class="spotify-actions">
      <button class="accent-btn" data-action="spotify-sync" ${u.busy ? 'disabled' : ''}>${u.busy === 'sync' ? 'Syncing…' : 'Sync now'}</button>
      <button class="quiet-btn" data-action="spotify-refresh-playlists" ${u.busy ? 'disabled' : ''}>${u.busy === 'playlists' ? 'Loading…' : playlists.length ? 'Refresh playlists' : 'Load playlists'}</button>
      <button class="quiet-btn" data-action="spotify-apply-suggested">Apply suggested mappings</button>
      <button class="quiet-btn" data-action="spotify-cleanup">${u.cleanupConfirm ? 'Tap again to remove unmapped songs' : 'Clean up unmapped'}</button>
      <button class="quiet-btn" data-action="spotify-hide-unmapped">Remove unmapped from list</button>
      ${hidden.size ? `<button class="quiet-btn" data-action="spotify-restore-hidden">Show ${hidden.size} hidden</button>` : ''}
      <button class="quiet-btn" data-action="spotify-disconnect">Disconnect</button>
    </div>
    ${messages}${last}${results}
    ${playlists.length ? `<div class="spotify-playlist-list">${rows}</div>`
      : '<p class="spotify-last">No playlists loaded yet — tap Load playlists.</p>'}
  </section>`;
}

function sortedSongs(songs) {
  const list = [...songs];
  const byText = (field) => (a, b) => String(a[field] || '￿').localeCompare(String(b[field] || '￿'))
    || a.title.localeCompare(b.title);
  const byNum = (field) => (a, b) => (Number(a[field]) || 1e9) - (Number(b[field]) || 1e9)
    || a.title.localeCompare(b.title);
  if (ui.sort === 'manual') return list; // v187: stored playlist order
  const sorters = {
    title: (a, b) => a.title.localeCompare(b.title),
    artist: byText('artist'), key: byText('key'), tuning: byText('tuning'),
    genre: byText('genre'), bpm: byNum('bpm'), duration: byNum('durationMs'),
    recent: (a, b) => b.createdAt - a.createdAt,
  };
  list.sort(sorters[ui.sort] || sorters.title);
  return list;
}

function songState(song) {
  const kinds = new Set(song.collectionIds
    .map((id) => (collectionById(id) || {}).kind).filter(Boolean));
  if (kinds.has('standing')) return 'playable';
  if (kinds.has('workout')) return 'working';
  return '';
}

function applyFilters(songs) {
  const f = ui.filters;
  return songs.filter((song) => {
    if (f.artist && song.artist !== f.artist) return false;
    if (f.key && song.key !== f.key) return false;
    if (f.tuning && song.tuning !== f.tuning) return false;
    if (f.genre && !genreList(song).includes(f.genre)) return false;
    if (f.bpmMin && !(Number(song.bpm) >= Number(f.bpmMin))) return false;
    if (f.bpmMax && !(Number(song.bpm) <= Number(f.bpmMax))) return false;
    if (f.state && songState(song) !== f.state) return false;
    return true;
  });
}

function songRow(song, color = '#05d9e8', draggable = false) {
  const chips = [
    song.tuning ? `<span class="mini-chip">${esc(song.tuning)}</span>` : '',
    song.key ? `<span class="mini-chip key-chip">${esc(song.key)}</span>` : '',
    ...genreList(song).map((g) => `<span class="mini-chip">${esc(g)}</span>`),
  ].join('');
  return `<div class="song-row-wrap" data-song-row="${song.id}">
    <div class="song-row lib-song-row slim" style="--cat:${color}">
      ${draggable ? `<button class="v187-song-drag-handle" data-action="song-drag-handle" data-id="${song.id}"
        aria-label="Drag to reorder" title="Drag to reorder">≡</button>` : ''}
      ${ui.selectMode ? `<button class="select-check${ui.selectedSongs.has(song.id) ? ' on' : ''}"
        data-action="toggle-select-song" data-id="${song.id}"
        aria-label="Select ${esc(song.title)}">${ui.selectedSongs.has(song.id) ? '✓' : ''}</button>` : ''}
      <button class="song-row-open" data-action="${ui.selectMode ? 'toggle-select-song' : 'practice-song'}" data-id="${song.id}">
        <span class="song-row-main">
          <span class="song-row-title trunc">${esc(song.title)}</span>
          ${song.artist ? `<span class="song-row-artist trunc">${esc(song.artist)}</span>` : ''}
          ${chips ? `<span class="song-row-chips">${chips}</span>` : ''}
        </span>
      </button>
      ${ui.selectMode ? '' : `<button class="song-row-more" data-action="open-song" data-id="${song.id}" aria-label="Song details">⋯</button>`}
    </div>
  </div>`;
}


function distinctValues(field) {
  return [...new Set(state.songs.map((s) => s[field]).filter(Boolean))].sort();
}

function filterSelect(label, name, values) {
  const current = ui.filters[name];
  return `<label class="filter-field"><span>${label}</span>
    <select class="text-input filter-select" data-filter="${name}">
      <option value="">All</option>
      ${values.map((v) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(v)}</option>`).join('')}
    </select></label>`;
}

function filterPanel() {
  const f = ui.filters;
  return `<div class="filter-panel compact">
    ${filterSelect('Key', 'key', distinctValues('key'))}
    ${filterSelect('Tuning', 'tuning', distinctValues('tuning'))}
    ${filterSelect('Genre', 'genre', allGenres())}
    <label class="filter-field"><span>BPM</span>
      <span class="bpm-range">
        <input class="text-input filter-input" type="number" inputmode="numeric"
          data-filter="bpmMin" value="${esc(f.bpmMin)}" placeholder="min">
        <span>–</span>
        <input class="text-input filter-input" type="number" inputmode="numeric"
          data-filter="bpmMax" value="${esc(f.bpmMax)}" placeholder="max">
      </span></label>
    <label class="filter-field"><span>State</span>
      <select class="text-input filter-select" data-filter="state">
        <option value="">All</option>
        <option value="playable"${f.state === 'playable' ? ' selected' : ''}>Playable</option>
        <option value="working"${f.state === 'working' ? ' selected' : ''}>Working on</option>
      </select></label>
    <div class="filter-clear-wrap">
      <button class="clear-filters-link" data-action="clear-filters">Clear filters</button>
    </div>
  </div>`;
}

function selectToolbar(selected) {
  const n = ui.selectedSongs.size;
  return `<div class="select-toolbar">
    <span>${n} selected</span>
    <button class="chip small" data-action="toggle-move" ${n ? '' : 'disabled'}>Move</button>
    <button class="chip small danger-chip" data-action="delete-selected" ${n ? '' : 'disabled'}>
      ${ui.deleteSelectedConfirm ? 'Tap again to delete' : 'Delete'}</button>
    <button class="chip small" data-action="toggle-select-mode">Done</button>
    ${ui.moveOpen ? `<div class="move-picker">
      ${state.collections.filter((c) => c.id !== selected.id).map((c) => `
        <button class="shelf-row" data-action="move-selected" data-id="${c.id}" style="--cat:${c.color}">
          <span class="shelf-dot"></span><span class="shelf-row-name">${esc(c.name)}</span>
          <span class="shelf-chev">›</span></button>`).join('')}
    </div>` : ''}
  </div>`;
}

const SORT_OPTIONS = [['manual', 'Manual'], ['title', 'Title'], ['artist', 'Artist'], ['key', 'Key'],
  ['bpm', 'BPM'], ['duration', 'Duration'], ['tuning', 'Tuning'], ['genre', 'Genre']];

function activeFilterPills() {
  const labels = { artist: 'Artist', key: 'Key', tuning: 'Tuning', genre: 'Genre',
    bpmMin: 'BPM ≥', bpmMax: 'BPM ≤', state: 'State' };
  const pills = Object.entries(ui.filters)
    .filter(([, v]) => v !== '')
    .map(([name, v]) => `<button class="filter-pill pill-${name}" data-action="clear-one-filter"
      data-filter="${name}"><span class="pill-label">${labels[name]}</span> ${esc(name === 'state' ? (v === 'playable' ? 'Playable' : 'Working on') : v)} ×</button>`)
    .join('');
  return pills ? `<div class="active-filters">${pills}</div>` : '';
}

function mainView() {
  const total = state.songs.length;
  const standing = state.collections.filter((c) => c.kind === 'standing');
  const workouts = state.collections.filter((c) => c.kind === 'workout');
  const custom = state.collections.filter((c) => c.kind === 'custom');
  const smart = SMART_COLLECTIONS.filter((c) => c.id !== 'all');
  const selected = collectionById(ui.filter) || SMART_COLLECTIONS[0];
  const q = ui.search.trim().toLowerCase();
  let songs = songsInCollection(selected.id);
  if (q) {
    songs = songs.filter((x) => [x.title, x.artist, x.tuning, x.key, x.genre]
      .some((f) => (f || '').toLowerCase().includes(q)));
  }
  songs = sortedSongs(applyFilters(songs));
  ui.queueIds = songs.map((x) => x.id);
  const chip = (c) => `<button class="chip small lib-filter-chip${ui.filter === c.id ? ' on' : ''}"
      data-action="open-collection" data-id="${c.id}" style="--cat:${c.color}">${esc(c.name)}</button>`;
  const sortChips = [['manual', 'Manual'], ['title', 'Title'], ['artist', 'Artist'], ['key', 'Key'],
    ['bpm', 'BPM'], ['duration', 'Duration'], ['tuning', 'Tuning'], ['genre', 'Genre']]
    .map(([v, label]) => `<button class="chip small${ui.sort === v ? ' on' : ''}"
      data-action="sort" data-sort="${v}">${label}</button>`).join('');
  const addForm = ui.addCollectionOpen ? `<form class="inline-form add-collection-form">
      <input class="text-input" type="text" name="name" placeholder="Playlist name"
        autocomplete="off" enterkeyhint="done" autofocus>
      <button class="accent-btn" type="submit">Create</button>
      <button class="cancel-btn" type="button" data-action="add-collection-cancel">Cancel</button>
    </form>` : '';
  const addSongForm = ui.addSongOpen ? `<form class="inline-form add-song-form" data-collection="${selected.id}">
      <input class="text-input" type="text" name="title" placeholder="Song title" required
        autocomplete="off" enterkeyhint="next" autofocus>
      <input class="text-input" type="text" name="artist" placeholder="Artist"
        autocomplete="off" enterkeyhint="done">
      <button class="accent-btn" type="submit">Add song</button>
      <button class="cancel-btn" type="button" data-action="add-song-cancel">Cancel</button>
    </form>` : '';
  // v187: drag handles only when the visible order IS the stored order —
  // manual sort, no search/filter/select, real (non-smart) playlist.
  const canDragSongs = ui.folderOpen && !isSmartCollection(selected.id)
    && ui.sort === 'manual' && !q && !ui.selectMode
    && Object.values(ui.filters).every((v) => v === '');
  const body = songs.length
    ? `<div class="song-list">${songs.map((song) => songRow(song, selected.color, canDragSongs)).join('')}</div>`
    : `<div class="lib-empty"><p>${q ? 'No songs match that search.' : 'Nothing here yet.'}</p>
        <p class="lib-empty-sub">Search to add above — it lands in ${esc(selected.name)} with audio attached.</p></div>`;
  if (ui.folderOpen) {
    return `
    <section class="lib-section folder-view" id="lib-songs">
      <div class="folder-head">
        ${ui.renameOpen === selected.id ? `<span class="v187-rename-wrap">
          <input class="text-input v187-rename-input" type="text" value="${esc(selected.name)}"
            data-rename-input="${selected.id}" autocomplete="off" enterkeyhint="done"
            aria-label="Playlist name">
          ${selected.kind !== 'custom' ? '<span class="v187-rename-warn">Spotify Push/Import matches by name — rename there too</span>' : ''}
          ${ui.renameError ? `<span class="v187-rename-error">${esc(ui.renameError)}</span>` : ''}
        </span>` : `<h2 class="lib-section-title">${esc(selected.name)}</h2>`}
        <span class="folder-head-actions">
          ${songs.length ? '<button class="play-all-link" data-action="play-all">▶ Play all</button>' : ''}
          ${selected.id !== 'all' && isConnected() ? `<button class="push-link" data-action="push-collection" data-id="${selected.id}">Push ↑</button>` : ''}
          ${!isSmartCollection(selected.id) ? `<button class="push-link rename-playlist" data-action="rename-collection" data-id="${selected.id}">Rename</button>` : ''}
          ${selected.kind === 'custom' ? `<button class="push-link delete-playlist" data-action="delete-collection" data-id="${selected.id}">${ui.deleteConfirm === selected.id ? 'Tap again to delete' : 'Delete playlist'}</button>` : ''}
        </span>
      </div>
      <p class="lib-section-sub">${songs.length === songsInCollection(selected.id).length
        ? plural(songs.length)
        : `${songs.length} of ${plural(songsInCollection(selected.id).length)}`}</p>
      <input class="text-input search-input" type="search" placeholder="Search in ${esc(selected.name)}…"
        value="${esc(ui.search)}" autocomplete="off">
      ${activeFilterPills()}
      ${ui.filterOpen ? filterPanel() : ''}
      ${ui.selectMode ? selectToolbar(selected) : ''}
      ${pushState.notice ? `<p class="spotify-notice">${esc(pushState.notice)}</p>` : ''}
      ${pushState.error ? `<p class="attach-error">${esc(pushState.error)}</p>` : ''}
      <p class="tracklist-label">Title / Artist</p>
      ${body}
      ${addSongForm || ''}
      <div class="folder-action-bar">
        <button class="bar-back" data-action="folder-back" aria-label="Back to Library">←</button>
        <button class="bar-btn${ui.selectMode ? ' on' : ''}" data-action="toggle-select-mode">Select</button>
        <button class="bar-btn${ui.filterOpen ? ' on' : ''}" data-action="toggle-filter">Filter</button>
        <label class="bar-btn bar-sort">Sort
          <select class="bar-sort-select" data-sort-select aria-label="Sort songs">
            ${SORT_OPTIONS.map(([v, label]) => `<option value="${v}"${ui.sort === v ? ' selected' : ''}>${label}</option>`).join('')}
          </select></label>
        <button class="bar-btn add-song-btn" data-action="search-to-add">+ Song</button>
      </div>
    </section>`;
  }
  return `
    <header class="lib-header">
      <p class="eyebrow">Repertoire</p>
      <h1 class="lib-title">Library</h1>
      <p class="lib-sub">${total ? plural(total) : 'Your songs live here, not in a streaming catalogue.'}</p>
    </header>
    ${ytSearchBar('', 'Search songs to add…')}
    <div class="shelf-list all-songs-top">${shelfRow(SMART_COLLECTIONS[0])}</div>
    <section class="lib-section">
      <h2 class="lib-section-title">Playable</h2>
      <p class="lib-section-sub">Rotation repertoire you can just play — plus Jam.</p>
      <div class="shelf-grid">${standing.map(shelfCard).join('')}</div>
    </section>
    <section class="lib-section">
      <h2 class="lib-section-title">Working on</h2>
      <p class="lib-section-sub">Mirrors Playable — each workout graduates to its playlist.</p>
      <div class="shelf-list">${workouts.map((c) => shelfRow(c)).join('')}</div>
    </section>
    <section class="lib-section">
      <h2 class="lib-section-title">More playlists</h2>
      <div class="shelf-list">
        ${smart.map((c) => shelfRow(c)).join('')}
        ${custom.map((c) => shelfRow(c)).join('')}
        <button class="shelf-row add-row-btn" data-action="add-collection-open">
          <span class="shelf-dot add-dot">+</span>
          <span class="shelf-row-name">New playlist</span>
          <span class="shelf-chev">›</span>
        </button>
      </div>
    </section>
    <section class="lib-section">
      <h2 class="lib-section-title">Playlists & sync</h2>
      <p class="lib-section-sub">Practice audio first, Spotify as the mirror.</p>
      <div class="backup-row">
        <button class="loop-btn" data-action="export-library">⬇ Export library</button>
        <label class="loop-btn backup-import">⬆ Import library
          <input type="file" accept="application/json,.json" class="import-file" hidden>
        </label>
      </div>
      <p class="lib-section-sub" id="backup-msg"></p>
      <details class="spotify-fold">
        <summary>Spotify</summary>
        ${renderPushSection()}
      </details>
    </section>
    ${addForm}`;
}

// --- In-app search & add (slice 4) ---

function ytSearchBar(value, placeholder, autofocus = false) {
  return `<form class="yt-search-form">
    <input class="text-input yt-search-input" type="search" name="q"
      placeholder="${placeholder}" value="${esc(value)}"
      autocomplete="off" enterkeyhint="search"${autofocus ? ' autofocus' : ''}>
    <button class="accent-btn yt-search-btn" type="submit">Search</button>
  </form>`;
}

function resultRow(r) {
  const existing = songByYoutubeId(r.videoId);
  const meta = [r.channel, formatDuration(r.durationSec)].filter(Boolean).join(' · ');
  const badge = r.official ? '<span class="mini-chip official-chip">official</span>' : '';
  const addBtn = existing
    ? `<span class="yt-added">${ui.yt.added.has(r.videoId) ? '✓ Added' : 'In library'}</span>`
    : `<button class="yt-add-btn" data-action="search-add" data-video-id="${r.videoId}"
        aria-label="Add to library">+</button>`;
  return `<div class="yt-row">
    <button class="yt-row-main" data-action="search-open" data-video-id="${r.videoId}">
      ${r.thumbnail ? `<img class="yt-thumb" src="${esc(r.thumbnail)}" alt=""
        loading="lazy" referrerpolicy="no-referrer">` : '<span class="yt-thumb yt-thumb-empty">♪</span>'}
      <span class="song-row-main">
        <span class="song-row-title">${esc(r.title)}</span>
        <span class="song-row-artist">${esc(meta)}</span>
        ${badge ? `<span class="song-row-chips">${badge}</span>` : ''}
      </span>
    </button>
    ${addBtn}
  </div>`;
}

function searchView() {
  const { status, query, results, collectionId } = ui.yt;
  const collection = collectionId ? collectionById(collectionId) : null;
  const heading = collection ? `Add to ${collection.name}` : 'Add songs';
  let body = '';
  if (status === 'loading') {
    body = '<p class="empty-line yt-loading">Searching…</p>';
  } else if (status === 'error') {
    body = `<div class="yt-error">
      <p>Search is down right now — the public instances aren't answering.</p>
      <p class="yt-error-sub">You can still add a song manually with + Song,
        then paste a YouTube link on its card.</p>
      <button class="accent-btn" data-action="search-retry">Try again</button>
    </div>`;
  } else if (ui.yt.pickFor) {
    const picked = results.find((r) => r.videoId === ui.yt.pickFor);
    body = `<p class="empty-line">Add “${esc(picked ? picked.title : '')}” to…</p>
      <div class="shelf-list">
        ${state.collections.map((c) => `
          <button class="shelf-row" data-action="search-add-to" data-id="${c.id}"
            data-video-id="${ui.yt.pickFor}" style="--cat:${c.color}">
            <span class="shelf-dot"></span><span class="shelf-row-name">${esc(c.name)}</span>
            <span class="shelf-chev">›</span></button>`).join('')}
        <button class="quiet-btn" data-action="search-pick-cancel">Cancel</button>
      </div>`;
  } else if (status === 'done' && !results.length) {
    body = `<p class="empty-line">No results for “${esc(query)}”.</p>`;
  } else if (status === 'done') {
    body = `<div class="song-list">${results.map(resultRow).join('')}</div>
      <p class="yt-hint">Tap a result to add &amp; open it · + adds it in place</p>`;
  } else {
    body = '<p class="empty-line">Search YouTube without leaving the app.</p>';
  }
  return `
    <button class="back-btn" data-action="search-back">‹ ${collection ? esc(collection.name) : 'Library'}</button>
    <h1 class="lib-title">${esc(heading)}<span class="focus-dot">.</span></h1>
    ${ytSearchBar(query, 'Song, artist…', status === 'idle')}
    ${body}`;
}

async function runYtSearch(query, rerender) {
  const token = ++ui.yt.token;
  ui.yt.query = query;
  ui.yt.status = 'loading';
  ui.yt.results = [];
  ui.yt.added = new Set();
  rerender();
  try {
    const { results } = await searchSongs(query);
    if (token !== ui.yt.token) return; // a newer search superseded this one
    ui.yt.results = results;
    ui.yt.status = 'done';
  } catch {
    if (token !== ui.yt.token) return;
    ui.yt.status = 'error';
  }
  rerender();
}

// Create (or fetch) the library song for a search result.
function songFromResult(videoId) {
  const existing = songByYoutubeId(videoId);
  if (existing) return existing;
  const r = ui.yt.results.find((x) => x.videoId === videoId);
  if (!r) return null;
  const { title, artist } = parseSongTitle(r.title, r.channel);
  return addSong({
    title: title || r.title,
    artist,
    collectionId: ui.yt.collectionId,
    audio: { kind: 'youtube', url: null, youtubeId: r.videoId, fileName: null },
    sourceUrl: `https://www.youtube.com/watch?v=${r.videoId}`,
  });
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

// Genre (v185, old mechanics): stored as a '; '-joined string on song.genre.
function genreList(song) {
  return String(song.genre || '').split(';').map((g) => g.trim()).filter(Boolean);
}
function allGenres() {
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

function parseClock(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const parts = String(v).trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function fmtClock(sec) {
  if (sec == null || !Number.isFinite(sec)) return '';
  const t = Math.round(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function songDurationSec(song) {
  if (song.durationMs) return song.durationMs / 1000;
  return parseClock(song.duration);
}

// Old progress mechanics: segment width = section length / song duration
// (equal widths without a duration), learned green, rest gray.
function progressBar(song) {
  const secs = song.sections || [];
  if (!secs.length) return '<div class="v184-progress"><div class="v184-seg" style="flex:1"></div></div>';
  const total = songDurationSec(song);
  let segs = '';
  if (total) {
    segs = secs.map((sec) => {
      const from = parseClock(sec.start) || 0;
      const to = parseClock(sec.end);
      if (to == null) return '';
      const width = ((to - from) / total) * 100;
      if (width <= 0) return '';
      return `<div class="v184-seg${sec.learned ? ' learned' : ''}" style="width:${width}%"></div>`;
    }).join('');
  }
  if (!segs) {
    segs = secs.map((sec) => `<div class="v184-seg${sec.learned ? ' learned' : ''}" style="flex:1"></div>`).join('');
  }
  return `<div class="v184-progress">${segs}</div>`;
}

// Book blocks: notes/chords live inside section pages (lick + chord-diagram
// blocks come with those editors). Migrate legacy sec.note/sec.chords once.
function ensureBlocks(sec) {
  if (Array.isArray(sec.blocks)) return sec.blocks;
  sec.blocks = [];
  const note = sec.note || sec.notes || '';
  if (note.trim()) sec.blocks.push({ type: 'notes', text: note });
  if ((sec.chords || '').trim()) sec.blocks.push({ type: 'chords', text: sec.chords });
  return sec.blocks;
}

function syncSecFromBlocks(sec) {
  const blocks = sec.blocks || [];
  const notes = blocks.find((b) => b.type === 'notes');
  const chords = blocks.find((b) => b.type === 'chords');
  sec.notes = notes ? notes.text : '';
  sec.note = sec.notes; // Practice reads sec.note / sec.chords
  sec.chords = chords ? chords.text : '';
}

function sectionHasContent(sec) {
  if (Array.isArray(sec.blocks)) return sec.blocks.some((b) => (b.text || '').trim()
    || (b.type === 'lick' && b.lick && (b.lick.beats || []).some((row) => row.some((v) => v !== null && v !== '')))
    || (b.type === 'chord' && b.chord));
  return Boolean((sec.note || sec.notes || '').trim() || (sec.chords || '').trim());
}

function sectionRow(sec, idx) {
  const check = `<button class="v184-check${sec.learned ? ' learned' : ''}" data-action="section-check"
      data-id="${sec.id}" title="Double-tap to toggle learned"
      aria-label="Learned">${sec.learned ? '☑' : '☐'}</button>`;
  const del = `<button class="v184-sec-del" data-action="delete-section" data-id="${sec.id}"
      aria-label="Delete section">✕</button>`;
  if (ui.sectionEdit) {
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
  return `<div class="v184-sec-row" data-action="open-book" data-id="${sec.id}">
    <button class="v186-drag-handle" data-action="section-drag-handle" data-id="${sec.id}"
      aria-label="Drag to reorder" title="Drag to reorder">≡</button>
    <span class="v184-sec-name">${esc(sec.name || `Section ${idx + 1}`)}${sectionHasContent(sec) ? ' <span class="v184-page-mark">📄</span>' : ''}</span>
    <span class="v184-sec-time">${esc(sec.start || '--:--')}–${esc(sec.end || '--:--')}</span>
    ${check}${del}
  </div>`;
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
const emptyLick = () => ({ name: '', tuning: 'EADGBe', beats: Array.from({ length: 4 }, () => Array(6).fill(null)), notes: '' });
const emptyChord = () => ({ name: '', startFret: 1, strings: Array(6).fill(null), frets: Array(6).fill(null), barres: [] });

function lickTabText(lick) {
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

// Chord diagram SVG (old renderChordDiagramHTML). strings[0]=low E.
function chordDiagramSvg(chord, mini = false) {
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

function songChords(song) {
  const out = [];
  (song.sections || []).forEach((sec) => (sec.blocks || []).forEach((b) => {
    if (b.type === 'chord' && b.chord) out.push(b.chord);
  }));
  return Object.values(Object.fromEntries(out.map((c) => [c.name, c])));
}

function chordPickerView(song) {
  if (!Array.isArray(state.chordLibrary)) state.chordLibrary = [];
  const q = ui.chordQuery.toLowerCase();
  const match = (c) => !q || (c.name || '').toLowerCase().includes(q);
  const row = (chord, source) => `<div class="v188-picker-row" data-action="chord-pick"
      data-source="${source}" data-name="${esc(chord.name)}" role="button">
      ${chordDiagramSvg(chord, true)}<span class="v188-chord-name">${esc(chord.name || '?')}</span></div>`;
  const used = songChords(song).filter(match);
  const lib = state.chordLibrary.filter(match);
  return `<div class="v188-editor">
    <div class="v188-editor-head"><span class="v188-editor-title">𝄖 Add chord</span>
      <button class="v184-book-close" data-action="chord-picker-close" aria-label="Close chord picker">✕</button></div>
    <input class="text-input v188-chord-search" type="text" placeholder="Search chords…"
      data-chord-search value="${esc(ui.chordQuery)}" autocomplete="off">
    <div class="v188-picker-row create" data-action="chord-create" role="button">
      <span class="v188-chord-name">＋ Create new chord…</span></div>
    ${used.length ? `<div class="v188-picker-hdr">Used in this song</div>${used.map((c) => row(c, 'song')).join('')}` : ''}
    ${lib.length ? `<div class="v188-picker-hdr">My Library</div>${lib.map((c) => row(c, 'library')).join('')}` : ''}
    ${!used.length && !lib.length && q ? '<p class="empty-line small">No chords match.</p>' : ''}
  </div>`;
}

function chordEditorSvg(d) {
  const CELL = 40; const HEAD = 48; const LABEL = 18; const NUM_F = 5; // v189 taller head
  const ox = CELL * 2; const oy = HEAD;
  const w = ox + 5 * CELL + 4; const h = HEAD + NUM_F * CELL + LABEL;
  const names = ['E', 'A', 'D', 'G', 'B', 'e'];
  let s = `<svg class="v188-chord-grid" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  (d.barres || []).forEach((b) => {
    const x1 = ox + b.fromStr * CELL; const x2 = ox + b.toStr * CELL; const cy = oy + (b.fret - 1) * CELL + CELL / 2;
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
    const barred = (d.barres || []).some((b) => b.fret === f + 1);
    s += `<text x="${ox / 2}" y="${cy + 4}" text-anchor="end" font-size="11" fill="${barred ? '#c9a0ff' : '#666'}"${barred ? ' font-weight="bold"' : ''}>${(d.startFret || 1) + f}</text>`;
    s += `<rect class="v188-hit" x="0" y="${oy + f * CELL + 2}" width="${ox - 6}" height="${CELL - 4}" fill="transparent" data-action="chord-barre" data-fret="${f + 1}"/>`;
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
      if (d.frets[st] === f + 1) s += `<circle cx="${cx}" cy="${cy}" r="${CELL / 2 - 6}" fill="#c9a0ff"/>`;
      s += `<rect class="v188-hit" x="${cx - CELL / 2 + 1}" y="${oy + f * CELL + 1}" width="${CELL - 2}" height="${CELL - 2}" fill="transparent" data-action="chord-dot" data-string="${st}" data-fret="${f + 1}"/>`;
    }
  }
  return `${s}</svg>`;
}

function chordEditorView() {
  const d = ui.chordEdit.draft;
  return `<div class="v188-editor">
    <div class="v188-editor-head">
      <input class="text-input v188-name-input" type="text" placeholder="Chord name…"
        data-chord-field="name" value="${esc(d.name)}" autocomplete="off">
      <button class="v184-book-close" data-action="chord-close" aria-label="Close chord editor">✕</button>
    </div>
    <div class="v188-editor-row">
      <label class="v188-dim">Start fret:</label>
      <input class="text-input v188-start-fret" type="text" inputmode="numeric"
        data-chord-field="startFret" value="${esc(d.startFret || 1)}" autocomplete="off">
      <span class="v188-dim">tap fret № for barre · tap above string for ○/×</span>
    </div>
    <div class="v188-chord-grid-wrap">${chordEditorSvg(d)}</div>
    <div class="v188-editor-actions">
      ${ui.chordEdit.blockIndex !== null ? '<button class="v188-delete" data-action="chord-delete">Delete</button>' : ''}
      <button class="v188-cancel" data-action="chord-close">Cancel</button>
      <button class="accent-btn v188-save" data-action="chord-save">Save</button>
    </div>
  </div>`;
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
    const blocks = ensureBlocks(sec);
    body = blocks.map((b, i) => {
      if (b.type === 'lick') return lickBlockHtml(b, i);
      if (b.type === 'chord') return chordBlockHtml(b, i);
      return `<div class="v184-block">
        <div class="v184-block-label">${b.type === 'chords' ? 'Chords' : 'Notes'}</div>
        <textarea class="song-notes v184-block-text" data-block-section="${sec.id}"
          data-block-index="${i}" placeholder="${b.type === 'chords' ? 'Am – F – C – G' : 'Notes…'}">${esc(b.text)}</textarea>
      </div>`;
    }).join('')
      || '<p class="empty-line small">Nothing on this page yet.</p>';
    body += `<div class="v184-add-blocks">
      <button class="v184-add-block" data-action="book-add-notes">＋ Notes</button>
      <button class="v184-add-block lick" data-action="book-add-lick">🎸 ＋ Lick</button>
      <button class="v184-add-block chord" data-action="book-add-chord">𝄖 ＋ Chord</button>
      <button class="v184-add-block chords" data-action="book-add-chords">＋ Chords</button>
    </div>`;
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

function resetCardUi() {
  ui.cardTab = 'notes';
  ui.playlistsOpen = false;
  ui.sectionEdit = false;
  ui.bookPage = null;
  ui.deleteConfirm = false;
  ui.lickEdit = null; ui.chordEdit = null; ui.chordPicker = false; ui.chordQuery = '';
}

function songView(songId, from) {
  const song = songById(songId);
  if (!song) { ui.view = { type: 'main' }; return mainView(); }
  song.sections = song.sections || [];
  const fromName = from === 'search' ? 'Search results'
    : from && collectionById(from) ? collectionById(from).name : 'Library';
  const keyBpm = [song.key, song.bpm ? `${song.bpm} BPM` : ''].filter(Boolean).join(' · ');
  const chips = [
    keyBpm ? `<button class="v184-chip keybpm" data-action="meta-fields">${esc(keyBpm)}</button>` : '',
    song.tuning ? `<button class="v184-chip tuning" data-action="meta-fields">${esc(song.tuning)}</button>` : '',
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
    body = chordEditorView();
  } else if (ui.chordPicker) {
    body = chordPickerView(song);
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
          ${fieldRow('Tuning', 'tuning', song.tuning, 'placeholder="EADGBE, Drop D…"')}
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
        ${progressBar(song)}
        <div class="v184-sections-head">
          <span>Sections</span>
          <button class="v184-edit-toggle" data-action="sections-edit-toggle">${ui.sectionEdit ? 'Done' : 'Edit'}</button>
        </div>
        ${song.sections.map((sec, i) => sectionRow(sec, i)).join('')
          || '<p class="empty-line small">No sections yet — mark the riff, the solo…</p>'}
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
    ${progressBar(song)}
    ${body}
    <div class="song-foot-links">${spotifyLink}</div>
    <div class="song-bottom-bar">
      <button class="bar-back-pill" data-action="back-list">‹ ${esc(fromName)}</button>
      <button class="accent-btn practice-song-btn" data-action="practice-song" data-id="${song.id}">▶ Practice</button>
      ${deleteBlock}
    </div>`;
}

// Cross-tab entry (Notes -> song card). Back lands on All Songs.
export function openCollectionInLibrary(id) {
  ui.folderOpen = true;
  ui.view = { type: 'main' };
  ui.filter = id;
  ui.search = '';
  ui.addSongOpen = false;
}

export function resetLibraryHome() {
  ui.folderOpen = false;
  ui.view = { type: 'main' };
  ui.filter = 'all';
  ui.search = '';
  ui.addSongOpen = false;
  ui.selectMode = false;
  ui.selectedSongs = new Set();
  ui.filterOpen = false;
}

export function openSongInLibrary(id) {
  ui.view = { type: 'song', songId: id, from: 'all' };
  resetCardUi();
}

// v186 pointer wiring on the persistent #view root (wired once):
// key-suggestion focus/pick and touch drag-reorder of section rows.
let rowDrag = null;

// v187 rename commit (blur/Enter). Empty or unchanged cancels;
// duplicate keeps the editor open with a notice.
function commitRename(root, input) {
  const id = input.dataset.renameInput;
  if (ui.renameOpen !== id) return;
  const col = collectionById(id);
  const name = input.value.trim();
  if (!col || !name || name === col.name) {
    ui.renameOpen = null; ui.renameError = '';
    renderLibrary(root);
    return;
  }
  const res = renameCollection(id, name);
  if (!res.ok) {
    ui.renameError = `"${name}" already exists`;
    renderLibrary(root);
    const again = root.querySelector('[data-rename-input]');
    if (again) { again.focus(); again.select(); }
    return;
  }
  ui.renameOpen = null; ui.renameError = '';
  buzz(10);
  renderLibrary(root);
}

function wireCardPointer(root) {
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
      commitRename(root, e.target);
    }
  });
  root.addEventListener('keydown', (e) => {
    if (!e.target.dataset || e.target.dataset.renameInput === undefined) return;
    if (e.key === 'Enter') { e.preventDefault(); commitRename(root, e.target); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      ui.renameOpen = null; ui.renameError = '';
      renderLibrary(root);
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
      renderLibrary(root);
      const input = root.querySelector('[data-key-input]');
      if (input) input.focus();
      return;
    }
    const secHandle = e.target.closest && e.target.closest('.v186-drag-handle');
    const songHandle = e.target.closest && e.target.closest('.v187-song-drag-handle');
    let row; let rows; let onDrop;
    if (secHandle && ui.view.type === 'song') {
      row = secHandle.closest('.v184-sec-row');
      rows = [...root.querySelectorAll('.v184-sec-row:not(.editing)')];
      onDrop = (from, to) => {
        const song = songById(ui.view.songId);
        if (!song) return;
        const [moved] = song.sections.splice(from, 1);
        song.sections.splice(to, 0, moved);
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
    ui.suppressClickUntil = Date.now() + 400;
    rows.forEach((r) => { r.style.transform = ''; r.classList.remove('dragging'); });
    if (targetIdx === startIdx) return;
    onDrop(startIdx, targetIdx);
    buzz(10);
    renderLibrary(root);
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

export function renderLibrary(root) {
  wireCardPointer(root);
  const v = ui.view;
  if (v.type === 'song') root.innerHTML = songView(v.songId, v.from);
  else if (v.type === 'search') root.innerHTML = searchView();
  else root.innerHTML = mainView();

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
  if (action === 'export-library') {
    const blob = new Blob([JSON.stringify({
      app: 'guitar-practice-tool', version: 1,
      exportedAt: new Date().toISOString(), state,
    }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `guitar-library-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    return;
  }
  if (action === 'folder-back') {
    ui.folderOpen = false;
    ui.renameOpen = null; ui.renameError = '';
    rerender();
  } else if (action === 'rename-collection') {
    ui.renameOpen = el.dataset.id;
    ui.renameError = '';
    rerender();
    const input = document.querySelector('[data-rename-input]');
    if (input) { input.focus(); input.select(); }
  } else if (action === 'song-drag-handle') {
    // Drag is pointer-driven (see wireCardPointer); click alone does nothing.
  } else if (action === 'open-collection') {
    ui.folderOpen = true;
    ui.view = { type: 'main' };
    ui.filter = el.dataset.id;
    ui.search = '';
    ui.addSongOpen = false;
    ui.renameOpen = null; ui.renameError = '';
    rerender();
    window.scrollTo({ top: 0 });
  } else if (action === 'toggle-filter') {
    ui.filterOpen = !ui.filterOpen; rerender();
  } else if (action === 'clear-one-filter') {
    ui.filters[el.dataset.filter] = '';
    rerender();
  } else if (action === 'clear-filters') {
    ui.filters = { artist: '', key: '', tuning: '', genre: '', bpmMin: '', bpmMax: '', state: '' };
    rerender();
  } else if (action === 'toggle-select-mode') {
    ui.selectMode = !ui.selectMode;
    if (!ui.selectMode) { ui.selectedSongs.clear(); ui.moveOpen = false; ui.deleteSelectedConfirm = false; }
    rerender();
  } else if (action === 'toggle-select-song') {
    if (ui.selectedSongs.has(el.dataset.id)) ui.selectedSongs.delete(el.dataset.id);
    else ui.selectedSongs.add(el.dataset.id);
    ui.deleteSelectedConfirm = false;
    rerender();
  } else if (action === 'toggle-move') {
    ui.moveOpen = !ui.moveOpen; rerender();
  } else if (action === 'move-selected') {
    const from = ui.filter;
    for (const song of state.songs) {
      if (!ui.selectedSongs.has(song.id)) continue;
      song.collectionIds = song.collectionIds.filter((id) => id !== from);
      if (!song.collectionIds.includes(el.dataset.id)) song.collectionIds.push(el.dataset.id);
    }
    save();
    ui.selectedSongs.clear(); ui.moveOpen = false; ui.selectMode = false;
    rerender();
  } else if (action === 'delete-selected') {
    if (!ui.deleteSelectedConfirm) {
      ui.deleteSelectedConfirm = true; rerender();
    } else {
      state.songs = state.songs.filter((song) => !ui.selectedSongs.has(song.id));
      save();
      ui.selectedSongs.clear(); ui.deleteSelectedConfirm = false; ui.selectMode = false;
      rerender();
    }
  } else if (action === 'back-collections') {
    ui.view = { type: 'main' };
    ui.addCollectionOpen = false;
    rerender();
  } else if (action === 'load-song') {
    loadQueue(ui.queueIds && ui.queueIds.length ? ui.queueIds : [el.dataset.id], el.dataset.id, false);
  } else if (action === 'play-all') {
    if (ui.queueIds && ui.queueIds.length) loadQueue(ui.queueIds, ui.queueIds[0], true);
  } else if (action === 'open-song') {
    ui.view = { type: 'song', songId: el.dataset.id, from: ui.filter || 'all' };
    resetCardUi();
    rerender();
  } else if (action === 'back-list') {
    if (v.from === 'search') {
      ui.view = { type: 'search', collectionId: ui.yt.collectionId };
    } else {
      ui.view = { type: 'main' };
      ui.filter = v.from || 'all';
    }
    ui.deleteConfirm = false;
    rerender();
  } else if (action === 'search-to-add') {
    ui.yt.collectionId = ui.filter || null;
    ui.yt.status = 'idle';
    ui.yt.query = '';
    ui.yt.results = [];
    ui.view = { type: 'search', collectionId: ui.yt.collectionId };
    rerender();
  } else if (action === 'search-back') {
    ui.view = { type: 'main' };
    if (ui.yt.collectionId) ui.filter = ui.yt.collectionId;
    rerender();
  } else if (action === 'search-retry') {
    runYtSearch(ui.yt.query, rerender);
  } else if (action === 'search-add') {
    if (ui.yt.collectionId) {
      const song = songFromResult(el.dataset.videoId);
      if (song) { ui.yt.added.add(el.dataset.videoId); buzz(15); }
      rerender();
    } else {
      ui.yt.pickFor = el.dataset.videoId;
      rerender();
    }
  } else if (action === 'search-add-to') {
    ui.yt.collectionId = el.dataset.id;
    const song = songFromResult(el.dataset.videoId);
    if (song) { ui.yt.added.add(el.dataset.videoId); buzz(15); }
    ui.yt.pickFor = null;
    ui.yt.collectionId = null;
    rerender();
  } else if (action === 'search-pick-cancel') {
    ui.yt.pickFor = null;
    rerender();
  } else if (action === 'search-open') {
    const song = songFromResult(el.dataset.videoId);
    if (song) {
      buzz(10);
      ui.view = { type: 'song', songId: song.id, from: 'search' };
      resetCardUi();
      rerender();
      window.scrollTo(0, 0);
    }
  } else if (action === 'spotify-setup-open') {
    ui.spotify.setupOpen = true;
    rerender();
  } else if (action === 'spotify-setup-close') {
    ui.spotify.setupOpen = false;
    rerender();
  } else if (action === 'spotify-connect') {
    ui.spotify.error = '';
    beginSpotifyLogin().catch((e) => { ui.spotify.error = e.message; rerender(); });
  } else if (action === 'spotify-hide-unmapped') {
    const n = hideUnmappedPlaylists();
    ui.spotify.notice = `${n} unmapped playlists removed from the list. Nothing changed on Spotify.`;
    rerender();
  } else if (action === 'spotify-restore-hidden') {
    restoreHiddenPlaylists();
    ui.spotify.notice = 'Hidden playlists are back in the list.';
    rerender();
  } else if (action === 'spotify-disconnect') {
    disconnectSpotify();
    ui.spotify.notice = 'Disconnected. Mappings kept for next time.';
    rerender();
  } else if (action === 'spotify-apply-suggested') {
    const applied = applySuggestedMappings();
    ui.spotify.notice = applied
      ? `Mapped ${applied} playlists by name — check the dropdowns, then Sync now.`
      : 'No new name matches to map.';
    buzz(15);
    rerender();
  } else if (action === 'push-preview') {
    pushState.busy = 'preview'; pushState.error = ''; rerender();
    previewPushByName().then((rows) => {
      pushState.preview = { kind: 'push', rows }; pushState.busy = ''; rerender();
    }).catch((e) => { pushState.error = e.message; pushState.busy = ''; rerender(); });
  } else if (action === 'push-confirm') {
    const rows = (pushState.preview || {}).rows || [];
    pushState.busy = 'push'; pushState.error = ''; rerender();
    pushByName(rows).then(() => {
      const added = rows.reduce((n, r) => n + r.add.length, 0);
      const removed = rows.reduce((n, r) => n + r.remove.length, 0);
      pushState.notice = `Pushed: +${added} −${removed} across ${rows.length} playlists.`;
      pushState.preview = null; pushState.busy = ''; buzz(20); rerender();
    }).catch((e) => { pushState.error = e.message; pushState.busy = ''; rerender(); });
  } else if (action === 'import-preview') {
    pushState.busy = 'import-preview'; pushState.error = ''; rerender();
    listSpotifyPlaylists().then((list) => {
      pushState.importList = list; pushState.busy = ''; rerender();
    }).catch((e) => { pushState.error = e.message; pushState.busy = ''; rerender(); });
  } else if (action === 'import-pick') {
    pushState.busy = 'import-preview'; pushState.error = ''; rerender();
    previewImportOne({ id: el.dataset.id, name: el.dataset.name }).then((row) => {
      pushState.importList = null;
      pushState.preview = { kind: 'import', rows: [row] }; pushState.busy = ''; rerender();
    }).catch((e) => { pushState.error = e.message; pushState.busy = ''; rerender(); });
  } else if (action === 'import-confirm') {
    const rows = (pushState.preview || {}).rows || [];
    try {
      rows.forEach((r) => importOne(r));
      const added = rows.reduce((n, r) => n + r.add.length, 0);
      const removed = rows.reduce((n, r) => n + r.remove.length, 0);
      pushState.notice = `Imported: +${added} −${removed} across ${rows.length} playlists.`;
    } catch (e) { pushState.error = e.message; }
    pushState.preview = null; buzz(20); rerender();
  } else if (action === 'push-cancel') {
    pushState.preview = null; pushState.importList = null; rerender();
  } else if (action === 'push-collection') {
    pushState.busy = 'push'; pushState.error = ''; rerender();
    pushCollectionToSpotify(el.dataset.id).then((rows) => {
      const added = rows.reduce((n, r) => n + r.add.length, 0);
      const removed = rows.reduce((n, r) => n + r.remove.length, 0);
      pushState.notice = rows.length ? `Pushed this playlist: +${added} −${removed}.` : 'This playlist already matches Spotify.';
      pushState.busy = ''; buzz(20); rerender();
    }).catch((e) => { pushState.error = e.message; pushState.busy = ''; rerender(); });
  } else if (action === 'bulk-find-audio') {
    if (!bulk.running) runBulkFind(rerender);
  } else if (action === 'bulk-find-stop') {
    bulk.stop = true;
  } else if (action === 'spotify-cleanup') {
    if (!ui.spotify.cleanupConfirm) {
      ui.spotify.cleanupConfirm = true;
      ui.spotify.notice = 'This removes songs that only came from unmapped playlists and have no notes/audio of yours.';
      rerender();
      return;
    }
    const removed = cleanupUnmappedSpotifySongs();
    ui.spotify.cleanupConfirm = false;
    ui.spotify.notice = removed ? `Removed ${removed} unmapped songs.` : 'Nothing to clean up.';
    buzz(15);
    rerender();
  } else if (action === 'spotify-play-toggle') {
    ui.spotifyPlayingId = ui.spotifyPlayingId === el.dataset.id ? null : el.dataset.id;
    rerender();
  } else if (action === 'spotify-refresh-playlists') {
    ui.spotify.busy = 'playlists'; ui.spotify.error = ''; rerender();
    fetchMyPlaylists()
      .then((list) => { ui.spotify.notice = `${list.length} playlists loaded.`; })
      .catch((e) => { ui.spotify.error = e.message; })
      .finally(() => { ui.spotify.busy = ''; rerender(); });
  } else if (action === 'spotify-sync') {
    ui.spotify.busy = 'sync'; ui.spotify.error = ''; ui.spotify.notice = ''; rerender();
    syncSpotify()
      .then((results) => {
        const added = results.reduce((n, r) => n + r.added, 0);
        ui.spotify.notice = `Synced ${results.length} playlists · +${added} new songs.`;
        buzz(20);
      })
      .catch((e) => { ui.spotify.error = e.message; })
      .finally(() => { ui.spotify.busy = ''; rerender(); });
  } else if (action === 'sort') {
    ui.sort = el.dataset.sort;
    rerender();
  } else if (action === 'add-song-open') {
    ui.addSongOpen = true;
    rerender();
  } else if (action === 'add-song-cancel') {
    ui.addSongOpen = false;
    rerender();
  } else if (action === 'delete-collection') {
    if (ui.deleteConfirm !== el.dataset.id) {
      ui.deleteConfirm = el.dataset.id; rerender(); return;
    }
    ui.deleteConfirm = null;
    deleteCollection(el.dataset.id);
    ui.folderOpen = false; ui.filter = 'all';
    buzz(20); rerender();
  } else if (action === 'add-collection-open') {
    ui.addCollectionOpen = true;
    rerender();
  } else if (action === 'add-collection-cancel') {
    ui.addCollectionOpen = false;
    rerender();
  } else if (v.type === 'song') {
    const song = songById(v.songId);
    if (!song) return;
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
    } else if (action === 'key-pick') {
      updateSong(song.id, { key: el.dataset.value });
      buzz(10);
      rerender();
    } else if (action === 'section-drag-handle') {
      // Drag is pointer-driven (see wireCardPointer); click alone does nothing.
    } else if (action === 'open-book') {
      if (Date.now() < (ui.suppressClickUntil || 0)) return;
      const idx = song.sections.findIndex((x) => x.id === el.dataset.id);
      if (idx >= 0) {
        ensureBlocks(song.sections[idx]);
        save();
        ui.bookPage = idx + 1;
        rerender();
        window.scrollTo(0, 0);
      }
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
    } else if (action === 'book-add-notes' || action === 'book-add-chords') {
      const sec = song.sections[ui.bookPage - 1];
      if (sec) {
        ensureBlocks(sec).push({ type: action === 'book-add-chords' ? 'chords' : 'notes', text: '' });
        syncSecFromBlocks(sec);
        save();
        rerender();
        const areas = document.querySelectorAll('.v184-block-text');
        if (areas.length) areas[areas.length - 1].focus();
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
    } else if (action === 'book-add-chord') {
      ui.chordPicker = true;
      ui.chordQuery = '';
      rerender();
      const input = document.querySelector('[data-chord-search]');
      if (input) input.focus();
    } else if (action === 'chord-picker-close') {
      ui.chordPicker = false;
      rerender();
    } else if (action === 'chord-create') {
      ui.chordPicker = false;
      ui.chordEdit = { blockIndex: null, draft: emptyChord() };
      rerender();
    } else if (action === 'chord-pick') {
      const sec = currentBookSection(song);
      const pool = el.dataset.source === 'library' ? (state.chordLibrary || []) : songChords(song);
      const chord = pool.find((c) => c.name === el.dataset.name);
      if (sec && chord) {
        ensureBlocks(sec).push({ type: 'chord', chord: clone(chord) });
        save(); buzz(10);
      }
      ui.chordPicker = false;
      rerender();
    } else if (action === 'chord-open') {
      const sec = currentBookSection(song);
      const block = sec && ensureBlocks(sec)[Number(el.dataset.index)];
      if (block && block.type === 'chord') {
        const draft = { ...emptyChord(), ...clone(block.chord) };
        if (!Array.isArray(draft.barres)) draft.barres = [];
        ui.chordEdit = { blockIndex: Number(el.dataset.index), draft };
        rerender();
      }
    } else if (action === 'chord-close') {
      ui.chordEdit = null;
      rerender();
    } else if (action === 'chord-dot') {
      if (ui.chordEdit) {
        const d = ui.chordEdit.draft;
        const st = Number(el.dataset.string); const fret = Number(el.dataset.fret);
        d.frets[st] = d.frets[st] === fret ? null : fret;
        if (d.frets[st] !== null) d.strings[st] = null;
        rerender();
      }
    } else if (action === 'chord-head') {
      if (ui.chordEdit) {
        const d = ui.chordEdit.draft;
        const st = Number(el.dataset.string);
        const cur = d.strings[st] ?? null;
        d.strings[st] = cur === null ? 'o' : cur === 'o' ? 'x' : null;
        if (d.strings[st] !== null) d.frets[st] = null;
        rerender();
      }
    } else if (action === 'chord-barre') {
      if (ui.chordEdit) {
        const d = ui.chordEdit.draft;
        const fret = Number(el.dataset.fret);
        if (!Array.isArray(d.barres)) d.barres = [];
        const idx = d.barres.findIndex((b) => b.fret === fret);
        if (idx >= 0) d.barres.splice(idx, 1);
        else {
          const dots = d.frets.map((v, i) => (v === fret ? i : null)).filter((i) => i !== null);
          if (dots.length >= 2) d.barres.push({ fret, fromStr: dots[0], toStr: dots[dots.length - 1] });
          else if (dots.length === 1) d.barres.push({ fret, fromStr: dots[0], toStr: 5 });
          else d.barres.push({ fret, fromStr: 0, toStr: 5 });
        }
        rerender();
      }
    } else if (action === 'chord-save') {
      const sec = currentBookSection(song);
      if (sec && ui.chordEdit) {
        const d = ui.chordEdit.draft;
        d.name = (d.name || '').trim() || '?';
        d.startFret = Math.max(1, parseInt(d.startFret, 10) || 1);
        if (!Array.isArray(state.chordLibrary)) state.chordLibrary = [];
        const libIdx = state.chordLibrary.findIndex((c) => c.name === d.name);
        if (libIdx >= 0) state.chordLibrary[libIdx] = clone(d);
        else state.chordLibrary.push(clone(d));
        const blocks = ensureBlocks(sec);
        if (ui.chordEdit.blockIndex !== null) blocks[ui.chordEdit.blockIndex] = { type: 'chord', chord: clone(d) };
        else blocks.push({ type: 'chord', chord: clone(d) });
        save(); buzz(10);
      }
      ui.chordEdit = null;
      rerender();
    } else if (action === 'chord-delete') {
      if (!confirm('Remove this chord?')) return;
      const sec = currentBookSection(song);
      if (sec && ui.chordEdit && ui.chordEdit.blockIndex !== null) {
        ensureBlocks(sec).splice(ui.chordEdit.blockIndex, 1);
        save();
      }
      ui.chordEdit = null;
      rerender();
    } else if (action === 'add-section') {
      song.sections.push({ id: uid(), name: '', start: '', end: '' });
      ui.sectionEdit = true;
      save();
      rerender();
      const inputs = document.querySelectorAll('.section-name');
      if (inputs.length) inputs[inputs.length - 1].focus();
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
}

export function handleLibrarySubmit(form, rerender) {
  if (form.classList.contains('spotify-client-form')) {
    saveClientId(form.elements.clientId.value);
    ui.spotify.setupOpen = false;
    ui.spotify.notice = 'Client ID saved — now connect Spotify.';
    rerender();
    return;
  }
  if (form.classList.contains('yt-search-form')) {
    const q = form.elements.q.value.trim();
    if (!q) return;
    // From the collections grid: no collection. From the search view:
    // keep whichever collection we came from.
    if (ui.view.type !== 'search') ui.yt.collectionId = null;
    ui.view = { type: 'search', collectionId: ui.yt.collectionId };
    runYtSearch(q, rerender);
  } else if (form.classList.contains('add-song-form')) {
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
    resetCardUi();
    rerender();
  } else if (form.classList.contains('add-collection-form')) {
    const name = form.elements.name.value.trim();
    if (!name) return;
    const collection = addCollection(name);
    buzz(15);
    ui.addCollectionOpen = false;
    ui.view = { type: 'main' };
    ui.filter = collection.id;
    ui.search = '';
    rerender();
  }
}

// Search typing: re-render list, keep focus + caret.
export function handleLibraryInput(el, rerender) {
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
      return;
    }
    if (song && el.dataset && el.dataset.lickField && ui.lickEdit) {
      ui.lickEdit.draft[el.dataset.lickField] = el.value;
      return;
    }
    if (song && el.dataset && el.dataset.chordField && ui.chordEdit) {
      ui.chordEdit.draft[el.dataset.chordField] = el.value;
      return;
    }
    if (song && el.dataset && el.dataset.chordSearch !== undefined) {
      ui.chordQuery = el.value;
      rerender();
      const input = document.querySelector('[data-chord-search]');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
      return;
    }
    if (song && el.dataset && el.dataset.blockSection) {
      const sec = song.sections.find((x) => x.id === el.dataset.blockSection);
      if (sec) {
        ensureBlocks(sec);
        const block = sec.blocks[Number(el.dataset.blockIndex)];
        if (block) { block.text = el.value; syncSecFromBlocks(sec); save(); }
      }
      return;
    }
    if (song && el.dataset && el.dataset.section) {
      const sec = song.sections.find((x) => x.id === el.dataset.section);
      if (sec) { sec[el.dataset.sectionField] = el.value; save(); }
      return;
    }
    if (song && el.dataset && el.dataset.genreInput !== undefined) {
      if (el.value.includes(';')) {
        setGenres(song, [...genreList(song), ...el.value.split(';')]);
        rerender();
        const input = document.querySelector('[data-genre-input]');
        if (input) input.focus();
      }
      return;
    }
    if (song && el.dataset && el.dataset.field && el.dataset.field !== 'durationText') {
      updateSong(song.id, { [el.dataset.field]: el.value });
      if (el.dataset.keyInput !== undefined) updateKeySuggestionBox(el);
      return;
    }
  }
  if (el.dataset && el.dataset.filter) {
    ui.filters[el.dataset.filter] = el.value;
    rerender();
    return;
  }
  if (el.classList.contains('search-input')) {
    ui.search = el.value;
    ui.keepSearchFocus = true;
    rerender();
  }
}

// Song-card field edits save on change (blur) without re-rendering,
// so tabbing through fields never loses focus.
export function handleLibraryChange(el, rerender) {
  if (el.classList.contains('import-file')) {
    const file = el.files && el.files[0];
    if (!file) return;
    file.text().then((text) => {
      try {
        const data = JSON.parse(text);
        const imported = data.state || data;
        if (!imported || !Array.isArray(imported.songs)) throw new Error('bad file');
        if (!confirm(`Import ${imported.songs.length} songs? This replaces the library on this device.`)) return;
        localStorage.setItem('gpt-state-v1', JSON.stringify(imported));
        location.reload();
      } catch {
        const msg = document.getElementById('backup-msg');
        if (msg) msg.textContent = 'That file does not look like a library export.';
      }
    });
    return;
  }
  if (el.dataset && el.dataset.sortSelect !== undefined) {
    ui.sort = el.value;
    if (rerender) rerender();
    return;
  }
  if (el.dataset && el.dataset.filter) {
    ui.filters[el.dataset.filter] = el.value;
    if (rerender) rerender();
    return;
  }
  if (el.classList.contains('spotify-map-select')) {
    saveMapping(el.dataset.playlist, el.value || null);
    return;
  }
  const v = ui.view;
  if (v.type !== 'song') return;
  const song = songById(v.songId);
  if (!song) return;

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
      save();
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
