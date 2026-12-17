// Practice player engine (split from practice.js v194): transport, loading,
// YouTube/file/url setup, rAF loop, and in-place UI sync. Never moves a
// live YouTube iframe; partial DOM updates only while playing.

import {
  ui, player, hooks, currentSong, practiceOf, defaultPractice, defaultAudio,
  formatTime, loopBackTarget,
} from './practice-state.js';
import { getAudio } from './audio-store.js';

export function getTime() {
  if (player.seekTarget != null && Date.now() - player.seekAt < 1200) {
    player.lastTime = player.seekTarget;
    return player.seekTarget;
  }
  if (player.scrubbing && player.scrubTime != null) return player.scrubTime;
  let raw = 0;
  if (player.kind === 'youtube') {
    raw = player.ytReady && player.yt.getCurrentTime ? player.yt.getCurrentTime() || 0 : 0;
  } else {
    raw = player.audio ? player.audio.currentTime || 0 : 0;
  }
  // v222: after ENDED, YouTube reports currentTime 0 — the
  // playhead is really at the end (lastTime), so ⏮ from there
  // goes to the previous point, not the beginning.
  if ((player.ended || (!player.playing && raw === 0))
      && player.lastTime > 1 && raw < player.lastTime - 1) {
    return player.lastTime;
  }
  if (raw > 0 || player.playing) player.lastTime = raw;
  return raw;
}

export function getDuration() {
  if (player.kind === 'youtube') {
    return player.ytReady && player.yt.getDuration ? player.yt.getDuration() || 0 : player.duration;
  }
  if (player.audio && Number.isFinite(player.audio.duration)) return player.audio.duration;
  return player.duration || 0;
}

export function seek(t) {
  const dur = getDuration();
  const target = Math.max(0, dur ? Math.min(t, dur) : t);
  player.ended = false;
  player.lastTime = target;
  player.seekTarget = target;
  player.seekAt = Date.now();
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.seekTo) player.yt.seekTo(target, true);
  } else if (player.audio) {
    player.audio.currentTime = target;
  }
  syncUI();
}

export function play() {
  // Playing after ENDED restarts from 0 (YouTube/audio alike).
  if (player.ended) { player.ended = false; player.lastTime = 0; }
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.playVideo) player.yt.playVideo();
  } else if (player.audio) {
    player.audio.play().catch(() => { /* autoplay policy; user can tap again */ });
  }
}

export function pause() {
  if (player.kind === 'youtube') {
    if (player.ytReady && player.yt.pauseVideo) player.yt.pauseVideo();
  } else if (player.audio) {
    player.audio.pause();
  }
}

export function applySpeed(song) {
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

export function effectiveSpeed(song) {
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
  player.lastTime = 0;
  player.ended = false;
  player.seekTarget = null;
  player.missingFile = false;
  player.root = null;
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

export async function setupPlayer(song) {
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
            player.ended = true;
            player.lastTime = getDuration() || player.lastTime;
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
      player.ended = true;
      player.lastTime = getDuration() || player.lastTime;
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
      if (player.root) hooks.renderPractice(player.root);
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

// --- UI sync (partial updates; never full re-render while playing) ---

export function el(sel) {
  return player.root ? player.root.querySelector(sel) : null;
}

export function syncTimeUI() {
  const t = getTime();
  const dur = getDuration();
  const cur = el('.time-current');
  if (cur) cur.textContent = formatTime(t);
  const songNow = currentSong();
  if (songNow && hooks.currentSectionInfo) {
    // v219: gap ids count too, so entering/leaving an unmapped
    // span refreshes NOW PLAYING like a section change.
    const info = hooks.currentSectionInfo(songNow);
    const curId = info.sec ? info.sec.id : info.gap ? info.gap.id : null;
    const typing = document.activeElement
      && document.activeElement.dataset
      && document.activeElement.dataset.blockSection;
    if (curId !== ui.currentSectionId && !typing) {
      ui.currentSectionId = curId;
      hooks.refreshSections(songNow);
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

export function syncUI() {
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
  // v221: ⏭ always visible — timeline points exist loop or not.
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

export function drawWave() {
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

export function bindSeekSurface(root) {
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
