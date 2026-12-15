// Practice tab (goal 3: make it easy to practice).
// The player: waveform, Set A / Set B loop, speed control, sections
// as named loop regions. Audio per song: local file (IndexedDB),
// direct URL stream, or YouTube embed fallback.

import { state, save, uid, songById, updateSong } from './store.js';
import { putAudio, getAudio, deleteAudio } from './audio-store.js';
import { searchSongs, formatDuration, scoreSongMatch } from './search.js';
import { stepQueue } from './player.js';

const buzz = (ms = 15) => { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// --- Pure helpers (unit-tested in Node) ---

// "1:23" -> 83, "01:02:03" -> 3723, "83" -> 83, "1:23.5" -> 83.5, junk -> null
export function parseTime(str) {
  if (typeof str === 'number') return Number.isFinite(str) && str >= 0 ? str : null;
  const s = String(str ?? '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const parts = s.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((p) => /^\d+(\.\d+)?$/.test(p.trim()))) return null;
  const nums = parts.map((p) => parseFloat(p));
  if (nums.slice(1).some((n) => n >= 60)) return null;
  return nums.reduce((acc, n) => acc * 60 + n, 0);
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec == null || sec < 0) return '--:--';
  const total = Math.floor(sec);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

export function youtubeIdFromUrl(url) {
  const s = String(url ?? '').trim();
  if (!s) return null;
  const m = s.match(
    /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/,
  );
  return m ? m[1] : null;
}

// Setting A at/after B (or B at/before A) swaps, preserving the region.
export function applySetA(practice, t) {
  const p = { ...practice };
  if (p.b != null && t >= p.b) { p.a = p.b; p.b = t; } else { p.a = t; }
  return p;
}

export function applySetB(practice, t) {
  const p = { ...practice };
  if (p.a != null && t <= p.a) { p.b = p.a; p.a = t; } else { p.b = t; }
  return p;
}

// Returns the time to loop back to, or null. Only A set: loop at track end.
export function loopBackTarget(t, practice, duration) {
  if (!practice.loop || practice.a == null) return null;
  const end = practice.b != null ? practice.b : duration;
  if (!end || !Number.isFinite(end)) return null;
  return t >= end - 0.03 ? practice.a : null;
}

const YT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
export function snapRate(rate, allowed = YT_RATES) {
  return allowed.reduce((best, r) => (
    Math.abs(r - rate) < Math.abs(best - rate) ? r : best
  ), allowed[0]);
}

export function defaultPractice() {
  return { a: null, b: null, speed: 1, loop: false };
}

export function defaultAudio() {
  return { kind: null, url: null, youtubeId: null, fileName: null, backingId: null, coverId: null, active: 'original' };
}

// --- Player state (module-level; survives re-renders, not tab switches) ---

const ui = {
  search: '',
  pickerOpen: false,
  attachOpen: false,
  addSectionOpen: false,
  sectionsOpen: false,
  sectionsFull: false,
  sourceOpen: false,
  videoSmall: false,
  practicePage: 0,
  currentSectionId: null,
  error: '',
  finder: { status: 'idle', results: [], songId: null },
  autoTried: new Set(),
  backingSearch: false,
  backing: { status: 'idle', results: [], songId: null },
  original: { status: 'idle', results: [], songId: null },
  cover: { status: 'idle', results: [], songId: null },
};

const player = {
  root: null,
  songId: null,
  kind: null, // 'file' | 'url' | 'youtube' | null
  audio: null, // HTMLAudioElement for file/url
  objectUrl: null,
  peaks: null,
  duration: 0,
  playing: false,
  scrubbing: false,
  scrubTime: null,
  rafId: null,
  yt: null,
  ytReady: false,
  missingFile: false,
};

function currentSong() {
  return player.songId ? songById(player.songId) : null;
}

function practiceOf(song) {
  return { ...defaultPractice(), ...(song.practice || {}) };
}

function persistPractice(song, practice) {
  updateSong(song.id, { practice });
}

function getTime() {
  if (player.seekTarget != null && Date.now() - player.seekAt < 1200) return player.seekTarget;
  if (player.scrubbing && player.scrubTime != null) return player.scrubTime;
  if (player.kind === 'youtube') {
    return player.ytReady && player.yt.getCurrentTime ? player.yt.getCurrentTime() || 0 : 0;
  }
  return player.audio ? player.audio.currentTime || 0 : 0;
}

function getDuration() {
  if (player.kind === 'youtube') {
    return player.ytReady && player.yt.getDuration ? player.yt.getDuration() || 0 : player.duration;
  }
  if (player.audio && Number.isFinite(player.audio.duration)) return player.audio.duration;
  return player.duration || 0;
}

function seek(t) {
  const dur = getDuration();
  const target = Math.max(0, dur ? Math.min(t, dur) : t);
  player.seekTarget = target;
  player.seekAt = Date.now();
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.seekTo) player.yt.seekTo(target, true);
  } else if (player.audio) {
    player.audio.currentTime = target;
  }
  syncUI();
}

function play() {
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.playVideo) player.yt.playVideo();
  } else if (player.audio) {
    player.audio.play().catch(() => { /* autoplay policy; user can tap again */ });
  }
}

function pause() {
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.pauseVideo) player.yt.pauseVideo();
  } else if (player.audio) {
    player.audio.pause();
  }
}

