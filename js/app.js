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

// v211: reorder the little diagrams — long-press a diagram cell
// (strip or grid), drag sideways, drop. A quick sideways swipe on
// the strip still scrolls it (manual scroll, touch-action none).
let diagDrag = null;
let diagSuppressUntil = 0;
view.addEventListener('pointerdown', (e) => {
  const cell = e.target.closest && e.target.closest('.v203-cell, .v198-all-cell');
  if (!cell || e.target.closest('.v198-voicing-nav')) return;
  const strip = cell.closest('.v203-strip');
  const container = strip || cell.closest('.v198-all');
  if (!container) return;
  const cells = [...container.querySelectorAll('.v203-cell, .v198-all-cell')];
  diagDrag = {
    cell, cells, strip, container, pointerId: e.pointerId,
    startX: e.clientX, startY: e.clientY,
    startScroll: strip ? strip.scrollLeft : 0,
    from: cells.indexOf(cell), to: cells.indexOf(cell),
    rects: cells.map((c) => { const r = c.getBoundingClientRect();
      return { left: r.left, width: r.width }; }),
    mode: 'pending', // pending -> scroll | drag
    timer: setTimeout(() => {
      if (!diagDrag || diagDrag.mode !== 'pending') return;
      diagDrag.mode = 'drag';
      cell.classList.add('v211-dragging');
      if (navigator.vibrate) navigator.vibrate(10);
      try { cell.setPointerCapture(e.pointerId); } catch { /* noop */ }
    }, 350),
  };
});
view.addEventListener('pointermove', (e) => {
  if (!diagDrag || e.pointerId !== diagDrag.pointerId) return;
  const dx = e.clientX - diagDrag.startX;
  const dy = e.clientY - diagDrag.startY;
  if (diagDrag.mode === 'pending') {
    if (Math.abs(dx) > 8 && Math.abs(dx) >= Math.abs(dy)) {
      // Quick swipe = scroll the strip, not a reorder — except in
      // NOW PLAYING (v220), where the whole card swipe navigates
      // sections; long-press drag-reorder still works there.
      clearTimeout(diagDrag.timer);
      diagDrag.mode = diagDrag.strip
        && !diagDrag.strip.closest('.current-section') ? 'scroll' : 'dead';
    } else if (Math.abs(dy) > 12) {
      clearTimeout(diagDrag.timer);
      diagDrag.mode = 'dead'; // vertical page scroll
    }
  }
  if (diagDrag.mode === 'scroll') {
    e.preventDefault();
    diagDrag.strip.scrollLeft = diagDrag.startScroll - dx;
    diagSuppressUntil = Date.now() + 400;
  } else if (diagDrag.mode === 'drag') {
    e.preventDefault();
    diagDrag.cell.style.transform = `translateX(${dx}px) scale(1.06)`;
    // Rects from drag start: live rect of the dragged cell already
    // includes its transform, which would double-count dx.
    const rects = diagDrag.rects;
    const center = rects[diagDrag.from].left + rects[diagDrag.from].width / 2 + dx;
    let to = diagDrag.from;
    rects.forEach((r, i) => {
      const c = r.left + r.width / 2;
      if (i > diagDrag.from && center > c) to = Math.max(to, i);
      if (i < diagDrag.from && center < c) to = Math.min(to, i);
    });
    diagDrag.to = to;
    diagDrag.cells.forEach((c, i) => c.classList.toggle('v211-drop', i === to && i !== diagDrag.from));
    diagSuppressUntil = Date.now() + 600;
  }
});
const endDiagDrag = (e) => {
  if (!diagDrag || (e.pointerId !== undefined && e.pointerId !== diagDrag.pointerId)) return;
  const d = diagDrag;
  diagDrag = null;
  clearTimeout(d.timer);
  d.cell.classList.remove('v211-dragging');
  d.cell.style.transform = '';
  d.cells.forEach((c) => c.classList.remove('v211-drop'));
  if (d.mode === 'drag') {
    diagSuppressUntil = Date.now() + 600;
    if (d.to !== d.from) {
      const btn = document.createElement('button');
      btn.dataset.action = 'chord-reorder';
      btn.dataset.sec = d.cell.dataset.sec;
      btn.dataset.block = d.cell.dataset.block;
      btn.dataset.from = d.from;
      btn.dataset.to = d.to;
      btn.hidden = true;
      view.appendChild(btn);
      btn.click();
      btn.remove();
    }
  }
};
view.addEventListener('pointerup', endDiagDrag);
view.addEventListener('pointercancel', endDiagDrag);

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
  // v211: click after a diagram drag/scroll is not a tap.
  if (Date.now() < diagSuppressUntil
    && e.target.closest && e.target.closest('.v203-cell, .v198-all-cell')) return;
  // v211: a chord pill is selected (single detailed diagram) —
  // tapping outside it, or on empty space in the small box, unselects
  // back to the default all-diagrams view instead of opening notes.
  // v212: never intercept taps inside the chord editor — its SVG
  // hit rects (barre № pill, dots, head) are not buttons, so the
  // unselect rule below was swallowing them (barre toggle broke).
  const selChip = view.querySelector('.v198-chip.sel:not(.v188-editor .v198-chip)');
  if (selChip && !e.target.closest('.v188-editor, .v203-chord-editor, .v198-chip, .v203-cell, .v198-all-cell, .v202-bottom, .v198-popup, .v199-layer-tab, form, input, textarea, select, a')
    && !e.target.closest('button')) {
    selChip.click();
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
    openSongSectionInLibrary(el.dataset.id, el.dataset.sec, el.dataset.layer, el.dataset.create || '');
    switchTab('library');
    window.scrollTo(0, 0);
    if (el.dataset.create === 'notes') {
      const areas = view.querySelectorAll('.v184-block-text');
      if (areas.length) areas[areas.length - 1].focus();
    }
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
  navigator.serviceWorker.register('sw.js?v=220')
    .then((reg) => reg.update())
    .catch(() => { /* offline shell is a bonus */ });
}
