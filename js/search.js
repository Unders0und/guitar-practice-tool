// In-app song search (slice 4): YouTube search via public Piped /
// Invidious instances — no API key, no backend of ours. Instances are
// flaky, so we walk a fallback chain and remember the last one that
// worked. Verified live 2026-12-11: private.coffee + ducks.party
// (Piped, fast), chocolatemoo53 (Invidious, slow); kavin.rocks and
// leptons.xyz were down but fail fast and may recover.

export const INSTANCES = [
  { kind: 'piped', base: 'https://api.piped.private.coffee' },
  { kind: 'piped', base: 'https://pipedapi.ducks.party' },
  { kind: 'piped', base: 'https://pipedapi.kavin.rocks' },
  { kind: 'piped', base: 'https://pipedapi.leptons.xyz' },
  { kind: 'invidious', base: 'https://yt.chocolatemoo53.com' },
];

const LAST_KEY = 'gpt-search-instance';
const TIMEOUT_MS = 6000;

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

// Chain order: last working instance first, then the rest as listed.
export function instanceChain(store = storage()) {
  const last = store ? store.getItem(LAST_KEY) : null;
  if (!last) return [...INSTANCES];
  const hit = INSTANCES.filter((i) => i.base === last);
  return hit.length ? [...hit, ...INSTANCES.filter((i) => i.base !== last)] : [...INSTANCES];
}

export function isOfficial(title, channel) {
  return /-\s*Topic\s*$/i.test(channel || '')
    || /official\s+(audio|video|music\s+video)/i.test(title || '');
}

function videoIdFromPipedUrl(url) {
  const m = /[?&]v=([\w-]{6,})/.exec(url || '');
  return m ? m[1] : null;
}

export function normalisePiped(data) {
  const items = (data && data.items) || [];
  return items
    .filter((i) => i && (i.type === 'stream' || videoIdFromPipedUrl(i.url)))
    .map((i) => ({
      videoId: videoIdFromPipedUrl(i.url),
      title: i.title || '',
      channel: i.uploaderName || '',
      durationSec: typeof i.duration === 'number' && i.duration > 0 ? i.duration : null,
      thumbnail: i.thumbnail || null,
    }))
    .filter((r) => r.videoId && r.title);
}

export function normaliseInvidious(data) {
  const items = Array.isArray(data) ? data : [];
  return items
    .filter((i) => i && i.type === 'video' && i.videoId)
    .map((i) => {
      const thumbs = i.videoThumbnails || [];
      const thumb = thumbs.find((t) => t.quality === 'medium')
        || thumbs.find((t) => t.quality === 'default')
        || thumbs[0];
      return {
        videoId: i.videoId,
        title: i.title || '',
        channel: i.author || '',
        durationSec: typeof i.lengthSeconds === 'number' && i.lengthSeconds > 0
          ? i.lengthSeconds : null,
        thumbnail: thumb ? thumb.url : null,
      };
    })
    .filter((r) => r.title);
}

// Gentle boost: official results float up a few places, relevance
// order otherwise preserved.
export function rankResults(results) {
  return results
    .map((r, idx) => ({ ...r, official: isOfficial(r.title, r.channel), _idx: idx }))
    .sort((a, b) => (a._idx - (a.official ? 3 : 0)) - (b._idx - (b.official ? 3 : 0)))
    .map(({ _idx, ...r }) => r);
}

async function fetchInstance(instance, query, fetchImpl, timeoutMs) {
  const url = instance.kind === 'piped'
    ? `${instance.base}/search?q=${encodeURIComponent(query)}&filter=videos`
    : `${instance.base}/api/v1/search?q=${encodeURIComponent(query)}&type=video`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, controller ? { signal: controller.signal } : {});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const results = instance.kind === 'piped' ? normalisePiped(data) : normaliseInvidious(data);
    return results;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Try each instance until one returns results. Resolves
// { results, instance }; rejects only when every instance failed
// (an empty result set from a working instance is a real answer).
export async function searchSongs(query, {
  fetchImpl = (...a) => fetch(...a),
  timeoutMs = TIMEOUT_MS,
  store = storage(),
} = {}) {
  let lastError = null;
  for (const instance of instanceChain(store)) {
    try {
      const results = await fetchInstance(instance, query, fetchImpl, timeoutMs);
      if (store) store.setItem(LAST_KEY, instance.base);
      return { results: rankResults(results), instance: instance.base };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Search unavailable');
}

// --- Title parsing: video title + channel -> { title, artist } ---

const JUNK_SUFFIX = /\s*[\[(][^\])]*(official\s+(audio|video|music\s+video|lyric\s+video)|lyrics?|audio|music\s+video|hd|4k|remaster(ed)?(\s+\d{4})?|visuali[sz]er)[^\])]*[\])]\s*$/i;

export function cleanTitle(title) {
  let t = String(title || '').trim();
  let prev;
  do { prev = t; t = t.replace(JUNK_SUFFIX, '').trim(); } while (t !== prev);
  return t.replace(/[\s\-–—|]+$/, '').trim();
}

export function parseSongTitle(videoTitle, channel) {
  const chan = String(channel || '').trim();
  const topic = /^(.*?)\s*-\s*Topic$/i.exec(chan);
  if (topic) {
    return { artist: topic[1].trim(), title: cleanTitle(videoTitle) };
  }
  const raw = String(videoTitle || '').trim();
  const split = /^(.+?)\s+[-–—]\s+(.+)$/.exec(raw);
  if (split) {
    return { artist: cleanTitle(split[1]), title: cleanTitle(split[2]) };
  }
  return { artist: chan, title: cleanTitle(raw) };
}

export function formatDuration(sec) {
  if (!sec || sec < 0) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

// Score a YouTube result as the audio for a library song.
export function scoreSongMatch(song, r) {
  let score = 0;
  const hay = `${r.title} ${r.channel}`.toLowerCase();
  const tokens = (text) => String(text || '').toLowerCase()
    .split(/[^a-z0-9]+/).filter((t) => t.length > 2);
  for (const t of tokens(song.title)) if (hay.includes(t)) score += 3;
  for (const t of tokens(song.artist)) if (hay.includes(t)) score += 2;
  if (r.official) score += 4;
  if (song.durationMs && r.durationSec) {
    const diff = Math.abs(song.durationMs / 1000 - r.durationSec);
    if (diff <= 3) score += 8;
    else if (diff <= 8) score += 5;
    else if (diff <= 20) score += 2;
    else if (diff > 60) score -= 6;
  }
  if (/\b(live|cover|karaoke|instrumental|remix|sped up|slowed)\b/i.test(r.title)) score -= 4;
  return score;
}