function applySpeed(song) {
  const { speed } = practiceOf(song);
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.setPlaybackRate) {
      player.yt.setPlaybackRate(Math.round(speed * 20) / 20);
    }
  } else if (player.audio) {
    player.audio.playbackRate = speed;
    player.audio.preservesPitch = true;
    player.audio.webkitPreservesPitch = true;
  }
}

function effectiveSpeed(song) {
  const { speed } = practiceOf(song);
  return Math.round(speed * 20) / 20;
}

// --- Loading / teardown ---

export function teardownPractice() {
  pause();
  player.playing = false;
  if (player.rafId) cancelAnimationFrame(player.rafId);
  player.rafId = null;
  if (player.yt && player.yt.destroy) { try { player.yt.destroy(); } catch { /* already gone */ } }
  player.yt = null;
  player.ytReady = false;
  if (player.objectUrl) URL.revokeObjectURL(player.objectUrl);
  player.objectUrl = null;
  if (player.audio) { player.audio.removeAttribute('src'); player.audio.load(); }
  player.peaks = null;
  player.duration = 0;
  player.missingFile = false;
  player.root = null;
}

export function loadPracticeSong(songId, handoff = {}) {
  player.handoff = handoff;
  player.playing = !!handoff.playing;
  state.lastPracticeSongId = songId;
  save();
  ui.pickerOpen = false;
  ui.attachOpen = false;
  ui.addSectionOpen = false;
  ui.error = '';
  ui.finder = { status: 'idle', results: [], songId: null };
  // Full setup happens in renderPractice -> setupPlayer.
  player.songId = songId;
  player.needsSetup = true;
  const song = songById(songId);
  if (song) {
    const p = practiceOf(song);
    if (p.a != null || p.b != null || p.loop) {
      persistPractice(song, { ...p, a: null, b: null, loop: false });
    }
  }
  if (song && !(song.audio && song.audio.kind) && !ui.autoTried.has(songId)) {
    ui.autoTried.add(songId);
    ui.finder = { status: 'loading', results: [], songId };
    searchSongs([song.artist, song.title].filter(Boolean).join(' '))
      .then(({ results }) => {
        const ranked = [...results].sort(
          (a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a),
        );
        const best = ranked[0];
        if (best && scoreSongMatch(song, best) > 0) {
          attachAudio(song, {
            kind: 'youtube', url: null, youtubeId: best.videoId, fileName: null,
          });
          if (!song.sourceUrl) {
            updateSong(song.id, { sourceUrl: `https://www.youtube.com/watch?v=${best.videoId}` });
          }
        } else {
          ui.finder = { status: 'done', results: ranked, songId };
          if (player.root && player.songId === songId) renderPractice(player.root);
        }
      })
      .catch(() => {
        ui.finder = { status: 'error', results: [], songId };
        if (player.root && player.songId === songId) renderPractice(player.root);
      });
  }
}

async function decodePeaks(arrayBuffer) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const buffer = await ctx.decodeAudioData(arrayBuffer);
    const data = buffer.getChannelData(0);
    const buckets = 240;
    const per = Math.max(1, Math.floor(data.length / buckets));
    const peaks = [];
    for (let i = 0; i < buckets; i++) {
      let max = 0;
      const start = i * per;
      for (let j = start; j < Math.min(start + per, data.length); j += 16) {
        const v = Math.abs(data[j]);
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    const top = Math.max(...peaks, 0.01);
    return { peaks: peaks.map((p) => p / top), duration: buffer.duration };
  } catch {
    return null;
  } finally {
    ctx.close().catch(() => {});
  }
}

let ytApiPromise = null;
function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(); };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    });
  }
  return ytApiPromise;
}

