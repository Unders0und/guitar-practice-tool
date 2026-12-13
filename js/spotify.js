// Spotify sync via Authorization Code + PKCE (browser-only, no secret,
// no backend). Playlists map to shelves; sync upserts songs by Spotify
// id and only ever removes shelf membership — notes/audio stay put.

import { state, save, uid } from './store.js';

const KEY = 'gpt-spotify-v1';
const SCOPES = 'playlist-read-private playlist-read-collaborative';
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
  let path = `/playlists/${playlistId}/items?limit=100`;
  while (path) {
    const page = await spotifyApi(path);
    for (const entry of page.items || []) {
      const track = entry && (entry.item || entry.track);
      if (!track || !track.id || track.is_local) continue;
      if (track.type && track.type !== 'track') continue;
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
  return tracks;
}

// --- Mapping suggestion by playlist name ---

export function suggestCollectionId(playlistName) {
  const name = String(playlistName || '').toLowerCase();
  const workout = name.includes('workout') || name.includes('(b)') || name.includes('🎯');
  let base = null;
  if (name.includes('jam')) base = 'jam';
  else if (name.includes('jack white') || /(^|[^a-z])jw([^a-z]|$)/.test(name)) base = 'jw';
  else if (/(^|[^a-z])rei([^a-z]|$)/.test(name)) base = 'rei';
  else if (name.includes('rhythm')) base = 'rhythm';
  else if (name.includes('speed')) base = 'speed';
  else if (name.includes('tapping')) base = 'tapping';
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
  if (!entries.length) throw new Error('Map at least one playlist to a shelf first.');
  const names = Object.fromEntries((s.playlists || []).map((p) => [p.id, p.name]));
  const results = [];
  for (const [playlistId, collectionId] of entries) {
    const tracks = await fetchPlaylistTracks(playlistId);
    const counts = applyPlaylistSync(playlistId, collectionId, tracks);
    results.push({ playlistId, name: names[playlistId] || playlistId, collectionId, ...counts });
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
