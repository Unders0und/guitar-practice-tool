// Global mini-player: tap a song loads it paused; Play all plays the queue.
// Full-length YouTube only — no previews anywhere in the app.
import { songById, updateSong } from './store.js';
import { searchSongs, scoreSongMatch } from './search.js';

const esc = (s) => String(s ?? '').replace(/[&<>\"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const queue = { ids: [], index: -1 };
let yt = null;
let ytReady = false;
let loadedVid = null;
let pendingVid = null;
let playing = false;
let wantPlay = false;
let pendingSeek = null;
let onExpand = null;
let bar = null;
let watchdog = null;
let advancedForVid = null;
let lastTime = -1;
let stallTicks = 0;

function current() {
  return queue.index >= 0 ? songById(queue.ids[queue.index]) : null;
}

function videoIdFor(song) {
  const a = song.audio || {};
  if (a.active === 'backing' && a.backingId) return a.backingId;
  if (a.active === 'cover' && a.coverId) return a.coverId;
  return a.youtubeId || null;
}

function ensureBar() {
  if (bar) return bar;
  bar = document.createElement('div');
  bar.id = 'mini-player';
  bar.className = 'mini-player hidden';
  bar.innerHTML = `
    <div id="mini-yt" class="mini-yt"></div>
    <button class="mini-play" data-mini="toggle" aria-label="Play or pause">▶</button>
    <button class="mini-meta" data-mini="expand">
      <span class="mini-title"></span>
      <span class="mini-artist"></span>
    </button>
    <button class="mini-btn" data-mini="prev" aria-label="Previous song">⏮</button>
    <button class="mini-btn" data-mini="next" aria-label="Next song">⏭</button>
    <button class="mini-btn mini-close" data-mini="close" aria-label="Close player">×</button>`;
  document.body.appendChild(bar);
  bar.addEventListener('click', (e) => {
    const el = e.target.closest('[data-mini]');
    if (!el) return;
    const action = el.dataset.mini;
    if (action === 'toggle') togglePlay();
    else if (action === 'next') step(1, true);
    else if (action === 'prev') step(-1, true);
    else if (action === 'close') closePlayer();
    else if (action === 'expand' && onExpand && current()) {
      const state = getPlaybackState();
      pausePlayer();
      onExpand(state);
    }
  });
  return bar;
}

function renderBar() {
  ensureBar();
  const song = current();
  bar.classList.toggle('hidden', !song);
  document.body.classList.toggle('has-mini-player', !!song);
  if (!song) return;
  bar.querySelector('.mini-title').textContent = song.title;
  bar.querySelector('.mini-artist').textContent =
    `${song.artist || ''}${playing ? '' : ' · loaded'}`;
  bar.querySelector('.mini-play').textContent = playing ? '⏸' : '▶';
}

let apiPromise = null;
function loadApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(); };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    });
  }
  return apiPromise;
}

function advanceFromEnd() {
  if (advancedForVid === loadedVid) return;
  advancedForVid = loadedVid;
  step(1, true);
}

// YouTube sometimes never fires ENDED (video sits frozen ~1s before the
// end, state PAUSED/BUFFERING), which dead-ends Play all. Watchdog:
// while a queue song should be playing, advance when time reaches the
// end OR stalls near the end.
function startWatchdog() {
  if (watchdog) return;
  watchdog = setInterval(() => {
    if (!yt || !ytReady || !current() || !wantPlay) return;
    if (!yt.getDuration || !yt.getCurrentTime) return;
    const dur = yt.getDuration() || 0;
    const t = yt.getCurrentTime() || 0;
    if (!dur || t <= 0) return;
    if (t >= dur - 0.35) { advanceFromEnd(); return; }
    if (t > dur - 2.5 && Math.abs(t - lastTime) < 0.05) {
      stallTicks += 1;
      if (stallTicks >= 4) { stallTicks = 0; advanceFromEnd(); return; }
    } else stallTicks = 0;
    lastTime = t;
  }, 500);
}

