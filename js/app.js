// App shell: tab bar, view switching, service worker.

import { renderToday, handleTodayAction, handleNoteSubmit, handleDayNoteSubmit, resetTodayUi } from './today.js';
import {
  renderLibrary, handleLibraryAction, handleLibrarySubmit,
  handleLibraryInput, handleLibraryChange, openSongInLibrary, openSongSectionInLibrary, openCollectionInLibrary, resetLibraryHome,
} from './library.js';
import {
  renderNotes, handleNotesAction, handleNotesSubmit, handleNotesInput,
} from './notes.js';
import { renderWeek, handleWeekAction, handleWeekSubmit, handleWeekInput } from './week.js';
import { handleSpotifyCallback } from './spotify.js';
import { initPlayer, setMiniVisible, syncFromPractice } from './player.js';
import { ui as libUi } from './library-ui.js';
import {
  renderPractice, teardownPractice, loadPracticeSong, getPracticePlayback,
  handlePracticeAction, handlePracticeSubmit,
  handlePracticeInput, handlePracticeChange,
} from './practice.js';

const view = document.getElementById('view');
const tabs = document.querySelectorAll('.tab');
let current = 'today';
let practiceReturn = 'today';
let sectionNoteFromPractice = false; // v209

function render() {
  view.dataset.tab = current;
  if (current === 'today') {
    renderToday(view);
  } else if (current === 'week') {
    renderWeek(view);
  } else if (current === 'library') {
    renderLibrary(view);
  } else if (current === 'practice') {
    renderPractice(view);
    view.insertAdjacentHTML('afterbegin',
      '<button class="back-btn" data-action="practice-exit">‹ Back</button>');
  } else {
    renderNotes(view);
  }
}

function switchTab(name) {
  if (current === 'practice' && name !== 'practice') {
    const pb = getPracticePlayback();
    teardownPractice();
    setMiniVisible(true);
    if (pb.songId) syncFromPractice(pb);
  }
  if (name !== 'practice') {
    view.style.removeProperty('padding-bottom');
    view.querySelectorAll('.source-panel, .sections-overlay').forEach((n) => n.remove());
  }
  if (name === 'today') resetTodayUi();
  current = name;
  if (name === 'practice') setMiniVisible(false);
  tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  render();
  window.scrollTo(0, 0);
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    // Re-tapping Library while already in it goes back to Library home.
    if (tab.dataset.tab === 'library' && current === 'library') {
      resetLibraryHome();
      render();
      window.scrollTo(0, 0);
      return;
    }
    switchTab(tab.dataset.tab);
  });
});

let chipLongPressedAt = 0;
view.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.v198-chip')) e.preventDefault();
});
view.addEventListener('pointerdown', (e) => {
  const chip = e.target.closest('.v198-chip');
  // v201: NOW PLAYING only displays — no long-press delete there.
  if (!chip || chip.closest('.current-section')) return;
  const timer = setTimeout(() => {
    chipLongPressedAt = Date.now();
    if (!confirm(`Remove chord ${chip.textContent.trim()}?`)) return;
    const btn = document.createElement('button');
    btn.dataset.action = 'chord-chip-remove';
    btn.dataset.sec = chip.dataset.sec;
    btn.dataset.block = chip.dataset.block;
    btn.dataset.chip = chip.dataset.chip;
    btn.hidden = true;
    view.appendChild(btn);
    btn.click();
    btn.remove();
  }, 550);
  const cancel = () => clearTimeout(timer);
  chip.addEventListener('pointerup', cancel, { once: true });
  chip.addEventListener('pointerleave', cancel, { once: true });
  chip.addEventListener('pointercancel', cancel, { once: true });
});