async function setupPlayer(song) {
  // Clean previous source but keep root/song.
  const root = player.root;
  teardownPractice();
  player.root = root;
  player.songId = song.id;
  player.needsSetup = false;
  const audio = { ...defaultAudio(), ...(song.audio || {}) };
  player.kind = audio.kind;
  if (!audio.kind) { startLoop(); syncUI(); return; }

  if (audio.kind === 'youtube') {
    await loadYouTubeApi();
    if (player.songId !== song.id || !player.root) return;
    const mount = player.root.querySelector('#yt-mount');
    if (!mount) return;
    player.yt = new window.YT.Player(mount, {
      videoId: (audio.active === 'backing' && audio.backingId) ? audio.backingId
        : (audio.active === 'cover' && audio.coverId) ? audio.coverId : audio.youtubeId,
      playerVars: { rel: 0, playsinline: 1 },
      events: {
        onReady: () => {
          player.ytReady = true;
          player.duration = player.yt.getDuration() || 0;
          applySpeed(song);
          const h = player.handoff || {};
          if (h.time > 1) player.yt.seekTo(h.time, true);
          if (h.playing) player.yt.playVideo();
          player.handoff = {};
          syncUI();
        },
        onStateChange: (e) => {
          const S = window.YT.PlayerState;
          player.playing = e.data === S.PLAYING;
          if (e.data === S.ENDED) {
            const p = practiceOf(song);
            if (p.loop && p.a != null) { seek(p.a); play(); }
          }
          syncUI();
        },
      },
    });
    startLoop();
    return;
  }

  // file / url via <audio>
  if (!player.audio) {
    player.audio = new Audio();
    player.audio.preload = 'metadata';
    player.audio.addEventListener('loadedmetadata', () => {
      player.duration = player.audio.duration || player.duration;
      syncUI();
    });
    player.audio.addEventListener('play', () => { player.playing = true; syncUI(); });
    player.audio.addEventListener('pause', () => { player.playing = false; syncUI(); });
    player.audio.addEventListener('ended', () => {
      const s = currentSong();
      if (!s) return;
      const p = practiceOf(s);
      if (p.loop && p.a != null) { seek(p.a); play(); }
      else { player.playing = false; syncUI(); }
    });
  }

  if (audio.kind === 'file') {
    let blob = null;
    try { blob = await getAudio(song.id); } catch { blob = null; }
    if (player.songId !== song.id) return;
    if (!blob) {
      player.missingFile = true;
      ui.attachOpen = true;
      if (player.root) renderPractice(player.root);
      return;
    }
    player.objectUrl = URL.createObjectURL(blob);
    player.audio.src = player.objectUrl;
    blob.arrayBuffer().then(decodePeaks).then((res) => {
      if (res && player.songId === song.id) {
        player.peaks = res.peaks;
        player.duration = res.duration || player.duration;
        drawWave();
        syncUI();
      }
    });
  } else if (audio.kind === 'url') {
    player.audio.src = audio.url;
    // Waveform if the host allows CORS; silently absent otherwise.
    fetch(audio.url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('fetch failed'))))
      .then(decodePeaks)
      .then((res) => {
        if (res && player.songId === song.id) {
          player.peaks = res.peaks;
          player.duration = res.duration || player.duration;
          drawWave();
          syncUI();
        }
      })
      .catch(() => { /* progress bar fallback */ });
  }
  applySpeed(song);
  startLoop();
  syncUI();
}

// rAF engine: smooth playhead + A/B loop enforcement (audio + YouTube).
function startLoop() {
  if (typeof requestAnimationFrame === 'undefined') return;
  if (player.rafId) cancelAnimationFrame(player.rafId);
  const tick = () => {
    player.rafId = requestAnimationFrame(tick);
    const song = currentSong();
    if (!song || !player.root) return;
    if (player.playing && !player.scrubbing) {
      const target = loopBackTarget(getTime(), practiceOf(song), getDuration());
      if (target != null) seek(target);
    }
    if (player.playing || player.scrubbing) syncTimeUI();
  };
  player.rafId = requestAnimationFrame(tick);
}

// --- Rendering ---

