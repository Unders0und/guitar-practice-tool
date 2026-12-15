// Spotify sync via Authorization Code + PKCE (browser-only, no secret,
// no backend). Playlists map to shelves; sync upserts songs by Spotify
// id and only ever removes shelf membership — notes/audio stay put.

import { state, save, uid } from './store.js';

const KEY = 'gpt-spotify-v1';
const SCOPES = 'playlist-read-private playlist-read-collaborative playlist-modify-public playlist-modify-private';
// Andrew's own Spotify dev app (public identifier, safe to ship with PKCE).
export const DEFAULT_CLIENT_ID = '159196d333814c779d662e3ea8396e37';

export function spotifyState() {
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch { /* fresh */ }
  return { clientId: DEFAULT_CLIENT_ID, ...stored };
}

function setSpotifyState(patch) {
  const next = { ...spotifyState(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function redirectUri() {
  return `${location.origin}${location.pathname}`;
}

export function isConnected() {
  const s = spotifyState();
  return Boolean(s.refreshToken || (s.accessToken && s.expiresAt > Date.now()));
}

// --- PKCE ---

function randomString(length) {
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const values = crypto.getRandomValues(new Uint8Array(length));
  return values.reduce((acc, x) => acc + possible[x % possible.length], '');
}

async function sha256(plain) {
  const data = new TextEncoder().encode(plain);
  return crypto.subtle.digest('SHA-256', data);
}

function base64Url(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export async function beginSpotifyLogin() {
  const { clientId } = spotifyState();
  if (!clientId) throw new Error('Paste your Spotify Client ID first.');
  const verifier = randomString(64);
  const challenge = base64Url(await sha256(verifier));
  const stateParam = randomString(16);
  sessionStorage.setItem('gpt-spotify-verifier', verifier);
  sessionStorage.setItem('gpt-spotify-state', stateParam);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    redirect_uri: redirectUri(),
    state: stateParam,
  });
  location.href = `https://accounts.spotify.com/authorize?${params}`;
}

async function tokenRequest(body) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error_description || data.error || `Spotify token error ${res.status}`);
  }
  setSpotifyState({
    accessToken: data.access_token,
    refreshToken: data.refresh_token || spotifyState().refreshToken,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000 - 30000,
  });
  return data.access_token;
}

// Returns true when the URL carried a Spotify callback (handled or failed).
export async function handleSpotifyCallback() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  const error = params.get('error');
  if (!code && !error) return false;
  const clean = () => history.replaceState({}, '', location.pathname);
  if (error) {
    clean();
    setSpotifyState({ lastError: `Spotify login was cancelled or denied (${error}).` });
    return true;
  }
  const expected = sessionStorage.getItem('gpt-spotify-state');
  if (expected && params.get('state') !== expected) {
    clean();
    setSpotifyState({ lastError: 'Spotify login state mismatch — try connecting again.' });
    return true;
  }
  try {
    await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
      client_id: spotifyState().clientId,
      code_verifier: sessionStorage.getItem('gpt-spotify-verifier') || '',
    });
    setSpotifyState({ lastError: null });
  } catch (e) {
    setSpotifyState({ lastError: e.message });
  }
  sessionStorage.removeItem('gpt-spotify-verifier');
  sessionStorage.removeItem('gpt-spotify-state');
  clean();
  return true;
}

async function accessToken() {
  const s = spotifyState();
  if (s.accessToken && s.expiresAt > Date.now()) return s.accessToken;
  if (!s.refreshToken) throw new Error('Not connected to Spotify.');
  return tokenRequest({
    grant_type: 'refresh_token',
    refresh_token: s.refreshToken,
    client_id: s.clientId,
  });
}

export async function spotifyApi(path) {
  const token = await accessToken();
  const url = path.startsWith('http') ? path : `https://api.spotify.com/v1${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 429) {
    const wait = res.headers.get('Retry-After');
    throw new Error(`Spotify rate limit — wait ${wait || 'a few'}s and sync again.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data.error && data.error.message) || `Spotify error ${res.status}`);
  }
  return data;
}

