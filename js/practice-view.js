// Practice rendering (split from practice.js v194): picker, attach/finder,
// sections overlay + current section, source panel, player sheet, notes page.
// Registers view callbacks into practice-state hooks for the engine.

import { state, songById, updateSong, effectiveTuning, save } from './store.js';
import { formatDuration } from './search.js';
import {
  ui, player, hooks, esc, buzz, currentSong, practiceOf, persistPractice,
  defaultAudio, parseTime, formatTime, youtubeIdFromUrl,
} from './practice-state.js';
import {
  ensureBlocks, syncSecFromBlocks, sectionBlocksHtml, chordsBlock,
  sectionsProgressHtml, sectionsListHtml, sectionAtTime, effectiveEndSec,
  normalizeSmartSections, fmtClock, reorderSectionsChronological,
  timelineEntries,
} from './section-blocks.js';
import { parseChordText } from './chord-chips.js';
import { chordEditorOpen, chordEditorView } from './song-card.js';
import {
  getTime, getDuration, seek, play, pause, effectiveSpeed, setupPlayer,
  drawWave, syncUI, bindSeekSurface, el,
} from './practice-engine.js';

// --- Rendering ---

export function pickerListHtml() {
  const q = ui.search.trim().toLowerCase();
  let songs = [...state.songs].sort((a, b) => a.title.localeCompare(b.title));
  if (q) {
    songs = songs.filter((s) => [s.title, s.artist]
      .some((f) => (f || '').toLowerCase().includes(q)));
  }
  if (!songs.length) {
    return `<p class="empty-line">${q ? 'No songs match that search.' : 'No songs yet.'}</p>`;
  }
  return `<div class="song-list">${songs.map((s) => `
    <button class="song-row${s.id === player.songId ? ' current-song' : ''}"
        data-action="practice-pick" data-id="${s.id}">
      <span class="song-row-main">
        <span class="song-row-title">${esc(s.title)}</span>
        ${s.artist ? `<span class="song-row-artist">${esc(s.artist)}</span>` : ''}
        ${s.audio && s.audio.kind ? '<span class="song-row-chips"><span class="mini-chip key-chip">▶ audio</span></span>' : ''}
      </span>
    </button>`).join('')}</div>`;
}

function pickerHtml() {
  return `<div class="picker-panel">
    <input class="text-input search-input practice-search" type="search"
      placeholder="Search songs…" value="${esc(ui.search)}" autocomplete="off">
    <div class="practice-picker-list">${pickerListHtml()}</div>
  </div>`;
}


