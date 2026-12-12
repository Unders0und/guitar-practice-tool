// App shell: tab bar, view switching, service worker.

import { renderToday, handleTodayAction, handleNoteSubmit, handleDayNoteSubmit } from './today.js';

const view = document.getElementById('view');
const tabs = document.querySelectorAll('.tab');
let current = 'today';

const PLACEHOLDERS = {
  library: ['Library', 'Your repertoire lives here — coming next.'],
  practice: ['Practice', 'The player lives here — coming soon.'],
  notes: ['Notes', 'Weeks, months, and song notes — coming soon.'],
};

function render() {
  if (current === 'today') {
    renderToday(view);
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
  if (el && current === 'today') handleTodayAction(el.dataset.action, el, render);
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.classList.contains('day-note-form')) handleDayNoteSubmit(e.target, render);
  else if (e.target.classList.contains('note-form')) handleNoteSubmit(e.target, render);
});

render();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline shell is a bonus */ });
}
