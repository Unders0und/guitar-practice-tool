// This week tab: set yourself up for the week, once, calmly.
// Rotation pick, weekly playlist + workout song, jam song + jam workout.
// Today reads these picks; nothing here is a daily obligation.

import {
  CATEGORIES, TRACK_COLORS, state, titleCase, categoryColor,
  pickFocus, toggleCross, suggestedNext, untilDate,
  collectionById, songsInCollection, focusCollectionId,
  workoutSong, jamSong, weekSetup, setWeekSetup, updateSong,
} from './store.js';

const buzz = (ms = 15) => { if (navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c]
));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;

function rotationTiles() {
  const suggested = suggestedNext();
  return `<div class="tiles week-tiles">${CATEGORIES.map((cat, i) => {
    const crossed = state.crossed.includes(cat.name);
    const current = state.focus === cat.name;
    const status = current ? 'This week'
      : crossed ? 'Done'
        : cat.name === suggested ? 'Suggested next' : '';
    return `<div class="tile${crossed ? ' crossed' : ''}${current ? ' current' : ''}"
        data-action="week-pick-focus" data-name="${cat.name}" role="button"
        style="--cat:${cat.color};--i:${i}"
        aria-label="${esc(titleCase(cat.name))}${crossed ? ', done this cycle' : ''}">
      <span class="tile-name">${esc(titleCase(cat.name))}</span>
      <span class="tile-status">${esc(status)}</span>
      <button class="tile-x" data-action="week-uncross" data-name="${cat.name}"
        aria-label="${crossed ? 'Uncross' : 'Cross out'} ${esc(titleCase(cat.name))}">${crossed ? '+' : '×'}</button>
      ${current ? '<span class="tile-check" aria-hidden="true">✓</span>' : ''}
    </div>`;
  }).join('')}</div>`;
}

function shelfLine(collectionId, emptyText) {
  const collection = collectionId ? collectionById(collectionId) : null;
  if (!collection) return `<p class="week-empty">${esc(emptyText)}</p>`;
  const n = songsInCollection(collection.id).length;
  return `<button class="shelf-row week-shelf" data-action="open-collection-library"
      data-id="${collection.id}" style="--cat:${collection.color}">
    <span class="shelf-dot"></span>
    <span class="shelf-row-name">${esc(collection.name)}</span>
    <span class="shelf-row-count">${n} song${n === 1 ? '' : 's'}</span>
    <span class="shelf-chev">›</span>
  </button>`;
}

// Selectable song rows for a pick (workout song, jam song…).
function songPicker({ collectionId, pickedId, action, emptyText }) {
  const songs = collectionId ? songsInCollection(collectionId) : [];
  if (!songs.length) {
    return `<div class="week-picker-empty">
      <p>${esc(emptyText)}</p>
      ${collectionId ? `<button class="note-pill-btn" data-action="open-collection-library"
        data-id="${collectionId}">Open shelf</button>` : ''}
    </div>`;
  }
  return `<div class="week-picker">${songs.map((song) => `
    <button class="week-pick-row${song.id === pickedId ? ' picked' : ''}"
        data-action="${action}" data-id="${song.id}" aria-pressed="${song.id === pickedId}">
      <span class="week-pick-dot">${song.id === pickedId ? '✓' : ''}</span>
      <span class="week-pick-main">
        <span class="week-pick-title">${esc(song.title)}</span>
        ${song.artist ? `<span class="week-pick-artist">${esc(song.artist)}</span>` : ''}
      </span>
      <span class="status-pill status-${song.status}">${esc(song.status)}</span>
    </button>`).join('')}</div>`;
}