export async function fetchMyPlaylists() {
  const playlists = [];
  let path = '/me/playlists?limit=50';
  while (path) {
    const page = await spotifyApi(path);
    for (const p of page.items || []) {
      if (!p) continue;
      playlists.push({
        id: p.id,
        name: p.name,
        total: (p.items && p.items.total) ?? (p.tracks && p.tracks.total) ?? 0,
        snapshotId: p.snapshot_id,
      });
    }
    path = page.next || null;
  }
  setSpotifyState({ playlists, playlistsAt: Date.now() });
  return playlists;
}

async function fetchPlaylistTracks(playlistId) {
  const tracks = [];
  let raw = 0; let skipped = 0;
  let path = `/playlists/${playlistId}/items?limit=100`;
  while (path) {
    const page = await spotifyApi(path);
    for (const entry of page.items || []) {
      raw += 1;
      const track = entry && (entry.item || entry.track);
      if (!track || !track.id || track.is_local) { skipped += 1; continue; }
      if (track.type && track.type !== 'track') { skipped += 1; continue; }
      tracks.push({
        spotifyId: track.id,
        title: track.name,
        artist: (track.artists || []).map((a) => a.name).join(', '),
        durationMs: track.duration_ms || null,
        spotifyUrl: (track.external_urls && track.external_urls.spotify)
          || `https://open.spotify.com/track/${track.id}`,
      });
    }
    path = page.next || null;
  }
  tracks.raw = raw; tracks.skipped = skipped;
  return tracks;
}

// --- Mapping suggestion by playlist name ---

