// Today tab: week strip, focus hero + rotation picker, daily suggestion,
// three check-out cards. Goal 1: encourage you to play.

import {
  CATEGORIES, TRACK_COLORS, state, save, day, peekDay, dateKey,
  titleCase, categoryColor, suggestedNext, pickFocus, uncross,
  dailySuggestion, addNote, todaysNotes,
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
  noteOpen: null,   // track key with note capture open
  whatOpen: new Set(), // tracks whose "What did you do?" chips are reopened
  justPicked: null,
  justChecked: null,
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function weekStrip() {
  const now = new Date();
  if (!ui.weekOpen) {
    return `<button class="week-closed" data-action="week-toggle" aria-expanded="false">
      <span>${DAY_NAMES[now.getDay()]} ${now.getDate()}</span>
      <span class="chev">⌄</span>
    </button>`;
  }
  const sunday = new Date(now);
  sunday.setDate(now.getDate() - now.getDay());
  const cells = DAY_LETTERS.map((letter, i) => {
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + i);
    const t = peekDay(dateKey(d));
    const touched = t && (t.weekly.checked || t.jam.checked || t.freedom.checked);
    const isToday = i === now.getDay();
    return `<div class="week-cell${isToday ? ' today' : ''}">
      <span class="week-letter">${letter}</span>
      <span class="week-date">${d.getDate()}</span>
      <span class="week-dot${touched ? ' on' : ''}"></span>
    </div>`;
  }).join('');
  return `<button class="week-open" data-action="week-toggle" aria-expanded="true">${cells}</button>`;
}

function rotationPicker() {
  const suggested = suggestedNext();
  const tiles = CATEGORIES.map((cat, i) => {
    const crossed = state.crossed.includes(cat.name);
    const isFocus = state.focus === cat.name;
    const classes = ['tile'];
    if (crossed) classes.push('crossed');
    if (isFocus) classes.push('focus');
    if (ui.justPicked === cat.name) classes.push('picked');
    return `<button class="${classes.join(' ')}" data-action="tile" data-name="${cat.name}"
      style="--cat:${cat.color};--i:${i}" aria-label="${titleCase(cat.name)}${crossed ? ', crossed out, tap to uncross' : ''}">
      <span class="tile-bar"></span>
      <span class="tile-name">${titleCase(cat.name)}</span>
      ${cat.name === suggested && !crossed ? '<span class="tile-suggested">Suggested next</span>' : ''}
      ${crossed ? '<span class="tile-x" aria-hidden="true">×</span>' : ''}
      <span class="tile-check" aria-hidden="true">✓</span>
    </button>`;
  }).join('');
  return `<div class="picker">
    <div class="tiles">${tiles}</div>
    <p class="picker-hint">Tap a crossed category to uncross it.</p>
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

function card(track) {
  const today = day();
  const t = today[track];
  const focusName = state.focus ? titleCase(state.focus) : null;
  const meta = {
    weekly: { title: 'Weekly', sub: focusName || 'Pick a focus above', color: categoryColor(state.focus) },
    jam: { title: 'Jam', sub: 'Jam repertoire', color: TRACK_COLORS.jam },
    freedom: { title: 'Freedom', sub: 'Whatever inspires you', color: TRACK_COLORS.freedom },
  }[track];

  const notes = todaysNotes(track);
  const showWhat = track !== 'freedom' && t.checked &&
    ((!t.played && !t.workedOn) || ui.whatOpen.has(track));

  const whatChips = showWhat ? `<div class="what">
      <span class="what-label">What did you do?</span>
      <button class="chip${t.played ? ' on' : ''}" data-action="part" data-track="${track}" data-part="played">Played</button>
      <button class="chip${t.workedOn ? ' on' : ''}" data-action="part" data-track="${track}" data-part="workedOn">Worked on</button>
    </div>` : '';

  const noteArea = ui.noteOpen === track ? `<div class="note-area">
      ${notes.map((n) => `<p class="note-item">${esc(n.text)}</p>`).join('')}
      <form class="note-form" data-track="${track}">
        <input class="note-input" type="text" placeholder="One-line note…" autocomplete="off" enterkeyhint="done">
        <button class="note-save" type="submit">Save</button>
      </form>
    </div>` : '';

  return `<section class="card${t.checked ? ' checked' : ''}${ui.justChecked === track ? ' pop' : ''}"
      style="--card:${meta.color}">
    <div class="card-main">
      <div class="card-text">
        <h2>${meta.title}</h2>
        <p class="card-sub">${meta.sub}</p>
        <button class="card-status" data-action="status" data-track="${track}"
          ${track === 'freedom' || !t.checked ? 'disabled' : ''}>${statusLine(track, t)}${track !== 'freedom' && t.checked ? ' <span class="chev small">›</span>' : ''}</button>
      </div>
      <div class="card-actions">
        <button class="note-btn" data-action="note" data-track="${track}" aria-label="Notes for ${meta.title}">
          ✎${notes.length ? `<span class="note-badge">${notes.length}</span>` : ''}
        </button>
        <button class="circle${t.checked ? ' filled' : ''}" data-action="check" data-track="${track}"
          aria-label="${t.checked ? 'Undo check-out' : 'Check out'} ${meta.title}" aria-pressed="${t.checked}">
          <span class="circle-check">✓</span>
        </button>
      </div>
    </div>
    ${whatChips}
    ${noteArea}
  </section>`;
}

export function renderToday(root) {
  if (ui.pickerOpen === null) ui.pickerOpen = !state.focus;
  const suggestion = dailySuggestion();
  const order = [...suggestion.order, 'freedom'];
  const heroName = state.focus ? `${titleCase(state.focus)}.` : 'Pick your focus.';

  root.innerHTML = `
    ${weekStrip()}
    <button class="hero${ui.pickerOpen ? ' open' : ''}" data-action="hero"
      style="--cat:${categoryColor(state.focus)}" aria-expanded="${ui.pickerOpen}">
      <span class="hero-eyebrow">This week's focus</span>
      <span class="hero-row"><span class="hero-name">${heroName}</span><span class="chev hero-chev">⌄</span></span>
    </button>
    ${ui.pickerOpen ? rotationPicker() : ''}
    <p class="suggestion">${suggestion.text}</p>
    <div class="cards">${order.map(card).join('')}</div>
  `;

  const input = root.querySelector('.note-input');
  if (input) input.focus();
}

export function handleTodayAction(action, el, rerender) {
  const today = day();

  if (action === 'week-toggle') {
    ui.weekOpen = !ui.weekOpen;
    rerender();
  } else if (action === 'hero') {
    ui.pickerOpen = !ui.pickerOpen;
    rerender();
  } else if (action === 'tile') {
    const name = el.dataset.name;
    if (state.crossed.includes(name) && ui.justPicked !== name) {
      uncross(name);
      rerender();
      return;
    }
    buzz(20);
    pickFocus(name);
    ui.justPicked = name;
    rerender();
    setTimeout(() => {
      ui.justPicked = null;
      ui.pickerOpen = false;
      rerender();
    }, reducedMotion ? 60 : 650);
  } else if (action === 'check') {
    const track = el.dataset.track;
    const t = today[track];
    if (t.checked) {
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
  }
}

export function handleNoteSubmit(form, rerender) {
  const input = form.querySelector('.note-input');
  const text = input.value.trim();
  if (text) addNote(form.dataset.track, text);
  ui.noteOpen = null;
  rerender();
}
