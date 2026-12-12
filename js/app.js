// App shell: tab bar, view switching, service worker.

import { renderToday, handleTodayAction, handleNoteSubmit, handleDayNoteSubmit } from './today.js';
import {
  renderLibrary, handleLibraryAction, handleLibrarySubmit,
  handleLibraryInput, handleLibraryChange,
} from './library.js';

const view = document.getElementById('view');
const tabs = document.querySelectorAll('.tab');
let current = 'today';

const PLACEHOLDERS = {
  practice: ['Practice', 'The player lives here — coming soon.'],
  notes: ['Notes', 'Weeks, months, and song notes — coming soon.'],
};

function render() {
  if (current === 'today') {
    renderToday(view);
  } else if (current === 'library') {
    renderLibrary(view);
  } else {
    const [title, line] = PLACEHOLDERS[current];
    view.innerHTML = `<div class="placeholder"><h1>${title}</h1><p>${line}</p></div>`;
  }
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    current = tab.dataset.tab;
    tabs.forEach((t) => t.classList.toggle('active', t === tab));
    render();
  });
});

view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  if (current === 'today') handleTodayAction(el.dataset.action, el, render);
  else if (current === 'library') handleLibraryAction(el.dataset.action, el, render);
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  if (current === 'library') {
    handleLibrarySubmit(e.target, render);
  } else if (e.target.classList.contains('day-note-form')) {
    handleDayNoteSubmit(e.target, render);
  } else if (e.target.classList.contains('note-form')) {
    handleNoteSubmit(e.target, render);
  }
});

view.addEventListener('input', (e) => {
  if (current === 'library') handleLibraryInput(e.target, render);
});

view.addEventListener('change', (e) => {
  if (current === 'library') handleLibraryChange(e.target);
});

render();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline shell is a bonus */ });
}