function pickerListHtml() {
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

function currentSection(song) {
  const t = getTime();
  return song.sections.find((sec) => {
    const start = parseTime(sec.start);
    const end = parseTime(sec.end);
    return start != null && t >= start && (end == null || t < end);
  }) || null;
}

function sectionsOverlayHtml(song) {
  const p = practiceOf(song);
  const cur = currentSection(song);
  return ui.sectionsOpen ? `<div class="sections-overlay${ui.sectionsFull ? ' full' : ''}"><div class="sections-overlay-head"><span>sections</span><span class="sections-head-actions"><button class="sections-toggle" data-action="practice-sections-full">${ui.sectionsFull ? '⤡' : '⤢'}</button><button class="sections-toggle" data-action="practice-sections-toggle">✕</button></span></div><div class="sections-list">
      ${song.sections.map((sec) => `<button class="section-play${cur && sec.id === cur.id ? ' active' : ''}"
          data-action="practice-section" data-id="${sec.id}">
        <span class="section-play-name">${sec.parentId ? '↳ ' : ''}${esc(sec.name || 'Section')}</span>
        <span class="section-play-time">${esc(sec.start || '--:--')} – ${esc(sec.end || '--:--')}</span>
        <span class="section-play-icon">↻</span></button>`).join('')
        || '<p class="empty-line small">No sections yet — set A/B, then save it as a section.</p>'}
      ${ui.addSectionOpen
        ? `<form class="attach-form practice-add-section-form">
            <input class="text-input" type="text" name="name" placeholder="Section name (riff, solo…)"
              autocomplete="off" autofocus>
            <button class="accent-btn" type="submit">Save</button>
            <button class="cancel-btn" type="button" data-action="practice-add-section-cancel">Cancel</button>
          </form>`
        : ''}
    </div></div>` : '';
}

function sectionsHtml(song) {
  const p = practiceOf(song);
  // Migrate legacy global chords into the first section once.
  if (song.chords && song.sections.length && !song.sections[0].chords) {
    song.sections[0].chords = song.chords;
    updateSong(song.id, { sections: song.sections, chords: '' });
  }
  const cur = currentSection(song);
  const curHtml = cur ? `<div class="current-section">
      <div class="current-section-head">
        <span class="current-section-name">${esc(cur.name || 'Section')} ♪</span>
        <span class="current-section-time">${esc(cur.start || '--:--')} – ${esc(cur.end || '--:--')} ↻</span>
      </div>
      <input class="section-chords" type="text" data-section-field="chords" data-id="${cur.id}"
        value="${esc(cur.chords || '')}" placeholder="Chords: Am – F – C – G" autocomplete="off">
      <textarea class="section-note" data-section-field="note" data-id="${cur.id}"
        placeholder="Section notes…">${esc(cur.note || '')}</textarea>
    </div>`
    : '<p class="empty-line small">No section at this point in the song.</p>';
  return `<div class="practice-sections">
    <div class="sections-head">
      <span class="field-label">Now playing</span>
      <button class="sections-toggle source-label" data-action="practice-source-toggle">${({original:'Original',backing:'🎸 Backing',cover:'Cover + tabs'})[(song.audio||{}).active||'original']} ${ui.sourceOpen ? '▴' : '›'}</button>
    </div>
    ${ui.sourceOpen ? `<div class="source-panel">${sourceRowHtml(song)}</div>` : ''}
    ${curHtml}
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
    song.tuning ? `<span class="mini-chip">${esc(song.tuning)}</span>` : '',
    song.key ? `<span class="mini-chip key-chip">${esc(song.key)}</span>` : '',
    song.bpm ? `<span class="mini-chip">${esc(song.bpm)} BPM</span>` : '',
  ].join('');
  const speed = effectiveSpeed(song);
  return `
    <div class="practice-head">
      <div class="practice-head-title">${esc(song.title)}</div>
      <div class="practice-head-sub">${esc(song.artist || '')}${chips ? ` <span class="practice-head-chips">${chips}</span>` : ''}</div>
    </div>
    ${audio.kind === 'youtube' ? `<div class="yt-wrap${ui.videoSmall ? ' small' : ''}"><div id="yt-mount"></div>
      <button class="video-size-btn" data-action="practice-video-size">${ui.videoSmall ? '⤢ Big' : '⤡ Small'}</button></div>` : ''}
    ${audio.kind ? sectionsOverlayHtml(song) : ''}
    <div class="practice-pager">
      <div class="practice-pages" style="transform: translateX(-${(ui.practicePage || 0) * 100}%)">
        <div class="practice-page">${audio.kind ? sectionsHtml(song) : ''}</div>
        <div class="practice-page">
    <div class="practice-notes">
      <div class="practice-notes-head"><span class="field-label">Notes</span></div>
      <textarea class="song-notes practice-notes-area" data-practice-field="notes"
        placeholder="Licks, reminders, what to work on…">${esc(song.notes || '')}</textarea>
      <div class="practice-notes-actions">
        ${(song.notes || '').match(/\b\d+:\d{2}\b/g)?.slice(0, 8).map((t) =>
          `<button class="chip small" data-action="practice-note-seek" data-time="${t}">${t}</button>`).join('') || ''}
      </div>
    </div>
        </div>
      </div>
      <div class="pager-dots">
        <button class="pager-dot${!ui.practicePage ? ' on' : ''}" data-action="practice-page" data-page="0" aria-label="Section page"></button>
        <button class="pager-dot${ui.practicePage ? ' on' : ''}" data-action="practice-page" data-page="1" aria-label="Notes page"></button>
      </div>
    </div>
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

// --- UI sync (partial updates; never full re-render while playing) ---

function el(sel) {
  return player.root ? player.root.querySelector(sel) : null;
}

function syncTimeUI() {
  const t = getTime();
  const dur = getDuration();
  const cur = el('.time-current');
  if (cur) cur.textContent = formatTime(t);
  const songNow = currentSong();
  if (songNow && songNow.sections && songNow.sections.length) {
    const cur = currentSection(songNow);
    const curId = cur ? cur.id : null;
    const typing = document.activeElement
      && document.activeElement.dataset
      && document.activeElement.dataset.sectionField;
    if (curId !== ui.currentSectionId && !typing) {
      ui.currentSectionId = curId;
      refreshSections(songNow);
    }
  }
  const stampEl = el('.note-stamp-time');
  if (stampEl) stampEl.textContent = formatTime(t);
  const durEl = el('.time-duration');
  if (durEl) durEl.textContent = dur ? formatTime(dur) : '--:--';
  drawWave();
  const fill = el('.progress-fill');
  if (fill && dur) fill.style.width = `${Math.min(100, (t / dur) * 100)}%`;
  const head = el('.playhead');
  if (head && dur) head.style.left = `${Math.min(100, (t / dur) * 100)}%`;
}

function syncUI() {
  const song = currentSong();
  if (!song || !player.root) return;
  const p = practiceOf(song);
  const playBtn = el('.play-btn');
  if (playBtn) {
    playBtn.textContent = player.playing ? '❚❚' : '▶';
    playBtn.classList.toggle('playing', player.playing);
  }
  const ab = el('.time-ab');
  if (ab) {
    ab.textContent = `${p.a != null ? `A ${formatTime(p.a)}` : ''}${p.b != null ? ` · B ${formatTime(p.b)}` : ''}`;
  }
  const setA = el('[data-action="practice-set-a"]');
  if (setA) {
    setA.classList.toggle('set', p.a != null);
    setA.textContent = p.a != null ? `A: ${formatTime(p.a)}` : 'Set A';
  }
  const setB = el('[data-action="practice-set-b"]');
  if (setB) {
    setB.classList.toggle('set', p.b != null);
    setB.textContent = p.b != null ? `B: ${formatTime(p.b)}` : 'Set B';
  }
  const nextBtn = el('[data-action="practice-loop-end"], .queue-btn.ghost');
  if (nextBtn) {
    const show = p.loop && p.b != null;
    nextBtn.outerHTML = show
      ? '<button class="skip-btn queue-btn" data-action="practice-loop-end" aria-label="End of loop, start next section">⏭</button>'
      : '<span class="skip-btn queue-btn ghost" aria-hidden="true"></span>';
  }
  const loopBtn = el('[data-action="practice-loop"]');
  if (loopBtn) {
    loopBtn.classList.toggle('on', p.loop);
    loopBtn.setAttribute('aria-pressed', String(p.loop));
  }
  const speedVal = el('.speed-value');
  if (speedVal) speedVal.textContent = `${effectiveSpeed(song).toFixed(2)}×`;
  // Progress-bar fallback markers/region.
  const dur = getDuration();
  const region = el('.progress-region');
  if (region && dur) {
    if (p.a != null) {
      const end = p.b != null ? p.b : dur;
      region.style.left = `${(p.a / dur) * 100}%`;
      region.style.width = `${Math.max(0, ((end - p.a) / dur) * 100)}%`;
      region.hidden = false;
    } else region.hidden = true;
  }
  const mA = el('.marker-a');
  if (mA && dur) { mA.hidden = p.a == null; if (p.a != null) mA.style.left = `${(p.a / dur) * 100}%`; }
  const mB = el('.marker-b');
  if (mB && dur) { mB.hidden = p.b == null; if (p.b != null) mB.style.left = `${(p.b / dur) * 100}%`; }
  syncTimeUI();
}

function drawWave() {
  const canvas = el('.wave');
  const track = el('.progress-track');
  if (!canvas) { if (track) track.hidden = false; return; }
  const song = currentSong();
  if (!player.peaks) {
    canvas.hidden = true;
    if (track) track.hidden = false;
    return;
  }
  canvas.hidden = false;
  if (track) track.hidden = true;
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = 96;
  if (!width) return;
  if (canvas.width !== width * dpr) { canvas.width = width * dpr; canvas.height = height * dpr; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const dur = getDuration() || player.duration;
  const t = getTime();
  const p = song ? practiceOf(song) : defaultPractice();
  const x = (sec) => (dur ? (sec / dur) * width : 0);

  if (p.a != null && dur) {
    ctx.fillStyle = 'rgba(5, 217, 232, 0.13)';
    const end = p.b != null ? p.b : dur;
    ctx.fillRect(x(p.a), 0, Math.max(0, x(end) - x(p.a)), height);
  }
  const peaks = player.peaks;
  const barW = width / peaks.length;
  for (let i = 0; i < peaks.length; i++) {
    const frac = i / peaks.length;
    const played = dur && frac <= t / dur;
    ctx.fillStyle = played ? '#ff2a6d' : '#3a3a6e';
    const h = Math.max(2, peaks[i] * (height - 12));
    ctx.fillRect(i * barW, (height - h) / 2, Math.max(1, barW - 1), h);
  }
  const marker = (sec, color, label) => {
    if (sec == null || !dur) return;
    ctx.fillStyle = color;
    ctx.fillRect(x(sec) - 1, 0, 2, height);
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(label, Math.min(width - 12, x(sec) + 4), 13);
  };
  marker(p.a, '#05d9e8', 'A');
  marker(p.b, '#ff2a6d', 'B');
  if (dur) {
    ctx.fillStyle = '#f0f0ff';
    ctx.fillRect(x(t) - 1, 0, 2, height);
  }
}

function bindSeekSurface(root) {
  const surface = root.querySelector('.wave-wrap');
  if (!surface) return;
  const ratioAt = (e) => {
    const rect = surface.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };
  surface.addEventListener('pointerdown', (e) => {
    const dur = getDuration();
    if (!dur) return;
    player.scrubbing = true;
    player.scrubTime = ratioAt(e) * dur;
    surface.setPointerCapture(e.pointerId);
    syncTimeUI();
  });
  surface.addEventListener('pointermove', (e) => {
    if (!player.scrubbing) return;
    const dur = getDuration();
    if (!dur) return;
    player.scrubTime = ratioAt(e) * dur;
    if (player.kind !== 'youtube') seek(player.scrubTime);
    syncTimeUI();
  });
  const finish = (e) => {
    if (!player.scrubbing) return;
    const dur = getDuration();
    if (dur) seek(ratioAt(e) * dur);
    player.scrubbing = false;
    player.scrubTime = null;
    syncUI();
  };
  surface.addEventListener('pointerup', finish);
  surface.addEventListener('pointercancel', finish);
}

// Spacebar toggles play on desktop (not while typing).
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !player.root || !player.songId || !player.kind) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    e.preventDefault();
    if (player.playing) pause(); else play();
  });
}

