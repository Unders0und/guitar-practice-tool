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
let playing = false;
let wantPlay = false;
let onExpand = null;
let bar = null;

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

async function ensurePlayer(videoId) {
  await loadApi();
  if (yt && ytReady) {
    if (wantPlay) yt.loadVideoById(videoId);
    else yt.cueVideoById(videoId);
    return;
  }
  yt = new window.YT.Player('mini-yt', {
    height: '1', width: '1', videoId,
    playerVars: { playsinline: 1, rel: 0 },
    events: {
      onReady: () => {
        ytReady = true;
        if (wantPlay) yt.playVideo();
      },
      onStateChange: (e) => {
        playing = e.data === window.YT.PlayerState.PLAYING;
        if (e.data === window.YT.PlayerState.ENDED
          && !externalStateHandler) step(1, true);
        renderBar();
        if (externalStateHandler) externalStateHandler(e);
      },
    },
  });
}

async function loadCurrent(autoplay) {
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
    } catch { /* stays loaded without audio; Practice can find it */ }
  }
  if (vid && current() && current().id === song.id) ensurePlayer(vid);
}

export function loadQueue(ids, startId, autoplay = false) {
  queue.ids = ids.filter(Boolean);
  queue.index = Math.max(0, queue.ids.indexOf(startId));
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
  loadCurrent(false).then(() => {
    const apply = () => {
      if (yt && ytReady) {
        if (time > 1) yt.seekTo(time, true);
        if (wasPlaying) yt.playVideo();
      } else setTimeout(apply, 300);
    };
    apply();
  });
}

// --- One persistent player, two homes (mini bar <-> Practice view) ---
let externalStateHandler = null;

export function setExternalStateHandler(fn) { externalStateHandler = fn; }

// Move the actual YouTube iframe into the Practice mount. Playback never
// stops because the player itself is never destroyed or recreated.
export async function adoptInto(mount, songId, autoplay = false) {
  if (!current() || current().id !== songId) {
    loadQueue([songId], songId, autoplay);
  } else if (autoplay && !playing) {
    wantPlay = true;
    if (yt && ytReady) yt.playVideo();
  }
  // Wait for the iframe to exist.
  for (let i = 0; i < 40; i++) {
    if (yt && yt.getIframe && yt.getIframe()) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!yt || !yt.getIframe || !yt.getIframe()) return null;
  const iframe = yt.getIframe();
  mount.replaceChildren(iframe);
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.opacity = '1';
  iframe.style.pointerEvents = 'auto';
  return yt;
}

export function releaseToMini() {
  ensureBar();
  if (yt && yt.getIframe && yt.getIframe()) {
    const iframe = yt.getIframe();
    const holder = bar.querySelector('#mini-yt');
    holder.replaceChildren(iframe);
    iframe.style.width = '1px';
    iframe.style.height = '1px';
  }
  renderBar();
}

export function miniYt() { return ytReady ? yt : null; }
export function miniPlaying() { return playing; }
