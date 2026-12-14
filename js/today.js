// Today tab, in Guitar Space order: week range, focus header, rotation
// picker, today heading + daily suggestion, three check-out cards,
// week strip, day notes. Goal 1: encourage you to play.

import {
  CATEGORIES, TRACK_COLORS, state, save, day, peekDay, dateKey,
  titleCase, categoryColor, suggestedNext, pickFocus, toggleCross,
  untilDate, dailySuggestion, addNote, todaysNotes, allTodaysNotes,
  deleteNote, collectionById, songsInCollection, focusCollectionId,
  workoutSong,
} from './store.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const buzz = (ms = 15) => { if (navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => s.replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// Ephemeral UI state (not persisted).
const ui = {
  weekOpen: false,
  pickerOpen: null, // null = decide from focus on first render
  noteOpen: null,   // track key with note panel open
  dayNoteOpen: false,
  whatOpen: new Set(), // tracks whose "What did you do?" chips are reopened
  justPicked: null,
  justChecked: null,
  expandedCards: new Set(),
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const fmtDay = (d) => `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const fmtDM = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

function sundayOf(now) {
  const s = new Date(now);
  s.setDate(now.getDate() - now.getDay());
  return s;
}

// 1. Week-range line.
function weekRange() {
  const sun = sundayOf(new Date());
  const sat = new Date(sun);
  sat.setDate(sun.getDate() + 6);
  return `<p class="week-range">${fmtDay(sun)} — ${fmtDay(sat)}</p>`;
}

// 2–4. Focus header: eyebrow, h1, until pill + chevron. Whole block toggles picker.
function focusHeader() {
  const chev = `<span class="chev-circle"><span class="chev">⌄</span></span>`;
  if (!state.focus) {
    const suggested = suggestedNext() || 'SPEED';
    const name = titleCase(suggested);
    return `<div class="focus-header${ui.pickerOpen ? ' open' : ''}" data-action="hero"
        role="button" aria-expanded="${ui.pickerOpen}" aria-label="Pick this week's focus">
      <p class="eyebrow">This week's focus</p>
      <h1>No focus picked yet</h1>
      <p class="focus-sub">The rotation suggests ${name} next — tap to pick anything
        from the rotation. This setup will run until ${fmtDM(untilDate())}.</p>
      <div class="focus-row">
        <button class="pick-pill" data-action="pick-suggested" data-name="${suggested}">Pick ${name}</button>
        ${chev}
      </div>
    </div>`;
  }
  const color = categoryColor(state.focus);
  return `<div class="focus-header${ui.pickerOpen ? ' open' : ''}" data-action="hero"
      role="button" aria-expanded="${ui.pickerOpen}" aria-label="Change this week's focus"
      style="--cat:${color}">
    <p class="eyebrow">This week's focus</p>
    <h1>${titleCase(state.focus)}<span class="focus-dot">.</span></h1>
    <div class="focus-row">
      <span class="until-pill">until ${fmtDM(untilDate())}</span>
      ${chev}
    </div>
  </div>`;
}

// 5. Rotation panel.
function rotationPicker() {
  const suggested = suggestedNext();
  const tiles = CATEGORIES.map((cat, i) => {
    const crossed = state.crossed.includes(cat.name);
    const isFocus = state.focus === cat.name;
    let status = '';
    if (isFocus) status = 'This week';
    else if (cat.name === suggested && !crossed) status = 'Suggested next';
    else if (crossed) status = 'Done this cycle';
    const classes = ['tile'];
    if (crossed) classes.push('crossed');
    if (isFocus) classes.push('current');
    if (ui.justPicked === cat.name) classes.push('picked');
    return `<div class="${classes.join(' ')}" data-action="tile" data-name="${cat.name}"
      role="button" style="--cat:${cat.color};--i:${i}"
      aria-label="${titleCase(cat.name)}${crossed ? ', done this cycle' : ''}">
      <span class="tile-name">${titleCase(cat.name)}</span>
      <span class="tile-status${status === 'Suggested next' ? ' suggested' : ''}">${status}</span>
      <button class="tile-x" data-action="cross" data-name="${cat.name}"
        aria-label="${crossed ? 'Uncross' : 'Cross out'} ${titleCase(cat.name)}">${crossed ? '+' : '×'}</button>
      ${isFocus ? '<span class="tile-check" aria-hidden="true">✓</span>' : ''}
    </div>`;
  }).join('');
  return `<div class="picker">
    <p class="picker-hint">Tap a category to make it this week's focus. The × crosses it out —
      tap again to uncross. When all eight are crossed, the cycle starts over.</p>
    <div class="tiles">${tiles}</div>
  </div>`;
}

function statusLine(track, t) {
  if (!t.checked) return 'Not yet today';
  if (track === 'freedom') return 'Touched today';
  if (t.played && t.workedOn) return 'Played + worked on today';
  if (t.played) return 'Played today';
  if (t.workedOn) return 'Worked on today';
  return 'Checked out today';
}

function playlistLink(collectionId, fallback) {
  if (!collectionId || !collectionById(collectionId)) {
    return { label: fallback, action: null, id: null };
  }
  const collection = collectionById(collectionId);
  const n = songsInCollection(collectionId).length;
  return {
    label: `${collection.name} · ${n} song${n === 1 ? '' : 's'}`,
    action: 'open-collection-library',
    id: collectionId,
  };
}

// The workout song itself is a link: tap it, land in Practice with it loaded.
// No workout song yet -> the line links to This week, where you pick one.
function workingOnLink(collectionId) {
  const song = workoutSong(collectionId);
  if (song) {
    return { label: `Working on: ${song.title}`, action: 'practice-song', id: song.id };
  }
  return { label: 'Working on: pick a song in This week', action: 'open-week-tab', id: null };
}

function trackMeta(track) {
  const focusName = state.focus ? titleCase(state.focus) : null;
  const focusCollection = focusCollectionId();
  return {
    weekly: {
      label: focusName ? `Weekly · ${focusName}` : 'Weekly',
      links: [
        playlistLink(focusCollection, 'No playlist linked yet'),
        workingOnLink(focusCollection),
      ],
      color: categoryColor(state.focus),
    },
    jam: {
      label: 'Jam',
      links: [
        playlistLink('jam', 'No jam playlist linked yet'),
        workingOnLink('jam'),
      ],
      color: TRACK_COLORS.jam,
    },
    freedom: {
      label: 'Freedom',
      links: [{ label: 'Whatever inspires you', action: null, id: null }],
      color: TRACK_COLORS.freedom,
    },
  }[track];
}

function noteTag(note) {
  if (note.track === 'weekly') {
    return {
      label: note.category ? `Weekly · ${titleCase(note.category)}` : 'Weekly',
      color: categoryColor(note.category),
    };
  }
  if (note.track === 'jam') return { label: 'Jam', color: TRACK_COLORS.jam };
  if (note.track === 'freedom') return { label: 'Freedom', color: TRACK_COLORS.freedom };
  return { label: 'Today', color: 'var(--accent)' };
}

// 7. One check-out card.
function card(track) {
  const t = day()[track];
  const meta = trackMeta(track);
  const notes = todaysNotes(track);
  const answered = track !== 'freedom' && t.checked && (t.played || t.workedOn);
  const showWhat = track !== 'freedom' && t.checked && (!answered || ui.whatOpen.has(track));

  const notePanel = ui.noteOpen === track ? `<div class="note-area">
      ${notes.map((n) => `<div class="note-item">
        <span class="tag-dot"></span>
        <span class="note-text">${esc(n.text)}</span>
        <button class="trash-btn" data-action="delete-note" data-id="${n.id}" aria-label="Delete note">🗑</button>
      </div>`).join('')}
      <form class="note-form" data-track="${track}">
        <input class="note-input" type="text" placeholder="One line about ${esc(meta.label)} today…"
          autocomplete="off" enterkeyhint="done">
        <button class="note-save" type="submit">Save</button>
      </form>
    </div>` : '';

  const whatChips = showWhat ? `<div class="what">
      <span class="what-label">What did you do?</span>
      <button class="chip${t.played ? ' on' : ''}" data-action="part" data-track="${track}" data-part="played">Played</button>
      <button class="chip${t.workedOn ? ' on' : ''}" data-action="part" data-track="${track}" data-part="workedOn">Worked on</button>
    </div>` : '';

  const expanded = ui.expandedCards.has(track);
  return `<section class="card${t.checked ? ' checked' : ''}${showWhat ? ' dim' : ''}${ui.justChecked === track ? ' pop' : ''}${expanded ? ' expanded' : ''}"
      style="--card:${meta.color}" data-action="card-toggle" data-track="${track}">
    <div class="card-main">
      <span class="card-dot" aria-hidden="true"></span>
      <div class="card-text">
        <h3 class="card-label">${meta.label}</h3>
        ${meta.links.map((link) => (link.action && expanded
          ? `<button class="card-line card-link" data-action="${link.action}"${link.id ? ` data-id="${link.id}"` : ''}>${esc(link.label)} <span class="card-link-chev">›</span></button>`
          : `<p class="card-line">${esc(link.label)}</p>`)).join('')}
        <button class="card-status" data-action="status" data-track="${track}"
          ${answered ? '' : 'disabled'}>${statusLine(track, t)}${answered ? ' <span class="chev small">›</span>' : ''}</button>
      </div>
      <button class="note-btn${t.checked || notes.length ? ' tinted' : ''}" data-action="note"
        data-track="${track}" aria-label="Notes for ${meta.label}">
        ✎${notes.length ? `<span class="note-badge">${notes.length}</span>` : ''}
      </button>
      <button class="circle${t.checked ? ' filled' : ''}" data-action="check" data-track="${track}"
        aria-label="${t.checked ? 'Undo check-out' : 'Check out'} ${meta.label}" aria-pressed="${t.checked}">
        <span class="circle-check">✓</span>
      </button>
    </div>
    ${notePanel}
    ${whatChips}
  </section>`;
}

// 8. Week strip below the cards.
function weekDots(d) {
  const t = peekDay(dateKey(d));
  const on = (track) => (t && t[track].checked ? ` on-${track}` : '');
  return `<span class="week-dots">
    <span class="week-dot${on('weekly')}"></span>
    <span class="week-dot${on('jam')}"></span>
    <span class="week-dot${on('freedom')}"></span>
  </span>`;
}

function weekStrip() {
  const now = new Date();
  if (!ui.weekOpen) {
    return `<div class="week-strip">
      <button class="week-cell week-closed" data-action="week-toggle" aria-expanded="false">
        <span class="week-dayname">${DAY_NAMES[now.getDay()]}</span>
        <span class="week-date">${now.getDate()}</span>
        ${weekDots(now)}
      </button>
    </div>`;
  }
  const sunday = sundayOf(now);
  const cells = DAY_LETTERS.map((letter, i) => {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + i);
    const isToday = i === now.getDay();
    const future = i > now.getDay();
    const inner = `<span class="week-letter">${letter}</span>
      <span class="week-date">${d.getDate()}</span>
      ${weekDots(d)}`;
    return isToday
      ? `<button class="week-cell today" data-action="week-toggle" aria-expanded="true">${inner}</button>`
      : `<div class="week-cell${future ? ' future' : ''}">${inner}</div>`;
  }).join('');
  return `<div class="week-strip"><div class="week-open">${cells}</div></div>`;
}

// 9. Day-note block.
function dayNotes() {
  const notes = allTodaysNotes();
  const cards = notes.map((n) => {
    const tag = noteTag(n);
    return `<div class="day-note-card" style="--card:${tag.color}">
      <p class="day-note-text">${esc(n.text)}</p>
      <div class="day-note-meta">
        <span class="tag-dot"></span><span>${tag.label}</span>
        <button class="trash-btn" data-action="delete-note" data-id="${n.id}" aria-label="Delete note">🗑</button>
      </div>
    </div>`;
  }).join('');

  const editor = ui.dayNoteOpen ? `<form class="day-note-editor day-note-form">
      <textarea class="day-note-input" placeholder="Anything worth remembering about today's practice…"></textarea>
      <div class="editor-actions">
        <button class="save-note-btn" type="submit">Save note</button>
        <button class="cancel-btn" type="button" data-action="day-note-cancel">Cancel</button>
      </div>
    </form>` : `<button class="note-pill-btn" data-action="day-note-open">
      ${notes.length ? 'Add another note' : 'Note for today'}</button>`;

  return `<div class="day-notes">${cards}${editor}</div>`;
}

export function renderToday(root) {
  if (ui.pickerOpen === null) ui.pickerOpen = !state.focus;
  const suggestion = dailySuggestion();
  const order = [...suggestion.order, 'freedom'];
  const suggestionHtml = suggestion.text.startsWith('Daily suggestion: ')
    ? `<strong>Daily suggestion:</strong> ${esc(suggestion.text.slice('Daily suggestion: '.length))}`
    : esc(suggestion.text);

  root.innerHTML = `
    ${weekRange()}
    ${focusHeader()}
    ${ui.pickerOpen ? rotationPicker() : ''}
    <h2 class="today-heading">Today — ${fmtDay(new Date())}</h2>
    <p class="suggestion">${suggestionHtml}</p>
    <div class="cards">${order.map(card).join('')}</div>
    ${weekStrip()}
    ${dayNotes()}
  `;

  const input = root.querySelector('.note-input, .day-note-input');
  if (input) input.focus();
}

function pick(name, rerender) {
  buzz(20);
  pickFocus(name);
  ui.justPicked = name;
  rerender();
  setTimeout(() => {
    ui.justPicked = null;
    ui.pickerOpen = false;
    rerender();
  }, reducedMotion ? 60 : 650);
}

export function handleTodayAction(action, el, rerender) {
  const today = day();

  if (action === 'card-toggle') {
    const track = el.dataset.track;
    if (ui.expandedCards.has(track)) ui.expandedCards.delete(track);
    else ui.expandedCards.add(track);
    rerender();
  } else if (action === 'week-toggle') {
    ui.weekOpen = !ui.weekOpen;
    rerender();
  } else if (action === 'hero') {
    ui.pickerOpen = !ui.pickerOpen;
    rerender();
  } else if (action === 'pick-suggested' || action === 'tile') {
    pick(el.dataset.name, rerender);
  } else if (action === 'cross') {
    toggleCross(el.dataset.name);
    rerender();
  } else if (action === 'check') {
    const track = el.dataset.track;
    const t = today[track];
    const answered = track !== 'freedom' && (t.played || t.workedOn);
    if (t.checked && answered && !ui.whatOpen.has(track)) {
      // Reopen so the other option can be checked too; dim until chosen.
      ui.whatOpen.add(track);
      buzz(10);
    } else if (t.checked) {
      today[track] = track === 'freedom'
        ? { checked: false }
        : { checked: false, played: false, workedOn: false };
      ui.whatOpen.delete(track);
    } else {
      t.checked = true;
      buzz(20);
      ui.justChecked = track;
      setTimeout(() => { ui.justChecked = null; }, reducedMotion ? 60 : 500);
    }
    save();
    rerender();
  } else if (action === 'part') {
    const { track, part } = el.dataset;
    today[track][part] = !today[track][part];
    ui.whatOpen.delete(track); // picker hides once picked; status tap reopens
    buzz(10);
    save();
    rerender();
  } else if (action === 'status') {
    const track = el.dataset.track;
    if (ui.whatOpen.has(track)) ui.whatOpen.delete(track);
    else ui.whatOpen.add(track);
    rerender();
  } else if (action === 'note') {
    const track = el.dataset.track;
    ui.noteOpen = ui.noteOpen === track ? null : track;
    rerender();
  } else if (action === 'delete-note') {
    deleteNote(el.dataset.id);
    rerender();
  } else if (action === 'day-note-open') {
    ui.dayNoteOpen = true;
    rerender();
  } else if (action === 'day-note-cancel') {
    ui.dayNoteOpen = false;
    rerender();
  }
}

export function handleNoteSubmit(form, rerender) {
  const input = form.querySelector('.note-input');
  const text = input.value.trim();
  if (text) addNote(form.dataset.track, text);
  ui.noteOpen = null;
  rerender();
}

export function handleDayNoteSubmit(form, rerender) {
  const input = form.querySelector('.day-note-input');
  const text = input.value.trim();
  if (text) addNote('day', text);
  ui.dayNoteOpen = false;
  rerender();
}