function finderHtml(song) {
  const f = ui.finder;
  if (f.songId !== song.id || f.status === 'idle') {
    return `<button class="accent-btn attach-wide" data-action="practice-find-audio">
      ▶ Find audio on YouTube</button>
      <p class="attach-hint">Searches “${esc([song.artist, song.title].filter(Boolean).join(' '))}” and ranks by artist, title and duration.</p>`;
  }
  if (f.status === 'loading') return '<p class="empty-line">Finding best match on YouTube…</p>';
  if (f.status === 'error') {
    return `<p class="attach-error">Search is down right now — the public instances aren't answering.</p>
      <button class="accent-btn attach-wide" data-action="practice-find-audio">Try again</button>`;
  }
  if (!f.results.length) return '<p class="empty-line">No matches found.</p>';
  const rows = f.results.slice(0, 6).map((r, i) => `
    <button class="finder-row${i === 0 ? ' best' : ''}" data-action="practice-attach-yt" data-id="${r.videoId}">
      ${r.thumbnail ? `<img class="yt-thumb" src="${esc(r.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="yt-thumb yt-thumb-empty">♪</span>'}
      <span class="song-row-main">
        <span class="song-row-title">${esc(r.title)}</span>
        <span class="song-row-artist">${esc([r.channel, formatDuration(r.durationSec)].filter(Boolean).join(' · '))}</span>
        ${i === 0 ? '<span class="song-row-chips"><span class="mini-chip official-chip">best match — tap to attach</span></span>' : ''}
      </span>
    </button>`).join('');
  return `<div class="finder-list">${rows}</div>`;
}

function attachHtml(song) {
  const audio = { ...defaultAudio(), ...(song.audio || {}) };
  const sourceYt = !audio.kind ? youtubeIdFromUrl(song.sourceUrl) : null;
  const current = audio.kind
    ? `<p class="attach-current">${audio.kind === 'file'
      ? `♪ ${esc(audio.fileName || 'Audio file')}`
      : audio.kind === 'youtube' ? '▶ YouTube video' : `♪ ${esc(audio.url || '')}`}
      <button class="attach-remove" data-action="practice-remove-audio">Remove</button></p>`
    : '';
  if (audio.kind && !ui.attachOpen) return '';
  return `<div class="attach-block">
    ${player.missingFile ? '<p class="attach-error">That audio file is missing on this device — attach it again.</p>' : ''}
    ${current}
    <h2 class="block-heading">${audio.kind ? 'Change audio' : 'Add audio'}</h2>
    ${sourceYt ? '<button class="accent-btn attach-wide" data-action="practice-use-source">Use source link (YouTube)</button>' : finderHtml(song)}
    <details class="attach-more">
      <summary>More ways</summary>
      <label class="quiet-btn attach-wide file-btn">Pick audio file
        <input type="file" accept="audio/*" class="practice-file" hidden>
      </label>
      <form class="attach-form practice-yt-form">
        <input class="text-input" type="url" name="url" placeholder="Paste YouTube link"
          autocomplete="off" inputmode="url">
        <button class="cancel-btn" type="submit">Attach</button>
      </form>
      <form class="attach-form practice-url-form">
        <input class="text-input" type="url" name="url" placeholder="Paste audio URL (mp3…)"
          autocomplete="off" inputmode="url">
        <button class="cancel-btn" type="submit">Attach</button>
      </form>
    </details>
    ${ui.error ? `<p class="attach-error">${esc(ui.error)}</p>` : ''}
    ${audio.kind ? '<button class="cancel-btn" data-action="practice-attach-toggle">Cancel</button>' : ''}
  </div>`;
}

export function currentSection(song) {
  return sectionAtTime(song, getTime()).sec;
}
export function currentSectionInfo(song) {
  // v219: player's real duration bounds the after-last gap.
  return sectionAtTime(song, getTime(), getDuration() || undefined);
}

function sectionsOverlayHtml(song) {
  const info = currentSectionInfo(song); const cur = info.sec;
  // v206: same sections layout as the song card (shared component);
  // row tap jumps/loops instead of opening the book page.
  // v207: full controls here too — drag reorder + delete, same as card.
  return ui.sectionsOpen ? `<div class="sections-overlay"><div class="sections-overlay-head"><span>Sections</span><span class="sections-head-actions"><button class="sections-toggle" data-action="practice-sections-toggle">✕</button></span></div>
      ${sectionsProgressHtml(song, getDuration() || undefined)}
      ${sectionsListHtml(song, { rowAction: 'practice-section', activeId: cur && cur.id, activeLoopId: info.loop && info.loop.id, controls: true,
        durationSec: getDuration() || undefined, activeGapId: info.gap && info.gap.id,
        empty: 'No sections yet — set A/B, then save it as a section.' })}
      ${ui.addSectionOpen
        ? `<form class="attach-form practice-add-section-form">
            <input class="text-input" type="text" name="name" placeholder="Section name (riff, solo…)"
              autocomplete="off" autofocus>
            <input class="text-input" type="text" name="start" placeholder="Start 0:00"
              value="${fmtClock(getTime())}" autocomplete="off" inputmode="numeric"
              aria-label="Section start">
            <button class="accent-btn" type="submit">Save</button>
            <button class="cancel-btn" type="button" data-action="practice-add-section-cancel">Cancel</button>
          </form>`
        : ''}
    </div>` : '';
}

function sectionsHtml(song) {
  const p = practiceOf(song);
  // Migrate legacy global chords into the first section's chips once.
  if (song.chords && song.sections.length && !chordsBlock(song.sections[0])) {
    const { chips, leftover } = parseChordText(song.chords);
    ensureBlocks(song.sections[0]).push({ type: 'chords', chips, leftover });
    syncSecFromBlocks(song.sections[0]);
    updateSong(song.id, { sections: song.sections, chords: '' });
  }
  const info = currentSectionInfo(song); const cur = info.sec;
  const gap = info.gap || null;
  if (cur && (cur.blocks || []).some((b) => b.type === 'chord'
    || (b.type === 'chords' && !Array.isArray(b.chips)))) {
    ensureBlocks(cur);
    syncSecFromBlocks(cur);
    updateSong(song.id, { sections: song.sections });
  }
  const layer = ['play','licks','notes','song'].includes(ui.nowLayer) ? ui.nowLayer : 'play';
  const tabs = [['play', 'Chords'], ['licks', 'Licks'],
    ['notes', 'Notes'], ['song', 'Song']].map(([k, label]) =>
    `<button class="v199-layer-tab${layer === k ? ' sel' : ''}"
      data-action="practice-layer" data-layer="${k}">${label}</button>`).join('');
  const noSec = '<p class="empty-line small">No section at this point in the song.</p>';
  // v201: NOW PLAYING only displays — no add/edit affordances here.
  // Adding/editing happens on the song card (✎ Edit song).
  const disp = { displayOnly: true, add: [] };
  let layerHtml = '';
  if (layer === 'licks') {
    layerHtml = cur ? sectionBlocksHtml(cur, { ...disp, only: ['lick'],
      empty: 'No licks yet — tap to add the first lick.' }) : noSec;
  } else if (layer === 'notes') {
    layerHtml = `${cur ? sectionBlocksHtml(cur, { ...disp, only: ['notes'],
      empty: 'No section notes yet — tap to write.' }) : noSec}
      <div class="practice-notes">
        <div class="practice-notes-head"><span class="field-label">Song notes</span></div>
        ${(song.notes || '').trim()
          ? `<p class="v201-notes-text">${esc(song.notes)}</p>`
          : '<p class="empty-line small">No song notes — add them via ✎ Edit song.</p>'}
        <div class="practice-notes-actions">
          ${(song.notes || '').match(/\b\d+:\d{2}\b/g)?.slice(0, 8).map((t) =>
            `<button class="chip small" data-action="practice-note-seek" data-time="${t}">${t}</button>`).join('') || ''}
        </div>
      </div>`;
  } else if (layer === 'song') {
    const rows = [['Key', song.key], ['BPM', song.bpm],
      ['Tuning', effectiveTuning(song)], ['Genre', song.genre], ['Tone', song.tone]]
      .filter(([, v]) => v).map(([k, v]) =>
        `<div class="v199-song-row"><span>${k}</span><span>${esc(v)}</span></div>`).join('');
    layerHtml = `${rows || '<p class="empty-line small">No song info yet — add it via ✎ Edit song.</p>'}
      <button class="v184-add-block" data-action="open-song-library" data-id="${song.id}">✎ Edit song</button>`;
  } else {
    layerHtml = cur ? sectionBlocksHtml(cur, { ...disp, only: ['chords', 'notes'],
      empty: 'No chords yet — tap to add the first chord.' }) : noSec;
  }
  // v219: in an unmapped span NOW PLAYING says so, with one-tap
  // conversion; Song layer keeps showing song info.
  if (gap && layer !== 'song') {
    layerHtml = `<div class="v219-gap-panel">
      <p class="empty-line small">Nothing mapped here yet — swipe or open sections to navigate, or make it a section for notes/chords.</p>
      <button class="v184-add-block v219-gap-make" data-action="gap-convert"
        data-id="${gap.id}" data-start="${gap.startSec}"
        data-end="${gap.endSec == null ? '' : gap.endSec}">＋ Make section ${gap.start}–${gap.end || '--:--'}</button>
    </div>`;
  }
  // v201: whole small box taps through to fullscreen section notes;
  // inner chips/buttons keep their own actions (closest data-action).
  // v202 top half: type beside the section name, e.g. "Test (chords)".
  const hasChips = cur && ensureBlocks(cur).some((b) => b.type === 'chords' && (b.chips || []).length);
  const typeLabel = { play: hasChips ? 'chords' : 'notes', licks: 'licks', notes: 'notes', song: 'song' }[layer];
  const blocks = cur ? ensureBlocks(cur) : [];
  const layerEmpty = !cur ? '' : layer === 'play'
    ? (!blocks.some((b) => b.type === 'chords' && (b.chips || []).length) ? 'chords' : '')
    : layer === 'licks'
      ? (!blocks.some((b) => b.type === 'lick') ? 'licks' : '')
      : layer === 'notes'
        ? (!blocks.some((b) => b.type === 'notes' && (b.text || '').trim()) ? 'notes' : '')
        : '';
  const curHtml = `<div class="current-section${gap ? ' v219-gap-now' : ''}" ${cur ? `data-action="open-section-note" data-id="${song.id}" data-sec="${cur.id}" data-layer="${layer}" data-create="${layerEmpty}"` : ''}
      title="${gap ? 'Swipe for previous/next section' : 'Tap to open section notes'}">
      <div class="current-section-head">
        <span class="current-section-name">${cur ? `${info.loop ? '↳ ' : ''}${esc((info.loop && info.loop.name) || cur.name || 'Section')} <span class="v202-type">(${info.upcoming ? 'upcoming' : typeLabel})</span>` : gap ? `Unmapped <span class="v202-type">(unmapped)</span>` : 'Now playing'}</span>
        <span class="current-section-time">${cur ? (info.upcoming ? `starts ${esc(cur.start)}` : `${esc((info.loop && info.loop.start) || cur.start)} – ${info.loop ? esc(info.loop.end) : fmtClock(effectiveEndSec(song, cur))} ↻`) : gap ? `${gap.start} – ${gap.end || '--:--'} ↻` : ''}</span>
      </div>
      ${layerHtml}
    </div>`;
  return `<div class="practice-sections">
    <div class="sections-head">
      <span class="field-label">Now playing</span>
      <div class="v199-layer-tabs">${tabs}</div>
      <button class="sections-toggle source-label" data-action="practice-source-toggle">${({original:'Original',backing:'Backing',cover:'Cover'})[(song.audio||{}).active||'original']} ${ui.sourceOpen ? '▴' : '›'}</button>
    </div>
    ${ui.sourceOpen ? `<div class="source-panel">${sourceRowHtml(song)}</div>` : ''}
    ${curHtml}
    ${chordEditorOpen() ? `<div class="v203-chord-editor">${chordEditorView(song)}</div>` : ''}
  </div>`;
}



function sourceRowHtml(song) {
  const audio = { ...defaultAudio(), ...(song.audio || {}) };
  if (audio.kind !== 'youtube') return '';
  const backing = audio.active === 'backing';
  const cover = ui.cover.songId === song.id ? ui.cover : { status: 'idle', results: [] };
  const coverHtml = cover.status === 'loading'
    ? '<p class="empty-line small">Searching cover + tab videos…</p>'
    : cover.status === 'error'
      ? '<p class="attach-error">Search is down right now.</p>'
      : cover.status === 'done'
        ? (cover.results.length
          ? `<div class="finder-list">${cover.results.slice(0, 6).map((r) => `
              <button class="finder-row${audio.coverId === r.videoId ? ' best' : ''}"
                data-action="practice-attach-cover" data-id="${r.videoId}">
                ${r.thumbnail ? `<img class="yt-thumb" src="${esc(r.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="yt-thumb yt-thumb-empty">♪</span>'}
                <span class="song-row-main">
                  <span class="song-row-title">${esc(r.title)}</span>
                  <span class="song-row-artist">${esc([r.channel, formatDuration(r.durationSec)].filter(Boolean).join(' · '))}</span>
                </span>
                <span class="shelf-chev">▶</span>
              </button>`).join('')}</div>`
          : '<p class="empty-line small">No cover + tab videos found.</p>')
        : '';
  const originalList = ui.original.songId === song.id ? ui.original : { status: 'idle', results: [] };
  const originalHtml = originalList.status === 'loading'
    ? '<p class="empty-line small">Searching original versions…</p>'
    : originalList.status === 'error'
      ? '<p class="attach-error">Search is down right now.</p>'
      : originalList.status === 'done'
        ? (originalList.results.length
          ? `<div class="finder-list">${originalList.results.slice(0, 6).map((r) => `
              <button class="finder-row${audio.youtubeId === r.videoId ? ' best' : ''}"
                data-action="practice-attach-original" data-id="${r.videoId}">
                ${r.thumbnail ? `<img class="yt-thumb" src="${esc(r.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="yt-thumb yt-thumb-empty">♪</span>'}
                <span class="song-row-main">
                  <span class="song-row-title">${esc(r.title)}</span>
                  <span class="song-row-artist">${esc([r.channel, formatDuration(r.durationSec)].filter(Boolean).join(' · '))}</span>
                </span>
                <span class="shelf-chev">▶</span>
              </button>`).join('')}</div>`
          : '<p class="empty-line small">No matches found.</p>')
        : '';
  const backingList = ui.backing.songId === song.id ? ui.backing : { status: 'idle', results: [] };
  const backingHtml = backingList.status === 'loading'
    ? '<p class="empty-line small">Searching guitar backing tracks…</p>'
    : backingList.status === 'error'
      ? '<p class="attach-error">Backing track search is down right now.</p>'
      : backingList.status === 'done'
        ? (backingList.results.length
          ? `<div class="finder-list">${backingList.results.slice(0, 6).map((r) => `
              <button class="finder-row${audio.backingId === r.videoId ? ' best' : ''}"
                data-action="practice-attach-backing" data-id="${r.videoId}">
                ${r.thumbnail ? `<img class="yt-thumb" src="${esc(r.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="yt-thumb yt-thumb-empty">♪</span>'}
                <span class="song-row-main">
                  <span class="song-row-title">${esc(r.title)}</span>
                  <span class="song-row-artist">${esc([r.channel, formatDuration(r.durationSec)].filter(Boolean).join(' · '))}</span>
                </span>
                <span class="shelf-chev">▶</span>
              </button>`).join('')}</div>`
          : '<p class="empty-line small">No backing tracks found.</p>')
        : '';
  return `<div class="source-row">
      <div class="source-toggle source-toggle-3" role="group" aria-label="Audio source">
        <button class="source-btn${(ui.sourceTab || audio.active) === 'original' ? ' on' : ''}" data-action="practice-source-original">Original</button>
        <button class="source-btn${(ui.sourceTab || audio.active) === 'backing' ? ' on' : ''}" data-action="practice-source-backing">🎸 Backing</button>
        <button class="source-btn${(ui.sourceTab || audio.active) === 'cover' ? ' on' : ''}" data-action="practice-cover-search">Cover + tabs</button>
      </div>
    </div>
    ${(ui.sourceTab || audio.active) === 'original' ? originalHtml : ''}${(ui.sourceTab || audio.active) === 'backing' ? backingHtml : ''}${(ui.sourceTab || audio.active) === 'cover' ? coverHtml : ''}`;
}

function playerHtml(song) {
  const p = practiceOf(song);
  const audio = { ...defaultAudio(), ...(song.audio || {}) };
  const chips = [
    `<span class="mini-chip">${esc(effectiveTuning(song))}</span>`,
    song.key ? `<span class="mini-chip key-chip">${esc(song.key)}</span>` : '',
    song.bpm ? `<span class="mini-chip">${esc(song.bpm)} BPM</span>` : '',
  ].join('');
  const speed = effectiveSpeed(song);
  return `
    <div class="practice-head">
      <div class="v199-head-row"><div class="practice-head-title">${esc(song.title)}</div>
      <button class="v199-edit-song" data-action="open-song-library" data-id="${song.id}">✎ Edit song</button></div>
      <div class="practice-head-sub">${esc(song.artist || '')}${chips ? ` <span class="practice-head-chips">${chips}</span>` : ''}</div>
    </div>
    ${audio.kind === 'youtube' ? `<div class="yt-wrap${ui.videoSmall ? ' small' : ''}"><div id="yt-mount"></div>
      <button class="video-size-btn" data-action="practice-video-size">${ui.videoSmall ? '⤢ Big' : '⤡ Small'}</button></div>` : ''}
    ${audio.kind ? sectionsOverlayHtml(song) : ''}
    ${audio.kind ? sectionsHtml(song) : ''}
    ${audio.kind ? `
    <div class="player-sheet">
    <div class="sheet-time-row"><span class="time-current">0:00</span> / <span class="time-duration">--:--</span></div>
    <div class="wave-wrap seek-wrap thin" aria-label="Seek">
      <div class="progress-track">
        <div class="progress-region"></div>
        <div class="progress-fill"></div><div class="playhead"></div>
        <div class="progress-marker marker-a" hidden>A</div>
        <div class="progress-marker marker-b" hidden>B</div>
      </div>
    </div>
    <div class="time-ab-line"><span class="time-ab">${p.a != null ? `A ${formatTime(p.a)}` : ''}${p.b != null ? ` · B ${formatTime(p.b)}` : ''}</span></div>
    <div class="loop-row">
      <button class="loop-btn loop-toggle${p.loop ? ' on' : ''}" data-action="practice-loop"
        aria-pressed="${p.loop}">↻ Loop</button>
      <button class="loop-btn chip-a${p.a != null ? ' set' : ''}" data-action="practice-set-a">${p.a != null ? `A: ${formatTime(p.a)}` : 'Set A'}</button>
      <button class="loop-btn chip-b${p.b != null ? ' set' : ''}" data-action="practice-set-b">${p.b != null ? `B: ${formatTime(p.b)}` : 'Set B'}</button>
      <button class="loop-btn" data-action="practice-clear-ab">Clear</button>
      <button class="loop-btn" data-action="practice-add-section-open">+ section</button>
      <button class="loop-btn sections-far" data-action="practice-sections-toggle">sections (${song.sections.length})</button>
    </div>
    <div class="transport compact">
      <button class="skip-btn queue-btn" data-action="practice-restart" aria-label="Restart song">⏮</button>
      <button class="skip-btn" data-action="practice-back" aria-label="Back 5 seconds">−5s</button>
      <button class="play-btn" data-action="practice-play" aria-label="Play or pause">▶</button>
      <button class="skip-btn" data-action="practice-forward" aria-label="Forward 5 seconds">+5s</button>
      ${p.loop && p.b != null ? '<button class="skip-btn queue-btn" data-action="practice-loop-end" aria-label="End of loop, start next section">⏭</button>' : '<span class="skip-btn queue-btn ghost" aria-hidden="true"></span>'}
    </div>
    <div class="speed-row">
      <span class="field-label">Speed</span>
      <button class="speed-step" data-action="practice-speed-step" data-dir="-1">−</button>
      <input class="speed-slider" type="range" min="0.5" max="1.5" step="0.05"
        value="${p.speed}" aria-label="Playback speed">
      <button class="speed-step" data-action="practice-speed-step" data-dir="1">＋</button>
      <span class="speed-value">${speed.toFixed(2)}×</span>
    </div>
    </div>` : ''}
    ${attachHtml(song)}`;
}

// v207: picker fills all the area above the player card, ending
// right at the bottom edge of the NOW PLAYING small box. Measured
// live (video size / layer change the box), scrolls inside.
export function sizeSectionsOverlay() {
  const ov = document.querySelector('.sections-overlay');
  if (!ov) return;
  const box = document.querySelector('.current-section');
  const sheet = document.querySelector('.player-sheet');
  const bottom = box ? box.getBoundingClientRect().bottom
    : sheet ? sheet.getBoundingClientRect().top : window.innerHeight;
  ov.style.setProperty('top', '0px', 'important');
  ov.style.setProperty('height', `${Math.max(0, Math.round(bottom))}px`, 'important');
}

let secDrag = null;
let secDragSuppressUntil = 0;
let swipeSuppressUntil = 0;
// v207: drag reorder in the Practice picker, same pointer mechanics
// as the song card rows.
function wirePracticeSectionDrag(root) {
  if (root.dataset.v207Wired) return;
  root.dataset.v207Wired = '1';
  window.addEventListener('resize', sizeSectionsOverlay);
  root.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest && e.target.closest('.sections-overlay .v186-drag-handle');
    if (!handle) return;
    const row = handle.closest('.v184-sec-row');
    const rows = [...root.querySelectorAll('.sections-overlay .v184-sec-row:not(.editing):not(.v213-loop-row):not(.v219-gap-row)')];
    const startIdx = rows.indexOf(row);
    if (startIdx < 0 || rows.length < 2) return;
    e.preventDefault();
    secDragSuppressUntil = Date.now() + 600;
    const rects = rows.map((r) => r.getBoundingClientRect());
    secDrag = {
      rows, startIdx, targetIdx: startIdx, startY: e.clientY,
      pointerId: e.pointerId,
      heights: rects.map((r) => r.height || 44),
      tops: rects.map((r) => r.top),
    };
    row.classList.add('dragging');
    try { handle.setPointerCapture(e.pointerId); } catch { /* noop */ }
  });
  root.addEventListener('pointermove', (e) => {
    if (!secDrag || e.pointerId !== secDrag.pointerId) return;
    e.preventDefault();
    const { rows, heights, tops, startIdx } = secDrag;
    const dy = e.clientY - secDrag.startY;
    rows[startIdx].style.transform = `translateY(${dy}px)`;
    const center = tops[startIdx] + dy + heights[startIdx] / 2;
    let target = startIdx;
    rows.forEach((r, i) => {
      if (i === startIdx) return;
      const c = tops[i] + heights[i] / 2;
      if (i > startIdx && center > c) target = Math.max(target, i);
      if (i < startIdx && center < c) target = Math.min(target, i);
    });
    secDrag.targetIdx = target;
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
    if (!secDrag || (e.pointerId !== undefined && e.pointerId !== secDrag.pointerId)) return;
    const { rows, startIdx, targetIdx } = secDrag;
    secDrag = null;
    secDragSuppressUntil = Date.now() + 600;
    rows.forEach((r) => { r.style.transform = ''; r.classList.remove('dragging'); });
    if (targetIdx === startIdx) return;
    const song = currentSong();
    if (!song) return;
    reorderSectionsChronological(song, startIdx, targetIdx);
    save();
    buzz(10);
    refreshSections(song);
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);
  // Swallow the click after a drag so the row doesn't jump/close.
  root.addEventListener('click', (e) => {
    if (Date.now() < secDragSuppressUntil
      && e.target.closest && e.target.closest('.sections-overlay .v184-sec-row')) {
      e.stopPropagation();
      e.preventDefault();
    }
    if (Date.now() < swipeSuppressUntil
      && e.target.closest && e.target.closest('.current-section')) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);
  // v219/v220: swipe NOW PLAYING left/right = next/previous
  // timeline entry, unmapped gaps included. The WHOLE card is the
  // swipe surface — chords, notes, chips, buttons included
  // (Andrew: empty-only area was too small). Taps still work:
  // navigation needs a quick horizontal move past the threshold,
  // and the click after a swipe is suppressed above. Vertical
  // moves lock out (page scroll wins, touch-action: pan-y), and a
  // first move after a long press belongs to diagram drag-reorder.
  let swipe = null;
  root.addEventListener('pointerdown', (e) => {
    const box = e.target.closest && e.target.closest('.current-section');
    if (!box || e.target.closest('input, textarea, select, [contenteditable]')) return;
    swipe = { x: e.clientX, y: e.clientY, id: e.pointerId,
      t: Date.now(), locked: null,
      diag: !!e.target.closest('.v203-cell, .v198-all-cell') };
  });
  root.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.id || swipe.locked) return;
    const dx = e.clientX - swipe.x; const dy = e.clientY - swipe.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
    if (swipe.diag && Date.now() - swipe.t > 320) { swipe = null; return; }
    if (Math.abs(dx) > Math.abs(dy) * 1.4) swipe.locked = 'h';
    else if (Math.abs(dy) > Math.abs(dx)) swipe = null; // vertical scroll
  });
  root.addEventListener('pointerup', (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x; const dy = e.clientY - swipe.y;
    const locked = swipe.locked;
    swipe = null;
    if (locked !== 'h' && Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (Math.abs(dx) < 48) return;
    const song = currentSong();
    if (!song) return;
    const entries = timelineEntries(song, getDuration() || undefined);
    if (entries.length < 2) return;
    const t = getTime();
    let idx = entries.findIndex((en) =>
      t >= en.startSec && (en.endSec == null || t < en.endSec));
    if (idx < 0) idx = entries.filter((en) => en.startSec <= t).length - 1;
    const target = entries[idx + (dx < 0 ? 1 : -1)];
    if (!target) return;
    swipeSuppressUntil = Date.now() + 600;
    const p = practiceOf(song);
    // v220: swipe preserves loop state — on stays on (new span
    // loops), off stays off (plain jump, A/B ready if toggled).
    persistPractice(song, { ...p, a: target.startSec,
      b: target.endSec != null && target.endSec > target.startSec ? target.endSec : null,
      loop: !!p.loop });
    buzz(12);
    const wasPlaying = player.playing;
    seek(target.startSec);
    if (wasPlaying) play();
    else setTimeout(() => { if (!player.playing) pause(); }, 350);
    syncUI();
    refreshSections(song);
  });
  root.addEventListener('pointercancel', () => { swipe = null; });
}

export function renderPractice(root) {
  player.root = root;
  if (!state.songs.length) {
    root.innerHTML = `<div class="placeholder">
      <h1>Practice</h1>
      <p>No songs yet — add some in the Library, then come drill them here.</p>
    </div>`;
    return;
  }
  // Restore last practiced song.
  if (!player.songId || !songById(player.songId)) {
    const last = state.lastPracticeSongId && songById(state.lastPracticeSongId);
    if (last) {
      player.songId = last.id;
      player.needsSetup = true;
    } else {
      player.songId = null;
    }
  }
  const song = currentSong();
  if (!song) {
    root.innerHTML = `<h1 class="lib-title">Practice</h1>
      <p class="lib-sub">Pick a song to drill</p>${pickerHtml()}`;
    return;
  }
  root.innerHTML = playerHtml(song);
  wirePracticeSectionDrag(root);
  sizeSectionsOverlay();
  requestAnimationFrame(sizeSectionsOverlay);
  setTimeout(sizeSectionsOverlay, 400); // video/layout settle
  const sp0 = root.querySelector('.source-panel');
  if (sp0) {
    const tg0 = root.querySelector('.current-section') || root.querySelector('.source-label');
    root.appendChild(sp0);
    if (tg0) sp0.style.top = `${tg0.getBoundingClientRect().top}px`;
  }
  requestAnimationFrame(() => {
    const sheet = root.querySelector('.player-sheet');
    if (sheet) root.style.setProperty('padding-bottom', `${sheet.offsetHeight + 66}px`, 'important');
  });
  bindSeekSurface(root);
  const pager = root.querySelector('.practice-pager');
  if (pager) {
    let startX = null;
    pager.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
    pager.addEventListener('touchend', (e) => {
      if (startX == null) return;
      const dx = e.changedTouches[0].clientX - startX;
      startX = null;
      if (Math.abs(dx) < 48) return;
      const target = dx < 0 ? 1 : 0;
      if (target === ui.practicePage) return;
      ui.practicePage = target;
      const pages = root.querySelector('.practice-pages');
      if (pages) pages.style.transform = `translateX(-${target * 100}%)`;
      root.querySelectorAll('.pager-dot').forEach((d, i) =>
        d.classList.toggle('on', i === target));
    }, { passive: true });
  }
  if (player.needsSetup) {
    setupPlayer(song);
  } else {
    // Re-render of the same song: YT iframe was recreated, rebuild it.
    if (player.kind === 'youtube') { player.needsSetup = true; setupPlayer(song); }
    else { drawWave(); syncUI(); }
  }
}

// Sections block re-render only (keeps player/YT iframe untouched).
export function refreshSections(song) {
  const far = document.querySelector('.sections-far');
  if (far) far.textContent = `sections (${song.sections.length})`;
  const block = el('.practice-sections');
  if (!block) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = sectionsHtml(song);
  block.replaceWith(tmp.firstElementChild);
  document.querySelector('.sections-overlay')?.remove();
  const sp = document.querySelector('.source-panel');
  if (sp && !ui.sourceOpen) sp.remove();
  else if (sp) {
    const tg = document.querySelector('.current-section') || document.querySelector('.source-label');
    document.getElementById('view').appendChild(sp);
    if (tg) sp.style.top = `${tg.getBoundingClientRect().top}px`;
  }
  if (ui.sectionsOpen) {
    const holder = document.createElement('div');
    holder.innerHTML = sectionsOverlayHtml(song);
    if (holder.firstElementChild) document.getElementById('view').appendChild(holder.firstElementChild);
    sizeSectionsOverlay();
    requestAnimationFrame(sizeSectionsOverlay);
    setTimeout(sizeSectionsOverlay, 400);
  }
}

hooks.renderPractice = renderPractice;
hooks.refreshSections = refreshSections;
hooks.currentSection = currentSection;
hooks.currentSectionInfo = currentSectionInfo;