export function suggestCollectionId(playlistName) {
  // Conservative on purpose: only Andrew's core playlist naming pattern.
  // Lookalikes (Rei collections, Halloween Jam...) are never auto-mapped;
  // he imports those manually if he wants them.
  const raw = String(playlistName || '');
  const workout = raw.includes('(B)') || raw.includes('🎯');
  const name = raw.toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\(b\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const bases = {
    jw: 'jw', 'jack white': 'jw', rei: 'rei', rhythm: 'rhythm',
    speed: 'speed', tapping: 'tapping', jam: 'jam', 'want jam': 'jam',
  };
  let base = bases[name] || null;
  if (!base && /^jam #\d+$/.test(name)) base = 'jam';
  if (!base) return null;
  return workout ? `${base}-workout` : base;
}

// --- Sync ---

// Apply one playlist's tracklist to one shelf. Returns counts.
export function applyPlaylistSync(playlistId, collectionId, tracks) {
  const mappings = spotifyState().mappings || {};
  let added = 0; let updated = 0; let removed = 0;
  const seen = new Set();
  for (const track of tracks) {
    seen.add(track.spotifyId);
    let song = state.songs.find((s) => s.spotifyId === track.spotifyId);
    if (!song) {
      song = {
        id: uid(),
        title: track.title,
        artist: track.artist,
        earCopy: 'none',
        tuning: '', key: '', bpm: '', chords: '', notes: '', tone: '',
        sections: [],
        collectionIds: [],
        sourceUrl: track.spotifyUrl,
        audio: { kind: null, url: null, youtubeId: null, fileName: null },
        practice: { a: null, b: null, speed: 1, loop: false },
        createdAt: Date.now(),
        spotifyPlaylists: [],
      };
      state.songs.push(song);
      added += 1;
    } else {
      updated += 1;
    }
    song.spotifyId = track.spotifyId;
    song.title = track.title;
    song.artist = track.artist;
    song.durationMs = track.durationMs;
    song.spotifyUrl = track.spotifyUrl;
    if (!song.sourceUrl) song.sourceUrl = track.spotifyUrl;
    song.spotifyPlaylists = song.spotifyPlaylists || [];
    if (!song.spotifyPlaylists.includes(playlistId)) song.spotifyPlaylists.push(playlistId);
    if (!song.collectionIds.includes(collectionId)) song.collectionIds.push(collectionId);
  }
  // Songs that left this playlist lose this shelf — unless another
  // mapped playlist still puts them on the same shelf.
  for (const song of state.songs) {
    if (!song.spotifyPlaylists || !song.spotifyPlaylists.includes(playlistId)) continue;
    if (song.spotifyId && seen.has(song.spotifyId)) continue;
    song.spotifyPlaylists = song.spotifyPlaylists.filter((id) => id !== playlistId);
    const stillMapped = song.spotifyPlaylists.some((id) => mappings[id] === collectionId);
    if (!stillMapped && song.collectionIds.includes(collectionId)) {
      song.collectionIds = song.collectionIds.filter((id) => id !== collectionId);
      removed += 1;
    }
  }
  save();
  return { added, updated, removed, total: tracks.length };
}

export async function syncSpotify() {
  const s = spotifyState();
  const mappings = s.mappings || {};
  const entries = Object.entries(mappings).filter(([, c]) => c);
  if (!entries.length) throw new Error('Map at least one playlist first.');
  const names = Object.fromEntries((s.playlists || []).map((p) => [p.id, p.name]));
  const results = [];
  for (const [playlistId, collectionId] of entries) {
    const tracks = await fetchPlaylistTracks(playlistId);
    const counts = applyPlaylistSync(playlistId, collectionId, tracks);
    results.push({ playlistId, name: names[playlistId] || playlistId, collectionId, raw: tracks.raw || 0, skipped: tracks.skipped || 0, ...counts });
  }
  setSpotifyState({ lastSyncAt: Date.now(), lastSyncResults: results, lastError: null });
  return results;
}

export function saveClientId(clientId) {
  setSpotifyState({ clientId: String(clientId || '').trim() });
}

export function saveMapping(playlistId, collectionId) {
  const mappings = { ...(spotifyState().mappings || {}) };
  if (collectionId) mappings[playlistId] = collectionId;
  else delete mappings[playlistId];
  setSpotifyState({ mappings });
}

export function disconnectSpotify() {
  const { clientId, mappings } = spotifyState();
  localStorage.setItem(KEY, JSON.stringify({ clientId, mappings }));
}

export function applySuggestedMappings() {
  const s = spotifyState();
  const mappings = { ...(s.mappings || {}) };
  let applied = 0;
  for (const playlist of s.playlists || []) {
    if (mappings[playlist.id]) continue;
    const suggested = suggestCollectionId(playlist.name);
    if (suggested) {
      mappings[playlist.id] = suggested;
      applied += 1;
    }
  }
  setSpotifyState({ mappings });
  return applied;
}

// Remove songs that only came from now-unmapped playlists and carry no
// personal data (notes, sections, ear-copy, audio, custom shelves).
export function cleanupUnmappedSpotifySongs() {
  const mappings = spotifyState().mappings || {};
  const standingOrWorkout = new Set(
    state.collections.filter((c) => c.kind !== 'custom').map((c) => c.id),
  );
  const before = state.songs.length;
  state.songs = state.songs.filter((song) => {
    if (!song.spotifyId || !song.spotifyPlaylists || !song.spotifyPlaylists.length) return true;
    if (song.spotifyPlaylists.some((id) => mappings[id])) return true;
    const personal = song.notes || song.chords || song.tone || song.tuning || song.key
      || (song.sections && song.sections.length)
      || (song.earCopy && song.earCopy !== 'none')
      || (song.audio && (song.audio.youtubeId || song.audio.url || song.audio.fileName))
      || song.graduatedAt
      || song.collectionIds.some((id) => !standingOrWorkout.has(id));
    return Boolean(personal);
  });
  save();
  return before - state.songs.length;
}

export function spotifyEmbedHtml(song) {
  if (!song || !song.spotifyId) return '';
  return `<div class="spotify-embed"><iframe
    src="https://open.spotify.com/embed/track/${song.spotifyId}?utm_source=generator&theme=0"
    width="100%" height="80" frameborder="0" loading="lazy"
    allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
    title="Spotify player"></iframe></div>`;
}

// --- Push to Spotify (app is source of truth) ---

export function computePushDiff(desiredIds, currentIds) {
  const desired = new Set(desiredIds);
  const current = new Set(currentIds);
  return {
    add: [...desired].filter((id) => !current.has(id)),
    remove: [...current].filter((id) => !desired.has(id)),
  };
}

function primaryPlaylistByCollection(mappings) {
  const primary = {};
  for (const [playlistId, collectionId] of Object.entries(mappings)) {
    if (!primary[collectionId]) primary[collectionId] = playlistId;
  }
  return primary;
}

// Songs that belong in a linked Spotify playlist: in the app playlist and
// either came from that Spotify playlist, or (primary playlist) have no
// Spotify provenance in this collection yet.
export function desiredTrackIds(playlistId, collectionId, mappings) {
  const primary = primaryPlaylistByCollection(mappings);
  const mappedForCollection = Object.entries(mappings)
    .filter(([, c]) => c === collectionId).map(([p]) => p);
  return state.songs
    .filter((song) => song.spotifyId && song.collectionIds.includes(collectionId))
    .filter((song) => {
      const from = song.spotifyPlaylists || [];
      if (from.includes(playlistId)) return true;
      return primary[collectionId] === playlistId
        && !from.some((p) => mappedForCollection.includes(p));
    })
    .map((song) => song.spotifyId);
}

async function pushApi(path, options = {}) {
  const token = await accessToken();
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (res.status === 403) {
    throw new Error('Spotify needs the new write permission — Disconnect, then Connect again to approve it.');
  }
  if (!res.ok) throw new Error(`Spotify request failed (${res.status}).`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

async function playlistTrackIds(playlistId) {
  const ids = [];
  let url = `/playlists/${playlistId}/items?limit=100`;
  while (url) {
    const data = await pushApi(url);
    for (const entry of data.items || []) {
      const item = entry.item || entry.track;
      if (item && item.id && item.type === 'track') ids.push(item.id);
    }
    url = data.next ? data.next.replace('https://api.spotify.com/v1', '') : null;
  }
  return ids;
}

export async function searchSpotifyTrack(song) {
  const q = encodeURIComponent(
    `track:${song.title}${song.artist ? ` artist:${song.artist}` : ''}`,
  );
  const data = await pushApi(`/search?q=${q}&type=track&limit=5`);
  const items = (data.tracks && data.tracks.items) || [];
  if (!items.length) return null;
  const score = (t) => {
    let s = 0;
    const hay = `${t.name} ${(t.artists || []).map((a) => a.name).join(' ')}`.toLowerCase();
    for (const token of String(song.title).toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2)) {
      if (hay.includes(token)) s += 3;
    }
    for (const token of String(song.artist || '').toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2)) {
      if (hay.includes(token)) s += 2;
    }
    if (song.durationMs && t.duration_ms) {
      const diff = Math.abs(song.durationMs - t.duration_ms) / 1000;
      if (diff <= 3) s += 8; else if (diff <= 8) s += 5; else if (diff > 60) s -= 6;
    }
    return s;
  };
  const best = [...items].sort((a, b) => score(b) - score(a))[0];
  return score(best) > 0 ? best : null;
}

// Attach Spotify ids to songs in a collection that lack one.
export async function matchMissingSpotifyIds(collectionId) {
  let matched = 0;
  const missing = state.songs.filter(
    (s) => !s.spotifyId && s.collectionIds.includes(collectionId),
  );
  for (const song of missing) {
    const found = await searchSpotifyTrack(song).catch(() => null);
    if (found) {
      song.spotifyId = found.id;
      song.spotifyUrl = found.external_urls ? found.external_urls.spotify : song.spotifyUrl;
      if (!song.durationMs) song.durationMs = found.duration_ms;
      matched += 1;
    }
  }
  if (matched) save();
  return matched;
}

export async function previewPush() {
  const mappings = spotifyState().mappings || {};
  const playlists = spotifyState().playlists || [];
  const nameOf = (id) => (playlists.find((p) => p.id === id) || {}).name || id;
  const rows = [];
  for (const [playlistId, collectionId] of Object.entries(mappings)) {
    const current = await playlistTrackIds(playlistId);
    const desired = desiredTrackIds(playlistId, collectionId, mappings);
    const diff = computePushDiff(desired, current);
    if (diff.add.length || diff.remove.length) {
      rows.push({ playlistId, collectionId, name: nameOf(playlistId), ...diff });
    }
  }
  return rows;
}

async function applyPushRow(row) {
  for (let i = 0; i < row.add.length; i += 100) {
    await pushApi(`/playlists/${row.playlistId}/items`, {
      method: 'POST',
      body: JSON.stringify({
        uris: row.add.slice(i, i + 100).map((id) => `spotify:track:${id}`),
      }),
    });
  }
  for (let i = 0; i < row.remove.length; i += 100) {
    await pushApi(`/playlists/${row.playlistId}/items`, {
      method: 'DELETE',
      body: JSON.stringify({
        items: row.remove.slice(i, i + 100).map((id) => ({ uri: `spotify:track:${id}` })),
      }),
    });
  }
}

export async function pushAllToSpotify() {
  const mappings = spotifyState().mappings || {};
  let matched = 0;
  for (const collectionId of new Set(Object.values(mappings))) {
    matched += await matchMissingSpotifyIds(collectionId);
  }
  const rows = await previewPush();
  for (const row of rows) await applyPushRow(row);
  return { rows, matched };
}

export async function pushCollectionToSpotify(collectionId) {
  const mappings = spotifyState().mappings || {};
  await matchMissingSpotifyIds(collectionId);
  const rows = (await previewPush()).filter((r) => r.collectionId === collectionId);
  for (const row of rows) await applyPushRow(row);
  return rows;
}

export function hideUnmappedPlaylists() {
  const sp = spotifyState();
  const mappings = sp.mappings || {};
  const hidden = new Set(sp.hiddenPlaylists || []);
  for (const pl of sp.playlists || []) {
    if (!mappings[pl.id]) hidden.add(pl.id);
  }
  setSpotifyState({ hiddenPlaylists: [...hidden] });
  return hidden.size;
}

export function restoreHiddenPlaylists() {
  setSpotifyState({ hiddenPlaylists: [] });
}

// --- Push / Import by name (v181): same name = same playlist, no mapping ---

const normName = (n) => String(n || '').trim().toLowerCase();

export async function previewPushByName() {
  const playlists = await fetchMyPlaylists();
  const rows = [];
  for (const col of state.collections) {
    await matchMissingSpotifyIds(col.id);
    const desired = state.songs
      .filter((s) => s.spotifyId && s.collectionIds.includes(col.id))
      .map((s) => s.spotifyId);
    const match = playlists.find((p) => normName(p.name) === normName(col.name));
    if (!match) {
      if (desired.length) rows.push({ name: col.name, create: true, add: desired, remove: [] });
      continue;
    }
    const current = await playlistTrackIds(match.id);
    const diff = computePushDiff(desired, current);
    if (diff.add.length || diff.remove.length) {
      rows.push({ name: col.name, playlistId: match.id, ...diff });
    }
  }
  return rows;
}

export async function pushByName(rows) {
  for (const row of rows) {
    let playlistId = row.playlistId;
    if (row.create) {
      const created = await pushApi('/me/playlists', {
        method: 'POST',
        body: JSON.stringify({ name: row.name, public: false }),
      });
      playlistId = created.id;
    }
    await applyPushRow({ ...row, playlistId });
  }
  return rows.length;
}

export async function previewImportByName() {
  const playlists = await fetchMyPlaylists();
  const rows = [];
  for (const col of state.collections) {
    const match = playlists.find((p) => normName(p.name) === normName(col.name));
    if (!match) continue;
    const tracks = await fetchPlaylistTracks(match.id);
    const incoming = tracks.map((t) => t.spotifyId);
    const have = state.songs
      .filter((s) => s.spotifyId && s.collectionIds.includes(col.id))
      .map((s) => s.spotifyId);
    const diff = computePushDiff(incoming, have);
    if (diff.add.length || diff.remove.length) {
      rows.push({ name: col.name, collectionId: col.id, playlistId: match.id, tracks, ...diff });
    }
  }
  return rows;
}

export function importByName(rows) {
  for (const row of rows) applyPlaylistSync(row.playlistId, row.collectionId, row.tracks);
  return rows.length;
}

export async function listSpotifyPlaylists() {
  return fetchMyPlaylists();
}

export async function previewImportOne(playlist) {
  const tracks = await fetchPlaylistTracks(playlist.id);
  const col = state.collections.find((c) => normName(c.name) === normName(playlist.name));
  const have = col ? state.songs
    .filter((s) => s.spotifyId && s.collectionIds.includes(col.id))
    .map((s) => s.spotifyId) : [];
  const diff = computePushDiff(tracks.map((t) => t.spotifyId), have);
  return { name: playlist.name, playlistId: playlist.id,
    collectionId: col ? col.id : null, create: !col, tracks, ...diff };
}

export function importOne(row) {
  let collectionId = row.collectionId;
  if (!collectionId) {
    collectionId = uid();
    state.collections.push({ id: collectionId, name: row.name, kind: 'custom' });
  }
  return applyPlaylistSync(row.playlistId, collectionId, row.tracks);
}
