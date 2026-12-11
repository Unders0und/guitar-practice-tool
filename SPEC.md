# Guitar Practice Tool — Blend Spec

A remake of **Guitar Journal** (Mar–Apr 2026) blended with **Guitar Space** (Dec 2026),
stripping away what doesn't work. Written 2026-12-11, before any code.

## Vision

A guitar practice tool designed to:

0. **Be satisfying to use** — before everything. If it isn't satisfying, it dies,
   no matter how many features it has. (Lesson from both ancestors.)
1. **Encourage you to play** — exactly Guitar Space's first tab.
2. **Remember/manage repertoire efficiently** — playlist management where songs
   are rich objects, not rows in someone else's database.
3. **Make it easy to practice** — instant access to songs, remember sections,
   chords, licks, drill loop parts.

## Principles

- **No backlog, no guilt.** Suggestions, never obligations. The player always
  chooses order and focus.
- **Frictionless or it doesn't ship.** One tap to check out, two taps from
  anywhere to practicing a song. Typing is a last resort.
- **Your library, your data.** Repertoire is owned by the player, not rented
  from a streaming catalogue.
- **Calm surfaces, deep layers.** Daily screens stay minimal; depth lives
  behind deliberate taps.
- **Satisfaction is a feature.** Press effects, colour washes, pops, buzzes —
  designed, not decoration.

## What comes from where

### Keep from Guitar Space
- Today tab: focus hero, rotation picker, daily suggestion (based on
  yesterday, down to playlist vs workout), 3 cards (Weekly / Jam / Freedom),
  check-out circle first, "what did you do?" after, card colour wash.
- Weekly rotation (REI, JACK WHITE, RHYTHM, SPEED, TAPPING, IMPROVISATION,
  CREATION, FRETBOARD) with suggested-next and crossed-out categories.
- Weekly + Jam tracks, each with playlist and workout; workout song picked
  from the workout playlist; graduation from working-on to playable.
- Notes organisation: This week → Last week → week groups → month groups,
  collapse options, week/month titles, search + filter, auto-tag by track.
- Song notes following the song everywhere (key, BPM, chord progression,
  comments).

### Revive from Guitar Journal
- Library of collection cards with counts (All Songs, 耳コピー完了，
  耳コピー中， Techniques, Solo, Want…).
- Song list with tuning and key chips, filter/sort.
- Rich song card: status, tuning, notes, sections, tone.
- Sections with timestamps and "jump to loop" — named loop regions
  (intro, riff, solo).
- The practice player: waveform, Set A / Set B, loop, ±5s, speed control.
- Quick download-and-link audio file per song.
- Ear-copying （耳コピー） as a tracked status: in progress / completed.
- BPM history per song/exercise.

### Strip away
- Session setup presets, time splits, practice timers as bureaucracy.
- XP, goal-card sprawl, gamification surface.
- Google Drive sync hacks; Deezer links.
- Fields/techniques administration.
- Spotify as the backbone (demoted to one import/discovery source).
- Zoom G1X Four MIDI editor (pocket amp's app does this job now).
- Manual song entry as the default path.

## Information architecture

Four tabs, in order of daily importance:

1. **Today** — encourage playing. (Goal 1)
2. **Library** — repertoire. (Goal 2)
3. **Practice** — the player and song card live here when opened;
   also reachable from any song anywhere. (Goal 3)
4. **Notes** — week/month groups, search, song notes.

This week's setup (rotation, playlists, workout songs) is a calm
once-a-week surface reached from Today/Library, not a daily tab.

## Core objects

### Song
The central object. Fields:
- Title, artist
- Status: Want / Learning / Learned, plus 耳コピー中 / 耳コピー完了 flags
- Tuning (chip: EADGBE, Drop D…)
- Key, BPM, chord progression (from song notes)
- Personal notes (chords, licks, reminders)
- Sections: name + start/end timestamps, loopable
- Tone note: pocket-amp patch name/settings
- Audio file (linked, stored with the song)
- BPM history (dated entries)
- Collection memberships (playlists, techniques, solo…)
- Source link (Spotify/YouTube/etc., optional, for reference)

### Collection (playlist)
- Name, colour, icon, song count
- The standing set: JW, REI, RHYTHM, SPEED, JAM + their workout counterparts;
  user collections beyond that (Techniques, Solo, Want, 耳コピー…)
- Ordered songs; reorder by drag

### Note
- Text, date, auto-tag (Weekly category / Jam / Freedom / song)
- Grouped by week, then month, per the notes organisation above

### Week
- Rotation category, weekly playlist + workout song, Jam playlist + workout
  song, touches per day (played / worked on, per track), week title

## The player

- Waveform with playhead; tap/drag to seek
- Set A / Set B at current position, clear, loop toggle
- Sections as named A/B regions: tap a section, it loops there;
  "jump to loop" from the song card
- Speed control (timestretch, pitch preserved), remembered per song
- ±5s skip; play/pause big and satisfying
- A/B points and speed remembered per song
- Streams instantly; prepared audio is cached after first play for offline
  practice. Waveform shows when the source allows it (prepared audio);
  YouTube fallback keeps speed + loop without waveform

## Repertoire sourcing & audio

- **Own library first.** Songs are added once, as objects. Spotify is only
  an import/discovery source, never the backbone.
- **Streaming-first, invisible plumbing.** Tap a song, it plays. No download
  step, no import tap, no file management by the player — ever.
- Two sources under the hood, chosen automatically:
  - **Prepared audio stream** — Nova fetches and prepares the audio in the
    background when a song is added/imported. Full player: waveform,
    precise A/B, speed, sections. Cached on device after first play,
    so practice works offline.
  - **YouTube stream fallback** — when audio isn't prepared yet. Speed and
    loop still work (via seek); no waveform.
- **Matching is automatic**, with a one-tap "wrong version?" fix offering
  alternatives. The player never hunts files.
- **Import sources:** Spotify playlists (existing repertoire), YouTube links,
  manual add as fallback.
- Export/import of the whole library must exist from day one. No lock-in.

## Data & tech direction

- **New GitHub repo**, built commit by commit; this spec is the first commit.
- **PWA**, installable, portrait, dark-first (cyberpunk theme optional).
- **Local-first:** library and audio on device; sync is a later, optional
  layer — never a requirement to practice.
- Single codebase, small modules — never again one 12,000-line file.
- No account required to use it.

## MVP scope

Ship the smallest thing that satisfies goals 0–3:

1. Today tab (focus, suggestion, 3 cards, check-out)
2. Library with collection cards + song list
3. Song card (status, tuning, key/BPM/chords, notes, sections)
4. Player (waveform, A/B loop, speed) on linked audio
5. Add song → audio streams automatically (Nova prepares it in background);
   Spotify playlist import
6. Notes with week grouping

Later: month groups, BPM history charts, ear-copy workflow polish,
sync, themes, pocket-amp patch library.

## Open questions

- App name?
- Pocket amp model (for tone-note format)?
- Sync: none / file export / cloud later?
- Techniques as collections, or their own object again?
