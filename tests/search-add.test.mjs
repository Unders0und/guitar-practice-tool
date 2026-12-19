import assert from 'node:assert';

// store.js reads localStorage at import time.
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
};

const { state, addSong, addSongToCollection, songsInCollection, songByYoutubeId } =
  await import('../js/store.js');

// A song already in the library (e.g. added earlier with no playlist),
// then "added from search" to JAM Workout: it must land there.
const song = addSong({
  title: 'Home Time', artist: 'Milo Korbenski', collectionId: null,
  audio: { kind: 'youtube', url: null, youtubeId: 'abc123', fileName: null },
  sourceUrl: 'https://www.youtube.com/watch?v=abc123',
});
assert.equal(songByYoutubeId('abc123').id, song.id);
assert.equal(songsInCollection('jam-workout').length, 0);

addSongToCollection(song.id, 'jam-workout');
assert.deepEqual(song.collectionIds, ['jam-workout']);
assert.equal(songsInCollection('jam-workout')[0].id, song.id);

// Re-adding is idempotent — never toggles it back out, no duplicates.
addSongToCollection(song.id, 'jam-workout');
assert.deepEqual(song.collectionIds, ['jam-workout']);
assert.equal(songsInCollection('jam-workout').length, 1);

// Manual order: appended to an existing songOrder, once.
const col = state.collections.find((c) => c.id === 'jam-workout');
col.songOrder = ['someone-else'];
const other = addSong({ title: 'Other', collectionId: null });
addSongToCollection(other.id, 'jam-workout');
addSongToCollection(other.id, 'jam-workout');
assert.deepEqual(col.songOrder, ['someone-else', other.id]);

// Smart / null targets are no-ops for membership.
addSongToCollection(other.id, 'all');
addSongToCollection(other.id, null);
assert.deepEqual(other.collectionIds, ['jam-workout']);

console.log('search-add: all pass');
