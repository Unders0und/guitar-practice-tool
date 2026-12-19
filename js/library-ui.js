// Shared Library UI state + tiny helpers (split out v192 so the song
// card module and the library module can both use them without a cycle).

export const buzz = (ms = 15) => { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(ms); };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
export const plural = (n) => `${n} song${n === 1 ? '' : 's'}`;

// Ephemeral UI state (not persisted).
export const ui = {
  folderOpen: false,
  view: { type: 'main' }, // | {type:'song', songId, from} | {type:'search', collectionId}
  filter: 'all',
  search: '',
  sort: 'manual', // v187: manual playlist order is the default
  addSongOpen: false,
  addCollectionOpen: false,
  deleteConfirm: false,
  keepSearchFocus: false,
  // In-app YouTube search (slice 4). collectionId null = Library top.
  yt: { status: 'idle', query: '', results: [], collectionId: null, token: 0, added: new Set(), pickFor: null },
  spotify: { busy: '', error: '', notice: '', setupOpen: false, cleanupConfirm: false },
  spotifyPlayingId: null,
  selectMode: false,
  selectedSongs: new Set(),
  moveOpen: false,
  deleteSelectedConfirm: false,
  filterOpen: false,
  justAddedSongId: null, // v223: highlight + scroll to a search-added song
  scrollToJustAdded: false,
  filters: { artist: '', key: '', tuning: '', genre: '', bpmMin: '', bpmMax: '', state: '' },
  // Song card (v184, old Guitar Journal structure)
  cardTab: 'notes', playlistsOpen: false, sectionEdit: false,
  bookPage: null, // null closed; 0 personal notes; 1..N sections
  bookLayer: 'play', // v209 filters in section edit fullscreen
  renameOpen: null, renameError: '', // v187 playlist rename
  lickEdit: null, // v188 {blockIndex, draft}
  chordEdit: null, // v198 {secId, blockIndex, chipIndex|null, draft}
  lastCheckTap: { id: null, at: 0 },
  tuningsOpen: false, tuningsError: '', // v195 Manage Tunings modal
};