// --- Handlers (delegated from app.js) ---

function rerender() {
  if (player.root) renderPractice(player.root);
}

function attachAudio(song, audio) {
  updateSong(song.id, { audio });
  ui.attachOpen = false;
  ui.error = '';
  player.missingFile = false;
  player.needsSetup = true;
  buzz(15);
  rerender();
}

export function handlePracticeAction(action, elBtn) {
  const song = currentSong();
  if (action === 'practice-pick') {
    loadPracticeSong(elBtn.dataset.id);
    buzz(10);
    rerender();
    return;
  }
  if (action === 'practice-picker-toggle') {
    ui.pickerOpen = !ui.pickerOpen;
    rerender();
    return;
  }
  if (!song) return;
  const p = practiceOf(song);

  if (action === 'practice-note-stamp') {
    const stamp = formatTime(getTime());
    const area = el('.practice-notes-area');
    const next = `${song.notes ? `${song.notes.replace(/\s+$/, '')}\n` : ''}${stamp} `;
    updateSong(song.id, { notes: next });
    if (area) { area.value = next; area.focus(); }
  } else if (action === 'practice-note-seek') {
    seek(parseTime(elBtn.dataset.time) || 0);
  } else if (action === 'practice-restart') {
    seek(p.loop && p.a != null ? p.a : 0);
    if (player.playing) play();
    syncTimeUI();
  } else if (action === 'practice-loop-end') {
    if (p.b != null) {
      seek(p.b);
      syncTimeUI();
    }
  } else if (action === 'practice-video-size') {
    ui.videoSmall = !ui.videoSmall;
    const wrap = el('.yt-wrap');
    if (wrap) wrap.classList.toggle('small', ui.videoSmall);
    elBtn.textContent = ui.videoSmall ? '⤢ Big' : '⤡ Small';
  } else if (action === 'practice-next') {
    const id = stepQueue(1);
    if (id) { loadPracticeSong(id, { playing: true }); rerender(); }
  } else if (action === 'practice-page') {
    ui.practicePage = parseInt(elBtn.dataset.page, 10) || 0;
    const pages = el('.practice-pages');
    if (pages) pages.style.transform = `translateX(-${ui.practicePage * 100}%)`;
    document.querySelectorAll('.pager-dot').forEach((d, i) =>
      d.classList.toggle('on', i === ui.practicePage));
  } else if (action === 'practice-sections-toggle') {
    ui.sectionsOpen = !ui.sectionsOpen;
    refreshSections(song);
  } else if (action === 'practice-sections-full') {
    ui.sectionsFull = !ui.sectionsFull;
    refreshSections(song);
  } else if (action === 'practice-source-toggle') {
    ui.sourceOpen = !ui.sourceOpen;
    if (ui.sourceOpen) {
      const act = (song.audio || {}).active || 'original';
      ui.sourceTab = act;
      const st = ui[act];
      if (!(st && st.songId === song.id && st.status === 'done')) {
        handlePracticeAction(
          act === 'backing' ? 'practice-source-backing'
            : act === 'cover' ? 'practice-cover-search'
            : 'practice-source-original', elBtn);
        return;
      }
    }
    refreshSections(song);
  } else if (action === 'practice-play') {
    buzz(12);
    if (player.playing) pause(); else play();
  } else if (action === 'practice-back') {
    seek(getTime() - 5);
  } else if (action === 'practice-forward') {
    seek(getTime() + 5);
  } else if (action === 'practice-set-a') {
    persistPractice(song, applySetA(p, getTime()));
    buzz(12);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-set-b') {
    persistPractice(song, applySetB(p, getTime()));
    buzz(12);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-clear-ab') {
    persistPractice(song, { ...p, a: null, b: null });
    buzz(10);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-loop') {
    persistPractice(song, { ...p, loop: !p.loop });
    buzz(12);
    syncUI();
  } else if (action === 'practice-speed-step') {
    const next = Math.min(1.5, Math.max(0.5,
      Math.round((p.speed + 0.05 * parseInt(elBtn.dataset.dir, 10)) * 20) / 20));
    persistPractice(song, { ...p, speed: next });
    const slider = el('.speed-slider');
    if (slider) slider.value = next;
    applySpeed(song);
    syncUI();
  } else if (action === 'practice-speed-chip') {
    const speed = parseFloat(elBtn.dataset.value);
    persistPractice(song, { ...p, speed });
    const slider = el('.speed-slider');
    if (slider) slider.value = speed;
    document.querySelectorAll('.speed-chips .chip').forEach((c) => {
      c.classList.toggle('on', Math.abs(parseFloat(c.dataset.value) - speed) < 0.001);
    });
    applySpeed(song);
    buzz(10);
    syncUI();
  } else if (action === 'practice-section') {
    const sec = song.sections.find((s) => s.id === elBtn.dataset.id);
    if (!sec) return;
    const start = parseTime(sec.start);
    const end = parseTime(sec.end);
    if (start == null) return;
    persistPractice(song, {
      ...p, a: start, b: end != null && end > start ? end : null, loop: true,
    });
    buzz(15);
    ui.sectionsOpen = false;
    const wasPlaying = player.playing;
    seek(start);
    if (wasPlaying) play();
    else setTimeout(() => { if (!player.playing) pause(); }, 350);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-save-section') {
    if (p.a == null || p.b == null) return;
    const parent = song.sections.find((sec) => {
      const st = parseTime(sec.start); const en = parseTime(sec.end);
      return st != null && en != null && p.a >= st && p.b <= en
        && !(Math.abs(p.a - st) < 0.5 && Math.abs(p.b - en) < 0.5);
    });
    let name;
    if (parent) {
      const siblings = song.sections.filter((sec) => sec.parentId === parent.id).length;
      name = `${parent.name}.${siblings + 1}`;
    } else {
      const top = song.sections.filter((sec) => !sec.parentId).length;
      name = String(top + 1).padStart(2, '0');
    }
    song.sections.push({
      id: uid(), name, start: formatTime(p.a), end: formatTime(p.b),
      parentId: parent ? parent.id : null,
    });
    song.sections.sort((x, y) => (parseTime(x.start) || 0) - (parseTime(y.start) || 0));
    save();
    persistPractice(song, { ...p, a: p.b, b: null });
    buzz(15);
    rerender();
  } else if (action === 'practice-add-section-open') {
    ui.addSectionOpen = true;
    ui.sectionsOpen = true;
    refreshSections(song);
    const input = el('.practice-add-section-form input');
    if (input) input.focus();
  } else if (action === 'practice-add-section-cancel') {
    ui.addSectionOpen = false;
    refreshSections(song);
  } else if (action === 'practice-attach-toggle') {
    ui.attachOpen = !ui.attachOpen;
    ui.error = '';
    rerender();
  } else if (action === 'practice-source-original') {
    const prevTab_original = ui.sourceTab; ui.sourceTab = 'original';
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (false) {
    } else if (prevTab_original === 'original' && ui.original.songId === song.id && ui.original.status === 'done') {
      ui.original = { status: 'idle', results: [], songId: null };
      rerender();
    } else if (ui.original.songId === song.id && ui.original.status === 'done') {
      rerender();
    } else {
      ui.original = { status: 'loading', results: [], songId: song.id };
      rerender();
      searchSongs([song.artist, song.title].filter(Boolean).join(' '))
        .then(({ results }) => {
          const ranked = [...results].sort(
            (a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a),
          );
          ui.original = { status: 'done', results: ranked, songId: song.id };
          rerender();
        })
        .catch(() => {
          ui.original = { status: 'error', results: [], songId: song.id };
          rerender();
        });
    }
  } else if (action === 'practice-source-backing') {
    const prevTab_backing = ui.sourceTab; ui.sourceTab = 'backing';
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (false) {
    } else if (prevTab_backing === 'backing' && ui.backing.songId === song.id && ui.backing.status === 'done') {
      ui.backing = { status: 'idle', results: [], songId: null };
      rerender();
    } else if (ui.backing.songId === song.id && ui.backing.status === 'done') {
      rerender();
    } else if (!ui.backingSearch) {
      ui.backingSearch = true;
      ui.backing = { status: 'loading', results: [], songId: song.id };
      rerender();
      searchSongs(`${[song.artist, song.title].filter(Boolean).join(' ')} guitar backing track`)
        .then(({ results }) => {
          ui.backingSearch = false;
          const ranked = [...results].sort((a, b) => {
            const bonus = (r) => (/backing track/i.test(r.title) ? 12 : 0)
              + (/no guitar|without guitar|guitarless|minus guitar/i.test(r.title) ? 8 : 0)
              + (/guitar/i.test(r.title) ? 4 : 0)
              - (/drumless|no drums|without drums|minus drums|no bass|bassless|vocalless|no vocals/i.test(r.title) ? 40 : 0);
            return (scoreSongMatch(song, b) + bonus(b)) - (scoreSongMatch(song, a) + bonus(a));
          });
          ui.backing = { status: 'done', results: ranked, songId: song.id };
          rerender();
        })
        .catch(() => {
          ui.backingSearch = false;
          ui.backing = { status: 'error', results: [], songId: song.id };
          rerender();
        });
    }
  } else if (action === 'practice-attach-original') {
    ui.sourceOpen = false; ui.sourceTab = null;
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    ui.original = { status: 'idle', results: [], songId: null };
    attachAudio(song, { ...audio, youtubeId: elBtn.dataset.id, active: 'original' });
  } else if (action === 'practice-attach-backing') {
    ui.sourceOpen = false; ui.sourceTab = null;
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    ui.backing = { status: 'idle', results: [], songId: null };
    attachAudio(song, { ...audio, backingId: elBtn.dataset.id, active: 'backing' });
  } else if (action === 'practice-backing-refind') {
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    updateSong(song.id, { audio: { ...audio, backingId: null, coverId: null, active: 'original' } });
    handlePracticeAction('practice-source-backing', elBtn);
  } else if (action === 'practice-cover-search') {
    const prevTab_cover = ui.sourceTab; ui.sourceTab = 'cover';
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (prevTab_cover === 'cover' && ui.cover.songId === song.id && ui.cover.status === 'done') {
      ui.cover = { status: 'idle', results: [], songId: null };
      rerender();
      return;
    }
    if (ui.cover.songId === song.id && ui.cover.status === 'done') { rerender(); return; }
    ui.cover = { status: 'loading', results: [], songId: song.id };
    rerender();
    searchSongs(`${[song.artist, song.title].filter(Boolean).join(' ')} guitar cover tab`)
      .then(({ results }) => {
        if (ui.cover.songId !== song.id) return;
        const ranked = [...results].sort((a, b) => {
          const bonus = (r) => (/\btab\b|tabs|tablature/i.test(r.title) ? 8 : 0)
            + (/cover/i.test(r.title) ? 5 : 0);
          return (scoreSongMatch(song, b) + bonus(b)) - (scoreSongMatch(song, a) + bonus(a));
        });
        ui.cover = { status: 'done', results: ranked, songId: song.id };
        rerender();
      })
      .catch(() => {
        if (ui.cover.songId !== song.id) return;
        ui.cover = { status: 'error', results: [], songId: song.id };
        rerender();
      });
  } else if (action === 'practice-attach-cover') {
    ui.sourceOpen = false; ui.sourceTab = null;
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    ui.cover = { status: 'idle', results: [], songId: null };
    attachAudio(song, { ...audio, coverId: elBtn.dataset.id, active: 'cover' });
  } else if (action === 'practice-find-audio') {
    ui.finder = { status: 'loading', results: [], songId: song.id };
    rerender();
    const query = [song.artist, song.title].filter(Boolean).join(' ');
    searchSongs(query).then(({ results }) => {
      if (ui.finder.songId !== song.id) return;
      ui.finder = {
        status: 'done', songId: song.id,
        results: [...results].sort((a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a)),
      };
      rerender();
    }).catch(() => {
      if (ui.finder.songId !== song.id) return;
      ui.finder = { status: 'error', results: [], songId: song.id };
      rerender();
    });
  } else if (action === 'practice-attach-yt') {
    attachAudio(song, { kind: 'youtube', url: null, youtubeId: elBtn.dataset.id, fileName: null });
    if (!song.sourceUrl) updateSong(song.id, { sourceUrl: `https://www.youtube.com/watch?v=${elBtn.dataset.id}` });
  } else if (action === 'practice-use-source') {
    const id = youtubeIdFromUrl(song.sourceUrl);
    if (id) attachAudio(song, { kind: 'youtube', url: null, youtubeId: id, fileName: null });
  } else if (action === 'practice-remove-audio') {
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (audio.kind === 'file') deleteAudio(song.id).catch(() => {});
    attachAudio(song, defaultAudio());
  }
}