// v209: tapping Start fret selects all, ready to type replacement.
view.addEventListener('focusin', (e) => {
  if (e.target.classList && e.target.classList.contains('v188-start-fret')) {
    setTimeout(() => { try { e.target.select(); } catch { /* noop */ } }, 0);
  }
});
view.addEventListener('click', (e) => {
  if (e.target.classList && e.target.classList.contains('v188-start-fret')) {
    e.target.select();
    return;
  }
  // v209: reordering must never open section notes / jump sections —
  // clicks landing on a drag handle are drags, not taps.
  if (e.target.closest && e.target.closest('.v186-drag-handle')) return;
  // v199: tap outside an open preview-all grid closes it.
  const openPreview = view.querySelector('.v198-preview-open');
  if (openPreview && !e.target.closest('.v198-chords')) {
    openPreview.click();
    return;
  }
  if (e.target.closest('.v198-chip') && Date.now() - chipLongPressedAt < 700) return;
  const el = e.target.closest('[data-action]');
  if (!el) return;
  if (el.dataset.action === 'card-toggle' && e.target.closest('form, input, textarea')) return;
  // Cross-module hook: Library song card -> Practice tab with song loaded.
  if (el.dataset.action === 'practice-song') {
    if (current !== 'practice') practiceReturn = current;
    loadPracticeSong(el.dataset.id);
    switchTab('practice');
    window.scrollTo(0, 0);
    return;
  }
  if (el.dataset.action === 'practice-exit') {
    switchTab(practiceReturn);
    return;
  }
  // Cross-module hook: Notes song note -> Library song card.
  if (el.dataset.action === 'open-song-library') {
    sectionNoteFromPractice = false;
    openSongInLibrary(el.dataset.id);
    switchTab('library');
    return;
  }
  // v204: NOW PLAYING box tap -> the corresponding section note
  // itself (card book page for that section), nothing more/less.
  if (el.dataset.action === 'open-section-note') {
    sectionNoteFromPractice = true;
    openSongSectionInLibrary(el.dataset.id, el.dataset.sec);
    switchTab('library');
    window.scrollTo(0, 0);
    return;
  }
  // Cross-module hooks: This week / Library <-> shelves and week setup.
  if (el.dataset.action === 'open-collection-library') {
    openCollectionInLibrary(el.dataset.id);
    switchTab('library');
    return;
  }
  if (el.dataset.action === 'open-week-tab') {
    switchTab('week');
    return;
  }
  if (el.dataset.action === 'open-library-tab') {
    switchTab('library');
    return;
  }
  // v209: closing section notes opened from Practice returns to
  // Practice where he was, not back to song notes/Library.
  if (el.dataset.action === 'book-close' && sectionNoteFromPractice) {
    sectionNoteFromPractice = false;
    libUi.bookPage = null;
    switchTab('practice');
    return;
  }
  if (current === 'today') handleTodayAction(el.dataset.action, el, render);
  else if (current === 'library') handleLibraryAction(el.dataset.action, el, render);
  else if (current === 'practice') handlePracticeAction(el.dataset.action, el);
  else if (current === 'notes') handleNotesAction(el.dataset.action, el, render);
  else if (current === 'week' && (el.dataset.action.startsWith('spotify-') || el.dataset.action.startsWith('bulk-find-') || el.dataset.action.startsWith('push-'))) {
    handleLibraryAction(el.dataset.action, el, render);
  } else if (current === 'week') handleWeekAction(el.dataset.action, el, render);
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  if (current === 'library') {
    handleLibrarySubmit(e.target, render);
  } else if (current === 'practice') {
    handlePracticeSubmit(e.target);
  } else if (current === 'notes') {
    handleNotesSubmit(e.target, render);
  } else if (current === 'week' && e.target.classList.contains('spotify-client-form')) {
    handleLibrarySubmit(e.target, render);
  } else if (current === 'week') {
    handleWeekSubmit(e.target, render);
  } else if (e.target.classList.contains('day-note-form')) {
    handleDayNoteSubmit(e.target, render);
  } else if (e.target.classList.contains('note-form')) {
    handleNoteSubmit(e.target, render);
  }
});

view.addEventListener('input', (e) => {
  if (current === 'library') handleLibraryInput(e.target, render);
  else if (current === 'practice') handlePracticeInput(e.target);
  else if (current === 'week') handleWeekInput(e.target, render);
  else if (current === 'notes') handleNotesInput(e.target, render);
});

view.addEventListener('change', (e) => {
  if (current === 'library' || current === 'week') handleLibraryChange(e.target, render);
  else if (current === 'practice') handlePracticeChange(e.target);
});

initPlayer((handoff) => {
  practiceReturn = current;
  loadPracticeSong(handoff.songId, handoff);
  switchTab('practice');
  window.scrollTo(0, 0);
});
render();

// Spotify PKCE callback: exchange code, land in Library.
handleSpotifyCallback().then((handled) => {
  if (handled) switchTab('library');
}).catch(() => {});

if ('serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js?v=210')
    .then((reg) => reg.update())
    .catch(() => { /* offline shell is a bonus */ });
}
