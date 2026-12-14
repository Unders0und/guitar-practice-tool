// This week tab, like Guitar Space: notebook-dashboard setup.
// Focus hero big at top (tap it to open rotation tiles), then the two
// tracks as spacious panels — playlist with its tracklist showing,
// workout song picked from inside the workout playlist. Graduated songs
// and weekly notes tucked below. Once a week, calmly.

import {
  CATEGORIES, TRACK_COLORS, state, save, titleCase, categoryColor,
  pickFocus, toggleCross, suggestedNext, untilDate, dateKey,
  collectionById, songsInCollection, focusCollectionId, songById,
  workoutSong, weekSetup, setWeekSetup, addNote, deleteNote,
} from './store.js';
import { spotifyEmbedHtml } from './spotify.js';
import { renderSpotifySection, renderBulkAudioSection } from './library.js';

const buzz = (ms = 15) => { if (navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c]
));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtDay = (d) => `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const ddmm = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

const ui = {
  rotationOpen: null, // null = open until a focus is picked
  justPicked: null,
  weeklyPickerOpen: false,
  jamPickerOpen: false,
  pickerSearch: { weekly: '', jam: '' },
  weeklyListOpen: true,
  jamListOpen: true,
  notesOpen: false,
  noteEditorOpen: false,
  shelvesOpen: false,
  graduatedOpen: null,
  spotifyPlayingId: null,
};

function sundayOf(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function shelfForCategory(name) {
  const map = { REI: 'rei', 'JACK WHITE': 'jw', RHYTHM: 'rhythm', SPEED: 'speed', TAPPING: 'tapping' };
  return map[name] ? collectionById(map[name]) : null;
}

function rotationTiles() {
  const suggested = suggestedNext();
  return `<div class="tiles week-tiles">${CATEGORIES.map((cat, i) => {
    const crossed = state.crossed.includes(cat.name);
    const current = state.focus === cat.name;
    const shelf = shelfForCategory(cat.name);
    const status = current ? 'This week'
      : crossed ? 'Done this cycle'
        : cat.name === suggested ? 'Suggested next' : '';
    return `<div class="tile${crossed ? ' crossed' : ''}${current ? ' current' : ''}${ui.justPicked === cat.name ? ' picked' : ''}"
        data-action="week-pick-focus" data-name="${cat.name}" role="button"
        style="--cat:${cat.color};--i:${i}"
        aria-label="${esc(titleCase(cat.name))}${crossed ? ', done this cycle' : ''}">
      <span class="tile-name">${esc(titleCase(cat.name))}</span>
      <span class="tile-status">${esc(status)}</span>
      ${shelf ? `<span class="tile-shelf">${esc(shelf.name)} · ${songsInCollection(shelf.id).length}</span>
      <span class="tile-shelf">🎯 ${esc(shelf.name)} Workout · ${songsInCollection(`${shelf.id}-workout`).length}</span>` : ''}
      <button class="tile-x" data-action="week-uncross" data-name="${cat.name}"
        aria-label="${crossed ? 'Uncross' : 'Cross out'} ${esc(titleCase(cat.name))}">${crossed ? '+' : '×'}</button>
      ${current ? '<span class="tile-check" aria-hidden="true">✓</span>' : ''}
    </div>`;
  }).join('')}</div>`;
}

// Playlist block: shelf name, count, tracklist showing by default.
// Tapping a song opens it in Practice; the shelf name opens Library.
function playlistBlock({ title, collectionId, listOpen, toggleAction, emptyText }) {
  const collection = collectionId ? collectionById(collectionId) : null;
  if (!collection) {
    return `<div class="week-block">
      <p class="week-eyebrow">${esc(title)}</p>
      <p class="week-empty-line">${esc(emptyText)}</p>
    </div>`;
  }
  const songs = songsInCollection(collection.id);
  const rows = songs.map((song, i) => {
    const playing = ui.spotifyPlayingId === song.id;
    return `<div class="week-track-wrap">
      <div class="week-track-row static">
        <span class="week-track-num">${i + 1}</span>
        <button class="week-track-main week-track-open" data-action="practice-song" data-id="${song.id}">
          <span class="week-track-title">${esc(song.title)}</span>
          ${song.artist ? `<span class="week-track-artist">${esc(song.artist)}</span>` : ''}
        </button>
        ${song.spotifyId ? `<button class="spotify-play-btn${playing ? ' on' : ''}" data-action="week-spotify-play"
          data-id="${song.id}" aria-label="${playing ? 'Hide' : 'Play'} Spotify audio for ${esc(song.title)}">${playing ? '×' : '▶'}</button>` : ''}
        <span class="shelf-chev">›</span>
      </div>
      ${playing ? spotifyEmbedHtml(song) : ''}
    </div>`;
  }).join('');
  return `<div class="week-block">
    <div class="week-block-head">
      <p class="week-eyebrow">${esc(title)}</p>
      <button class="week-quiet-btn" data-action="open-collection-library" data-id="${collection.id}">Open playlist</button>
    </div>
    <button class="week-playlist-name" data-action="${toggleAction}" aria-expanded="${listOpen}">
      <span class="week-playlist-main">
        <span class="week-playlist-title">${esc(collection.name)}</span>
        <span class="week-playlist-sub">${songs.length} song${songs.length === 1 ? '' : 's'}${songs.length ? ` · ${listOpen ? 'hide' : 'show'} songs` : ''}</span>
      </span>
      ${songs.length ? `<span class="chev${listOpen ? ' open' : ''}">›</span>` : ''}
    </button>
    ${listOpen && songs.length ? `<div class="week-tracklist">${rows}</div>` : ''}
    ${!songs.length ? '<p class="week-empty-line">No songs here yet — add some in Library.</p>' : ''}
  </div>`;
}

// Workout song section: chosen song up front, picker tucked away once
// picked, songs picked from inside the workout playlist.
function workoutSection({ track, collectionId, picked, pickerOpen, pickAction, toggleAction, graduateAction }) {
  const shelfId = collectionId ? `${collectionId}-workout` : null;
  const shelf = shelfId ? collectionById(shelfId) : null;
  const allSongs = shelfId ? songsInCollection(shelfId) : [];
  const query = (ui.pickerSearch[track] || '').trim().toLowerCase();
  const songs = query
    ? allSongs.filter((song) => [song.title, song.artist]
      .some((f) => (f || '').toLowerCase().includes(query)))
    : allSongs;
  const label = track === 'weekly' ? 'Weekly workout song' : 'Jam workout song';
  const picker = pickerOpen ? `<div class="week-picker-box">
      <p class="week-eyebrow">From ${shelf ? esc(shelf.name) : 'the workout playlist'} · ${allSongs.length} songs</p>
      <input class="text-input search-input picker-search" type="search"
        placeholder="Search songs…" value="${esc(ui.pickerSearch[track] || '')}"
        data-picker-search="${track}" autocomplete="off">
      <div class="week-picker-list">
      ${songs.length ? songs.map((song, i) => `
        <div class="week-track-row static">
          <span class="week-track-num">${i + 1}</span>
          <span class="week-track-main">
            <span class="week-track-title">${esc(song.title)}</span>
            ${song.artist ? `<span class="week-track-artist">${esc(song.artist)}</span>` : ''}
          </span>
          <button class="week-pick-toggle${picked && picked.id === song.id ? ' picked' : ''}"
            data-action="${pickAction}" data-id="${song.id}"
            aria-label="${picked && picked.id === song.id ? 'Working on' : 'Work on'} ${esc(song.title)}">
            ${picked && picked.id === song.id ? '✓' : '🎯'}
          </button>
        </div>`).join('')
        : query ? '<p class="week-empty-line">No songs match that search.</p>'
        : `<p class="week-empty-line">No songs in ${shelf ? esc(shelf.name) : 'the workout playlist'} yet.
            <button class="week-inline-link" data-action="open-collection-library" data-id="${shelfId}">Open playlist</button>
            and add one.</p>`}
      </div>
    </div>` : '';
  return `<div class="week-block">
    <div class="week-block-head">
      <p class="week-eyebrow">${label}</p>
      <button class="week-quiet-btn" data-action="${toggleAction}" aria-expanded="${pickerOpen}">
        ${pickerOpen ? '⌃ Hide' : '+ Pick a song'}
      </button>
    </div>
    ${picked ? `<div class="week-chosen">
        <button class="week-chosen-main" data-action="practice-song" data-id="${picked.id}">
          <span class="week-chosen-title">${esc(picked.title)}</span>
          ${picked.artist ? `<span class="week-track-artist">${esc(picked.artist)}</span>` : ''}
        </button>
        <button class="week-graduate-btn" data-action="${graduateAction}" data-id="${picked.id}"
          aria-label="Graduate ${esc(picked.title)} to playable">✓ Graduate</button>
      </div>`
      : `<p class="week-empty-line">${shelf
          ? `No workout song yet — pick one from ${esc(shelf.name)} below.`
          : 'Pick a focus above and its workout playlist lands here.'}</p>`}
    ${shelf ? `<p class="week-from-line">from <button class="week-inline-link"
        data-action="open-collection-library" data-id="${shelf.id}">${esc(shelf.name)}</button></p>` : ''}
    ${picker}
  </div>`;
}

function graduatedSongs() {
  return state.songs
    .filter((s) => s.graduatedAt)
    .sort((a, b) => b.graduatedAt - a.graduatedAt);
}

function graduatedSection() {
  const items = graduatedSongs();
  if (!items.length) return '';
  const open = ui.graduatedOpen ?? items.length <= 5;
  return `<section class="week-fold" aria-label="Graduated">
    <button class="week-fold-head" data-action="week-toggle-graduated" aria-expanded="${open}">
      <span class="week-fold-title">Graduated</span>
      <span class="week-fold-sub">${items.length} song${items.length === 1 ? '' : 's'} you can play</span>
      <span class="chev${open ? ' open' : ''}">›</span>
    </button>
    ${open ? `<div class="week-grad-list">${items.map((song) => `
      <div class="week-grad-row">
        <span class="week-grad-check">✓</span>
        <button class="week-chosen-main" data-action="practice-song" data-id="${song.id}">
          <span class="week-track-title">${esc(song.title)}</span>
          <span class="week-track-artist">${[song.artist,
            `graduated ${fmtDay(new Date(song.graduatedAt))}`].filter(Boolean).join(' · ')}</span>
        </button>
        <button class="week-icon-btn" data-action="week-ungraduate" data-id="${song.id}"
          aria-label="Work on ${esc(song.title)} again">🎯</button>
        <button class="week-icon-btn" data-action="week-clear-graduated" data-id="${song.id}"
          aria-label="Remove ${esc(song.title)} from graduated">🗑</button>
      </div>`).join('')}</div>` : ''}
  </section>`;
}

function weekNotes() {
  const sun = sundayOf(new Date());
  const sat = new Date(sun); sat.setDate(sun.getDate() + 6);
  const from = dateKey(sun); const to = dateKey(sat);
  return state.notes
    .filter((n) => n.date >= from && n.date <= to)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

function notesSection() {
  const notes = weekNotes();
  const editor = ui.noteEditorOpen ? `<form class="day-note-editor week-note-form">
      <textarea class="week-note-input" placeholder="A note for this week…" aria-label="Weekly note"></textarea>
      <div class="editor-actions">
        <button class="save-note-btn" type="submit">Save note</button>
        <button class="cancel-btn" type="button" data-action="week-note-cancel">Cancel</button>
      </div>
    </form>` : `<button class="note-pill-btn" data-action="week-note-open">+ Weekly note</button>`;
  return `<section class="week-fold" aria-label="Weekly notes">
    <button class="week-fold-head" data-action="week-toggle-notes" aria-expanded="${ui.notesOpen}">
      <span class="week-fold-title">Weekly notes</span>
      <span class="week-fold-sub">${notes.length ? `${notes.length} this week` : 'None yet this week'}</span>
      <span class="chev${ui.notesOpen ? ' open' : ''}">›</span>
    </button>
    ${ui.notesOpen ? `<div class="week-notes-body">
      ${notes.map((n) => `<div class="week-note-row">
        <span class="shelf-dot" style="--cat:${n.track === 'jam' ? TRACK_COLORS.jam
          : n.track === 'freedom' ? TRACK_COLORS.freedom
            : categoryColor(n.category)}"></span>
        <span class="week-note-text"><span class="week-note-meta">${esc(fmtDay(new Date(`${n.date}T12:00:00`)))} · ${esc(n.track)}</span>
        ${esc(n.text)}</span>
        <button class="trash-btn" data-action="week-delete-note" data-id="${n.id}" aria-label="Delete note">🗑</button>
      </div>`).join('')}
      ${editor}
    </div>` : ''}
  </section>`;
}

export function renderWeek(root) {
  const focusId = focusCollectionId();
  const setup = weekSetup();
  const weeklyPicked = setup.weeklyWorkoutSongId
    ? songById(setup.weeklyWorkoutSongId) : null;
  const jamPicked = setup.jamWorkoutSongId
    ? songById(setup.jamWorkoutSongId) : null;
  const sun = sundayOf(new Date());
  const sat = new Date(sun); sat.setDate(sun.getDate() + 6);
  const rotationShown = ui.rotationOpen ?? !state.focus;
  const weeklyPickerShown = ui.weeklyPickerOpen;
  const jamPickerShown = ui.jamPickerOpen;

  const missing = [
    !state.focus ? 'a focus' : null,
    state.focus && !weeklyPicked ? 'a weekly workout song' : null,
    !jamPicked ? 'a jam workout song' : null,
  ].filter(Boolean);

  const focusName = state.focus ? titleCase(state.focus) : null;
  root.innerHTML = `
    <header class="week-hero-wrap">
      <p class="week-range-line">${fmtDay(sun)} — ${fmtDay(sat)} · until ${ddmm(sat)}</p>
      <button class="week-hero" data-action="week-toggle-rotation" aria-expanded="${rotationShown}"
        aria-label="${state.focus ? "This week's focus — tap to change it" : 'No focus picked yet — tap to pick from the rotation'}">
        <h1 class="week-hero-title">${esc(focusName || 'This week')}<span class="focus-dot"
          style="--cat:${categoryColor(state.focus)}">.</span></h1>
        <span class="week-hero-sub">
          <span>${missing.length === 0
            ? '✓ Your week is set — playlists and workout songs, both tracks.'
            : `A few decisions left: ${esc(missing.join(', '))}.`}</span>
          <span class="chev-circle"><span class="chev${rotationShown ? ' open' : ''}">⌄</span></span>
        </span>
      </button>
      ${!state.focus ? `<button class="pick-pill" data-action="week-pick-suggested"
        data-name="${suggestedNext() || 'SPEED'}">Pick ${esc(titleCase(suggestedNext() || 'SPEED'))}</button>` : ''}
      ${rotationShown ? rotationTiles() : ''}
    </header>

    <section class="week-panels" aria-label="This week's setup">
      <div class="week-panel">
        <span class="week-ghost" aria-hidden="true">${esc((focusName || 'W')[0])}</span>
        <div class="week-panel-inner">
          <p class="week-eyebrow"><span class="shelf-dot" style="--cat:${categoryColor(state.focus)}"></span> Weekly track</p>
          <h2 class="week-panel-title">${esc(focusName || 'No focus yet')}</h2>
          ${state.focus
            ? playlistBlock({
              title: 'Weekly playlist',
              collectionId: focusId,
              listOpen: ui.weeklyListOpen,
              toggleAction: 'week-toggle-weekly-list',
              emptyText: `${focusName} has no playable playlist — it lives in practice, not playlists.`,
            })
            : '<p class="week-empty-line">Pick a focus above and its playlists land here.</p>'}
          ${workoutSection({
            track: 'weekly',
            collectionId: focusId,
            picked: weeklyPicked,
            pickerOpen: weeklyPickerShown,
            pickAction: 'week-pick-weekly-workout',
            toggleAction: 'week-toggle-weekly-picker',
            graduateAction: 'week-graduate-weekly',
          })}
        </div>
      </div>

      <div class="week-panel">
        <span class="week-ghost" aria-hidden="true">J</span>
        <div class="week-panel-inner">
          <p class="week-eyebrow"><span class="shelf-dot" style="--cat:${TRACK_COLORS.jam}"></span> Jam track</p>
          <h2 class="week-panel-title">Repertoire</h2>
          ${playlistBlock({
            title: 'Jam playlist',
            collectionId: 'jam',
            listOpen: ui.jamListOpen,
            toggleAction: 'week-toggle-jam-list',
            emptyText: 'No jam playlist yet.',
          })}
          ${workoutSection({
            track: 'jam',
            collectionId: 'jam',
            picked: jamPicked,
            pickerOpen: jamPickerShown,
            pickAction: 'week-pick-jam-workout',
            toggleAction: 'week-toggle-jam-picker',
            graduateAction: 'week-graduate-jam',
          })}
        </div>
      </div>
    </section>

    ${graduatedSection()}
    ${notesSection()}

    <section class="week-fold" aria-label="Your playlists">
      <button class="week-fold-head" data-action="week-toggle-shelves" aria-expanded="${ui.shelvesOpen}">
        <span class="week-fold-title">Your playlists</span>
        <span class="week-fold-sub">${state.songs.length} songs · playable, workouts, more</span>
        <span class="chev${ui.shelvesOpen ? ' open' : ''}">›</span>
      </button>
      ${ui.shelvesOpen ? `<div class="week-notes-body">
        ${renderBulkAudioSection()}
        ${renderSpotifySection()}
        <button class="note-pill-btn" data-action="open-library-tab">Open Library</button>
      </div>` : ''}
    </section>
    <p class="week-foot">Today reads these picks. Change them here any time — no backlog, no guilt. · v32</p>`;

  if (ui.noteEditorOpen) {
    const input = root.querySelector('.week-note-input');
    if (input) input.focus();
  }
}

function graduate(songId, fromCollectionId, toCollectionId, setupKey) {
  const song = songById(songId);
  if (!song) return;
  song.collectionIds = song.collectionIds.filter((id) => id !== fromCollectionId);
  if (toCollectionId && !song.collectionIds.includes(toCollectionId)) {
    song.collectionIds.push(toCollectionId);
  }
  song.graduatedAt = Date.now();
  song.graduatedFrom = fromCollectionId;
  save();
  if (weekSetup()[setupKey] === songId) setWeekSetup({ [setupKey]: null });
  buzz(25);
}

export function handleWeekAction(action, el, rerender) {
  const focusId = focusCollectionId();
  if (action === 'week-spotify-play') {
    ui.spotifyPlayingId = ui.spotifyPlayingId === el.dataset.id ? null : el.dataset.id;
    rerender();
  } else if (action === 'week-toggle-rotation') {
    ui.rotationOpen = !(ui.rotationOpen ?? !state.focus);
    rerender();
  } else if (action === 'week-pick-focus' || action === 'week-pick-suggested') {
    if (el.dataset.name !== state.focus) {
      pickFocus(el.dataset.name);
      setWeekSetup({ weeklyWorkoutSongId: null });
      ui.justPicked = el.dataset.name;
      ui.rotationOpen = true;
      buzz(20);
      rerender();
      setTimeout(() => {
        ui.justPicked = null;
        ui.rotationOpen = false;
        rerender();
      }, 650);
    } else {
      ui.rotationOpen = false;
      rerender();
    }
  } else if (action === 'week-uncross') {
    toggleCross(el.dataset.name);
    rerender();
  } else if (action === 'week-toggle-weekly-list') {
    ui.weeklyListOpen = !ui.weeklyListOpen;
    rerender();
  } else if (action === 'week-toggle-jam-list') {
    ui.jamListOpen = !ui.jamListOpen;
    rerender();
  } else if (action === 'week-toggle-weekly-picker') {
    ui.weeklyPickerOpen = !ui.weeklyPickerOpen;
    rerender();
  } else if (action === 'week-toggle-jam-picker') {
    ui.jamPickerOpen = !ui.jamPickerOpen;
    rerender();
  } else if (action === 'week-pick-weekly-workout') {
    const current = weekSetup().weeklyWorkoutSongId;
    setWeekSetup({ weeklyWorkoutSongId: current === el.dataset.id ? null : el.dataset.id });
    if (current !== el.dataset.id) ui.weeklyPickerOpen = false;
    buzz(15);
    rerender();
  } else if (action === 'week-pick-jam-workout') {
    const current = weekSetup().jamWorkoutSongId;
    setWeekSetup({ jamWorkoutSongId: current === el.dataset.id ? null : el.dataset.id });
    if (current !== el.dataset.id) ui.jamPickerOpen = false;
    buzz(15);
    rerender();
  } else if (action === 'week-graduate-weekly') {
    graduate(el.dataset.id, focusId ? `${focusId}-workout` : null, focusId, 'weeklyWorkoutSongId');
    ui.weeklyPickerOpen = null;
    rerender();
  } else if (action === 'week-graduate-jam') {
    graduate(el.dataset.id, 'jam-workout', 'jam', 'jamWorkoutSongId');
    ui.jamPickerOpen = null;
    rerender();
  } else if (action === 'week-ungraduate') {
    const song = songById(el.dataset.id);
    if (song && song.graduatedFrom) {
      song.collectionIds = song.collectionIds.filter(
        (id) => id !== song.graduatedFrom.replace(/-workout$/, ''),
      );
      if (!song.collectionIds.includes(song.graduatedFrom)) {
        song.collectionIds.push(song.graduatedFrom);
      }
      delete song.graduatedAt;
      delete song.graduatedFrom;
      save();
      buzz(15);
    }
    rerender();
  } else if (action === 'week-clear-graduated') {
    const song = songById(el.dataset.id);
    if (song) {
      delete song.graduatedAt;
      delete song.graduatedFrom;
      save();
    }
    rerender();
  } else if (action === 'week-toggle-graduated') {
    ui.graduatedOpen = !(ui.graduatedOpen ?? graduatedSongs().length <= 5);
    rerender();
  } else if (action === 'week-toggle-notes') {
    ui.notesOpen = !ui.notesOpen;
    rerender();
  } else if (action === 'week-note-open') {
    ui.noteEditorOpen = true;
    rerender();
  } else if (action === 'week-note-cancel') {
    ui.noteEditorOpen = false;
    rerender();
  } else if (action === 'week-delete-note') {
    deleteNote(el.dataset.id);
    rerender();
  } else if (action === 'week-toggle-shelves') {
    ui.shelvesOpen = !ui.shelvesOpen;
    rerender();
  }
}

export function handleWeekSubmit(form, rerender) {
  if (!form.classList.contains('week-note-form')) return;
  const text = form.querySelector('.week-note-input').value.trim();
  if (text) addNote('weekly', text);
  ui.noteEditorOpen = false;
  buzz(15);
  rerender();
}

export function handleWeekInput(el, rerender) {
  if (!el.dataset || !el.dataset.pickerSearch) return;
  const track = el.dataset.pickerSearch;
  ui.pickerSearch[track] = el.value;
  const pos = el.selectionStart;
  rerender();
  const input = document.querySelector(`[data-picker-search="${track}"]`);
  if (input) {
    input.focus();
    input.setSelectionRange(pos, pos);
  }
}