// Sections block re-render only (keeps player/YT iframe untouched).
function refreshSections(song) {
  const block = el('.practice-sections');
  if (!block) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = sectionsHtml(song);
  block.replaceWith(tmp.firstElementChild);
  document.querySelector('.sections-overlay')?.remove();
  requestAnimationFrame(() => {
    const ov = document.querySelector('.sections-overlay');
    const dots = document.querySelector('.pager-dots');
    if (ov && dots) ov.style.setProperty('height',
      `${dots.getBoundingClientRect().top - 2}px`, 'important');
  });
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
  }
}

export function handlePracticeSubmit(form) {
  const song = currentSong();
  if (!song) return;
  if (form.classList.contains('practice-url-form')) {
    const url = form.elements.url.value.trim();
    if (!url) return;
    const ytId = youtubeIdFromUrl(url);
    if (ytId) {
      attachAudio(song, { kind: 'youtube', url: null, youtubeId: ytId, fileName: null });
    } else {
      attachAudio(song, {
        kind: 'url',
        url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
        youtubeId: null,
        fileName: null,
      });
    }
  } else if (form.classList.contains('practice-yt-form')) {
    const id = youtubeIdFromUrl(form.elements.url.value);
    if (!id) {
      ui.error = "That doesn't look like a YouTube link.";
      rerender();
      return;
    }
    attachAudio(song, { kind: 'youtube', url: null, youtubeId: id, fileName: null });
  } else if (form.classList.contains('practice-add-section-form')) {
    const p = practiceOf(song);
    if (p.a == null || p.b == null) return;
    const name = form.elements.name.value.trim() || 'Section';
    song.sections.push({
      id: uid(), name, start: formatTime(p.a), end: formatTime(p.b),
    });
    save();
    ui.addSectionOpen = false;
    buzz(15);
    refreshSections(song);
  }
}