export function renderWeek(root) {
  const focusId = focusCollectionId();
  const setup = weekSetup();
  const weeklyWorkout = workoutSong(focusId);
  const jamWorkout = workoutSong('jam');
  const jam = jamSong();
  const until = untilDate();

  const summaryBits = [
    state.focus ? titleCase(state.focus) : 'No rotation picked',
    weeklyWorkout ? `workout: ${weeklyWorkout.title}` : null,
    jam ? `jam: ${jam.title}` : null,
  ].filter(Boolean).join(' · ');

  root.innerHTML = `
    <header class="lib-header">
      <p class="eyebrow">Set yourself up</p>
      <h1 class="lib-title">This week</h1>
      <p class="lib-sub">${state.focus
        ? `${esc(titleCase(state.focus))} until Sat ${fmt(until)}`
        : 'Pick a rotation, a workout, a jam song. Once.'}</p>
    </header>
    <div class="week-summary" style="--card:${categoryColor(state.focus)}">
      <span class="shelf-dot" style="--cat:${categoryColor(state.focus)}"></span>
      <span>${esc(summaryBits)}</span>
    </div>

    <section class="lib-section">
      <h2 class="lib-section-title">Rotation</h2>
      <p class="lib-section-sub">One focus for the week. Crossed ones are done this cycle.</p>
      ${rotationTiles()}
    </section>

    <section class="lib-section">
      <h2 class="lib-section-title">Weekly track</h2>
      <p class="lib-section-sub">Playable shelf for ${state.focus ? esc(titleCase(state.focus)) : 'your focus'}.</p>
      <div class="shelf-list">${shelfLine(focusId,
        state.focus
          ? `${titleCase(state.focus)} has no playable shelf yet — it lives in practice, not playlists.`
          : 'Pick a rotation above and its shelf appears here.')}</div>
      <h3 class="week-subhead">Workout song</h3>
      ${songPicker({
        collectionId: focusId ? `${focusId}-workout` : null,
        pickedId: weeklyWorkout ? weeklyWorkout.id : null,
        action: 'week-pick-weekly-workout',
        emptyText: focusId
          ? 'No workout songs yet. Add one to the workout shelf and it can graduate to playable.'
          : 'Pick a rotation first.',
      })}
    </section>

    <section class="lib-section">
      <h2 class="lib-section-title">Jam track</h2>
      <p class="lib-section-sub">One song to learn this week, plus its workout.</p>
      <div class="shelf-list">${shelfLine('jam', 'No jam shelf yet.')}</div>
      <h3 class="week-subhead">Jam song</h3>
      ${songPicker({
        collectionId: 'jam',
        pickedId: jam ? jam.id : (setup.jamSongId || null),
        action: 'week-pick-jam-song',
        emptyText: 'No jam songs yet. Add one in Library and pick it here.',
      })}
      <h3 class="week-subhead">Jam workout song</h3>
      ${songPicker({
        collectionId: 'jam-workout',
        pickedId: jamWorkout ? jamWorkout.id : null,
        action: 'week-pick-jam-workout',
        emptyText: 'No jam workout songs yet.',
      })}
    </section>
    <p class="week-foot">Today reads these picks. Change them here any time — no backlog, no guilt.</p>`;
}

export function handleWeekAction(action, el, rerender) {
  if (action === 'week-pick-focus') {
    if (el.dataset.name !== state.focus) {
      pickFocus(el.dataset.name);
      // A new focus means a new workout shelf; drop the old pick.
      setWeekSetup({ weeklyWorkoutSongId: null });
      buzz(20);
    }
    rerender();
  } else if (action === 'week-uncross') {
    toggleCross(el.dataset.name);
    rerender();
  } else if (action === 'week-pick-weekly-workout') {
    setWeekSetup({ weeklyWorkoutSongId: el.dataset.id });
    updateSong(el.dataset.id, { status: 'learning' });
    buzz(15);
    rerender();
  } else if (action === 'week-pick-jam-song') {
    setWeekSetup({ jamSongId: el.dataset.id });
    buzz(15);
    rerender();
  } else if (action === 'week-pick-jam-workout') {
    setWeekSetup({ jamWorkoutSongId: el.dataset.id });
    updateSong(el.dataset.id, { status: 'learning' });
    buzz(15);
    rerender();
  }
}
