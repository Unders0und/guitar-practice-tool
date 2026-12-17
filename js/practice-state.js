// Practice shared state + pure helpers (split from practice.js v194).
// ui/player are the shared mutable objects every practice module reads;
// hooks lets the engine call back into the view without a circular import.

import { songById, updateSong } from './store.js';

export const buzz = (ms = 15) => { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms); };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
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

export const ui = {
  search: '',
  pickerOpen: false,
  attachOpen: false,
  addSectionOpen: false,
  sectionsOpen: false,
  sectionsFull: false,
  sourceOpen: false,
  videoSmall: false,
  practicePage: 0,
  nowLayer: 'play',
  currentSectionId: null,
  error: '',
  finder: { status: 'idle', results: [], songId: null },
  autoTried: new Set(),
  backingSearch: false,
  backing: { status: 'idle', results: [], songId: null },
  original: { status: 'idle', results: [], songId: null },
  cover: { status: 'idle', results: [], songId: null },
};

export const player = {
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
  // v222: last known playhead + ended flag. YouTube resets
  // getCurrentTime() to 0 after ENDED, which made ⏮ from the
  // song end compute from the beginning.
  lastTime: 0,
  ended: false,
};

export function currentSong() {
  return player.songId ? songById(player.songId) : null;
}

export function practiceOf(song) {
  return { ...defaultPractice(), ...(song.practice || {}) };
}

export function persistPractice(song, practice) {
  updateSong(song.id, { practice });
}

// Filled in by practice-view.js on import: renderPractice, refreshSections,
// currentSection. Engine code calls through here to avoid import cycles.
export const hooks = {};