async function ensurePlayer(videoId) {
  await loadApi();
  if (yt && ytReady) {
    loadedVid = videoId;
    advancedForVid = null;
    if (wantPlay) yt.loadVideoById(videoId);
    else yt.cueVideoById(videoId);
    return;
  }
  if (yt) {
    // Player exists but is not ready: creating a second YT.Player on the
    // same element breaks loading. Remember the wanted video instead;
    // onReady below loads it.
    pendingVid = videoId;
    return;
  }
  loadedVid = videoId;
  const createdVid = videoId;
  yt = new window.YT.Player('mini-yt', {
    height: '32', width: '56', videoId,
    playerVars: { playsinline: 1, rel: 0 },
    events: {
      onReady: () => {
        ytReady = true;
        const target = pendingVid;
        pendingVid = null;
        if (target && target !== createdVid && current()) {
          loadedVid = target;
          if (wantPlay) yt.loadVideoById(target);
          else yt.cueVideoById(target);
        } else if (wantPlay && current()) yt.playVideo();
        renderBar();
      },
      onStateChange: (e) => {
        playing = e.data === window.YT.PlayerState.PLAYING || e.data === window.YT.PlayerState.BUFFERING;
        if (pendingSeek != null && e.data === window.YT.PlayerState.PLAYING) {
          const target = pendingSeek;
          pendingSeek = null;
          if (Math.abs((yt.getCurrentTime() || 0) - target) > 2) yt.seekTo(target, true);
        }
        if (e.data === window.YT.PlayerState.ENDED) advanceFromEnd();
        if (e.data === window.YT.PlayerState.PLAYING) startWatchdog();
        renderBar();
      },
    },
  });
}

async function loadCurrent(autoplay) {
  lastTime = -1; stallTicks = 0;
  const song = current();
  renderBar();
  if (!song) return;
  wantPlay = autoplay;
  let vid = videoIdFor(song);
  if (!vid) {
    try {
      const { results } = await searchSongs(
        [song.artist, song.title].filter(Boolean).join(' '));
      const ranked = [...results].sort(
        (a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a));
      if (ranked[0] && scoreSongMatch(song, ranked[0]) > 0) {
        vid = ranked[0].videoId;
        updateSong(song.id, {
          audio: { ...(song.audio || {}), kind: 'youtube', youtubeId: vid, active: 'original' },
        });
      }
    } catch { /* no audio found for this song (yet) */ }
  }
  if (vid && current() && current().id === song.id) {
    ensurePlayer(vid);
    return;
  }
  // Play all / autoplay with no playable audio for this song must not
  // dead-end silently on it: skip to the next queue song. Paused loads
  // (autoplay false, e.g. returning from Practice) stay put so Practice
  // can find audio for the song later.
  if (!vid && autoplay && wantPlay && current() && current().id === song.id
    && queue.index + 1 < queue.ids.length) {
    queue.index += 1;
    playing = false;
    loadCurrent(true);
  }
}

export function loadQueue(ids, startId, autoplay = false) {
  const before = current();
  const beforeVid = before ? videoIdFor(before) : null;
  const alreadyLoaded = before && before.id === startId && yt && beforeVid
    && (loadedVid === beforeVid || pendingVid === beforeVid);
  queue.ids = ids.filter(Boolean);
  queue.index = Math.max(0, queue.ids.indexOf(startId));
  if (alreadyLoaded) {
    // Re-tapping the loaded song must not reload/restart it. When the
    // player is still loading, remember the play intent so onReady
    // starts playback instead of the tap being swallowed.
    if (autoplay) {
      wantPlay = true;
      if (!playing && ytReady) yt.playVideo();
    }
    renderBar();
    return;
  }
  playing = false;
  loadCurrent(autoplay);
}

function step(dir, autoplay) {
  const next = queue.index + dir;
  if (next < 0 || next >= queue.ids.length) {
    playing = false;
    renderBar();
    return;
  }
  queue.index = next;
  playing = false;
  loadCurrent(autoplay);
}

function togglePlay() {
  if (!current()) return;
  if (!yt || !ytReady) { loadCurrent(true); return; }
  if (playing) yt.pauseVideo();
  else yt.playVideo();
}

export function pausePlayer() {
  wantPlay = false;
  if (yt && ytReady && yt.pauseVideo) yt.pauseVideo();
  playing = false;
  renderBar();
}

function closePlayer() {
  pausePlayer();
  queue.ids = [];
  queue.index = -1;
  loadedVid = null;
  pendingVid = null;
  renderBar();
}

export function initPlayer(expandHandler) {
  onExpand = expandHandler;
  ensureBar();
}

export function getPlaybackState() {
  const song = current();
  return {
    songId: song ? song.id : null,
    playing,
    time: yt && ytReady && yt.getCurrentTime ? yt.getCurrentTime() || 0 : 0,
  };
}

export function setMiniVisible(visible) {
  ensureBar();
  bar.style.display = visible ? '' : 'none';
}

// Coming back from Practice: mini-player mirrors where Practice left off.
export function syncFromPractice({ songId, playing: wasPlaying, time }) {
  if (!songId) return;
  if (!queue.ids.includes(songId)) queue.ids = [songId];
  queue.index = queue.ids.indexOf(songId);
  playing = false;
  pendingSeek = time > 1 ? time : null;
  loadCurrent(wasPlaying);
}


export function stepQueue(dir) {
  const next = queue.index + dir;
  if (next < 0 || next >= queue.ids.length) return null;
  queue.index = next;
  playing = false;
  loadCurrent(false);
  pausePlayer();
  return queue.ids[next];
}
