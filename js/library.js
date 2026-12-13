// Library tab (goal 2: remember/manage repertoire).
// Collections grid -> song list -> song card. Songs are rich objects;
// edits persist immediately.

import {
  state, save, uid, SMART_COLLECTIONS, collectionById, songsInCollection,
  songById, songByYoutubeId, addCollection, addSong, updateSong, deleteSong,
  toggleSongCollection,
} from './store.js';
import { deleteAudio } from './audio-store.js';
import { searchSongs, parseSongTitle, formatDuration } from './search.js';
import {
  spotifyState, isConnected, redirectUri, beginSpotifyLogin, fetchMyPlaylists,
  syncSpotify, saveClientId, saveMapping, disconnectSpotify, suggestCollectionId,
  applySuggestedMappings, cleanupUnmappedSpotifySongs, spotifyEmbedHtml,
} from './spotify.js';

const buzz = (ms = 15) => { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const plural = (n) => `${n} song${n === 1 ? '' : 's'}`;

// Ephemeral UI state (not persisted).
const ui = {
  view: { type: 'collections' }, // | {type:'list', collectionId} | {type:'song', songId, from} | {type:'search', collectionId}
  search: '',
  sort: 'title',
  addSongOpen: false,
  addCollectionOpen: false,
  deleteConfirm: false,
  keepSearchFocus: false,
  // In-app YouTube search (slice 4). collectionId null = Library top.
  yt: { status: 'idle', query: '', results: [], collectionId: null, token: 0, added: new Set() },
  spotify: { busy: '', error: '', notice: '', setupOpen: false, cleanupConfirm: false },
  spotifyPlayingId: null,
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

function spotifySection() {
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
  const ordered = [...playlists].sort((a, b) => {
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
    `<p class="spotify-result">${esc(r.name)} → ${esc((collectionById(r.collectionId) || {}).name || r.collectionId)}: ${r.total} songs, +${r.added} new${r.removed ? `, −${r.removed} left playlist` : ''}</p>`).join('');
  return `${head}
    <p class="lib-section-sub">Map each playlist to a playlist here, then sync. Removed songs only lose playlist membership.</p>
    <div class="spotify-actions">
      <button class="accent-btn" data-action="spotify-sync" ${u.busy ? 'disabled' : ''}>${u.busy === 'sync' ? 'Syncing…' : 'Sync now'}</button>
      <button class="quiet-btn" data-action="spotify-refresh-playlists" ${u.busy ? 'disabled' : ''}>${u.busy === 'playlists' ? 'Loading…' : playlists.length ? 'Refresh playlists' : 'Load playlists'}</button>
      <button class="quiet-btn" data-action="spotify-apply-suggested">Apply suggested mappings</button>
      <button class="quiet-btn" data-action="spotify-cleanup">${u.cleanupConfirm ? 'Tap again to remove unmapped songs' : 'Clean up unmapped'}</button>
      <button class="quiet-btn" data-action="spotify-disconnect">Disconnect</button>
    </div>
    ${messages}${last}${results}
    ${playlists.length ? `<div class="spotify-playlist-list">${rows}</div>`
      : '<p class="spotify-last">No playlists loaded yet — tap Load playlists.</p>'}
  </section>`;
}

function collectionsView() {
  const total = state.songs.length;
  const standing = state.collections.filter((c) => c.kind === 'standing');
  const workouts = state.collections.filter((c) => c.kind === 'workout');
  const custom = state.collections.filter((c) => c.kind === 'custom');
  const smart = SMART_COLLECTIONS.filter((c) => c.id !== 'all');
  const all = SMART_COLLECTIONS.find((c) => c.id === 'all');
  const addForm = ui.addCollectionOpen ? `<form class="inline-form add-collection-form">
      <input class="text-input" type="text" name="name" placeholder="Playlist name"
        autocomplete="off" enterkeyhint="done" autofocus>
      <button class="accent-btn" type="submit">Create</button>
      <button class="cancel-btn" type="button" data-action="add-collection-cancel">Cancel</button>
    </form>` : '';
  return `
    <header class="lib-header">
      <p class="eyebrow">Repertoire</p>
      <h1 class="lib-title">Library</h1>
      <p class="lib-sub">${total ? plural(total) : 'Your songs live here, not in a streaming catalogue.'}</p>
    </header>
    ${ytSearchBar('', 'Search songs to add…')}
    <button class="all-songs-card" data-action="open-collection" data-id="all" style="--cat:${all.color}">
      <span class="all-songs-main">
        <span class="all-songs-name">All Songs</span>
        <span class="all-songs-sub">${total ? 'Everything in your repertoire' : 'Start with a search above'}</span>
      </span>
      <span class="all-songs-count">${total}</span>
    </button>
    <button class="week-link-card" data-action="open-week-tab">
      <span class="week-link-main">
        <span class="week-link-name">This week</span>
        <span class="week-link-sub">Set rotation, workout and jam song</span>
      </span>
      <span class="shelf-chev">›</span>
    </button>
    ${spotifySection()}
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

function songRow(song, color = '#05d9e8') {
  const chips = [
    song.tuning ? `<span class="mini-chip">${esc(song.tuning)}</span>` : '',
    song.key ? `<span class="mini-chip key-chip">${esc(song.key)}</span>` : '',
    song.earCopy === 'in-progress' ? '<span class="mini-chip ear-chip">耳コピー中</span>' : '',
    song.earCopy === 'completed' ? '<span class="mini-chip ear-chip done">耳コピー完了</span>' : '',
  ].join('');
  const initial = (song.title.trim()[0] || '♪').toUpperCase();
  const playing = ui.spotifyPlayingId === song.id;
  return `<div class="song-row-wrap">
    <div class="song-row lib-song-row" style="--cat:${color}">
      <button class="song-row-open" data-action="open-song" data-id="${song.id}">
        <span class="song-tile" aria-hidden="true">${esc(initial)}</span>
        <span class="song-row-main">
          <span class="song-row-title">${esc(song.title)}</span>
          ${song.artist ? `<span class="song-row-artist">${esc(song.artist)}</span>` : ''}
          ${chips ? `<span class="song-row-chips">${chips}</span>` : ''}
        </span>
      </button>
      ${song.spotifyId ? `<button class="spotify-play-btn${playing ? ' on' : ''}" data-action="spotify-play-toggle"
        data-id="${song.id}" aria-label="${playing ? 'Hide' : 'Play'} Spotify audio for ${esc(song.title)}">${playing ? '×' : '▶'}</button>` : ''}
    </div>
    ${playing ? spotifyEmbedHtml(song) : ''}
  </div>`;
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
    ? `<div class="song-list">${songs.map((song) => songRow(song, collection.color)).join('')}</div>`
    : `<div class="lib-empty"><p>${q ? 'No songs match that search.' : 'Nothing here yet.'}</p>
        <p class="lib-empty-sub">Search below and tap + — it lands here with audio attached.</p></div>`;

  return `
    <button class="back-btn" data-action="back-collections">‹ Library</button>
    <header class="lib-header">
      <h1 class="lib-title lib-title-collection" style="--cat:${collection.color}"><span class="shelf-dot big"></span>${esc(collection.name)}</h1>
      <p class="lib-sub">${plural(songsInCollection(collectionId).length)}</p>
    </header>
    <input class="text-input search-input" type="search" placeholder="Search songs…"
      value="${esc(ui.search)}" autocomplete="off">
    <div class="sort-row">${sortChips}</div>
    ${body}
    ${addForm || `<div class="add-row">
      <button class="note-pill-btn" data-action="search-to-add">⌕ Search to add</button>
      <button class="note-pill-btn" data-action="add-song-open">+ Song</button>
    </div>`}`;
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
    <h2 class="block-heading">Playlists</h2>
    <div class="chip-wrap">${chips}</div>
  </div>`;
}

function songView(songId, from) {
  const song = songById(songId);
  if (!song) { ui.view = { type: 'collections' }; return collectionsView(); }
  const fromName = from === 'search' ? 'Search results'
    : from && collectionById(from) ? collectionById(from).name : 'Library';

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
    ${spotifyEmbedHtml(song)}
    <div class="song-block">
      ${chipRow('耳コピー', 'set-earcopy', EAR_COPY, song.earCopy)}
    </div>
    <div class="song-block">
      <h2 class="block-heading">Details</h2>
      <div class="field-grid">
        ${fieldRow('Tuning', 'tuning', song.tuning, 'placeholder="EADGBE, Drop D…"')}
        ${fieldRow('Key', 'key', song.key, 'placeholder="B Harmonic Minor"')}
        ${fieldRow('BPM', 'bpm', song.bpm, 'placeholder="120" inputmode="numeric"')}
        ${fieldRow('Tone', 'tone', song.tone, 'placeholder="Pocket-amp patch"')}
      </div>
      ${fieldRow('Chords', 'chords', song.chords, 'placeholder="Am – F – C – G"')}
      ${fieldRow('Source', 'sourceUrl', song.sourceUrl, 'placeholder="https://…" inputmode="url"')}
      ${sourceLink}
    </div>
    <div class="song-block">
      <h2 class="block-heading">Notes</h2>
      <textarea class="song-notes" data-field="notes"
        placeholder="Chords, licks, reminders…">${esc(song.notes)}</textarea>
    </div>
    ${sectionsBlock(song)}
    ${collectionsBlock(song)}
    ${deleteBlock}`;
}

// Cross-tab entry (Notes -> song card). Back lands on All Songs.
export function openCollectionInLibrary(id) {
  ui.view = { type: 'list', collectionId: id };
  ui.search = '';
  ui.addSongOpen = false;
}

export function openSongInLibrary(id) {
  ui.view = { type: 'song', songId: id, from: 'all' };
  ui.deleteConfirm = false;
}

export function renderLibrary(root) {
  const v = ui.view;
  if (v.type === 'list') root.innerHTML = listView(v.collectionId);
  else if (v.type === 'song') root.innerHTML = songView(v.songId, v.from);
  else if (v.type === 'search') root.innerHTML = searchView();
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
    ui.view = v.from === 'search'
      ? { type: 'search', collectionId: ui.yt.collectionId }
      : { type: 'list', collectionId: v.from || 'all' };
    ui.deleteConfirm = false;
    rerender();
  } else if (action === 'search-to-add') {
    ui.yt.collectionId = v.collectionId || null;
    ui.yt.status = 'idle';
    ui.yt.query = '';
    ui.yt.results = [];
    ui.view = { type: 'search', collectionId: ui.yt.collectionId };
    rerender();
  } else if (action === 'search-back') {
    ui.view = ui.yt.collectionId
      ? { type: 'list', collectionId: ui.yt.collectionId }
      : { type: 'collections' };
    rerender();
  } else if (action === 'search-retry') {
    runYtSearch(ui.yt.query, rerender);
  } else if (action === 'search-add') {
    const song = songFromResult(el.dataset.videoId);
    if (song) {
      ui.yt.added.add(el.dataset.videoId);
      buzz(15);
      const y = window.scrollY;
      rerender();
      window.scrollTo(0, y);
    }
  } else if (action === 'search-open') {
    const song = songFromResult(el.dataset.videoId);
    if (song) {
      buzz(10);
      ui.view = { type: 'song', songId: song.id, from: 'search' };
      ui.deleteConfirm = false;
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
      ui.view = v.from === 'search'
        ? { type: 'search', collectionId: ui.yt.collectionId }
        : { type: 'list', collectionId: v.from || 'all' };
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
  if (el.classList.contains('spotify-map-select')) {
    saveMapping(el.dataset.playlist, el.value || null);
    return;
  }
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