export function getPracticePlayback() {
  return {
    songId: player.songId,
    playing: player.playing,
    time: getTime(),
  };
}

export function handlePracticeInput(target) {
  if (target.dataset && target.dataset.sectionField) {
    const song = currentSong();
    if (!song) return;
    const sec = song.sections.find((x) => x.id === target.dataset.id);
    if (sec) {
      sec[target.dataset.sectionField] = target.value;
      updateSong(song.id, { sections: song.sections });
    }
    return;
  }
  if (target.dataset && target.dataset.practiceField) {
    const song = currentSong();
    if (song) updateSong(song.id, { [target.dataset.practiceField]: target.value });
    return;
  }
  if (target.classList.contains('practice-search')) {
    ui.search = target.value;
    const list = el('.practice-picker-list');
    if (list) list.innerHTML = pickerListHtml();
  } else if (target.classList.contains('speed-slider')) {
    const song = currentSong();
    if (!song) return;
    const speed = parseFloat(target.value);
    persistPractice(song, { ...practiceOf(song), speed });
    applySpeed(song);
    const speedVal = el('.speed-value');
    if (speedVal) speedVal.textContent = `${effectiveSpeed(song).toFixed(2)}×`;
    document.querySelectorAll('.speed-chips .chip').forEach((c) => {
      c.classList.toggle('on', Math.abs(parseFloat(c.dataset.value) - speed) < 0.001);
    });
  }
}

export async function handlePracticeChange(target) {
  if (!target.classList.contains('practice-file')) return;
  const song = currentSong();
  const file = target.files && target.files[0];
  if (!song || !file) return;
  try {
    await putAudio(song.id, file);
    attachAudio(song, {
      kind: 'file', url: null, youtubeId: null, fileName: file.name,
    });
  } catch {
    ui.error = 'Could not store that file on this device.';
    rerender();
  }
}
