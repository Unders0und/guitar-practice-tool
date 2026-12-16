# Roadmap (Andrew, 2026-12-13)

## Done same night
- Playlist rename + drag-reorder songs (v187, 2026-12-16): Rename in
  playlist header (custom + core; core shows Spotify name-match warning;
  inline input, blur/Enter saves, Esc/empty cancels, duplicates refused
  with notice). Songs drag by ≡ handle (v186 mechanics) in Manual sort —
  now the default; handles hide under other sorts/search/filter/select.
  Order stored per playlist (collection.songOrder, lazy migration),
  Play all follows it.
- Key autocomplete + drag-reorder sections (v186, 2026-12-16): Fields Key
  suggests library keys first, then common major/minor, tap fills+saves,
  typing filters; section rows drag by ≡ handle (touch pointer events,
  others shift, drop persists). Drag-reorder songs still pending.
- Song card rebuilt in old Guitar Journal structure (v184, 2026-12-16):
  header + always-visible section progress bar (width = section/duration,
  learned green, double-tap ☐ toggles) + meta chips + quiet Playlists row
  + Notes/Tone/Fields tabs; tap a section opens its book page (personal
  notes = page 0, ◀ ▶ flips, notes/chords blocks inside; lick/chord-diagram
  blocks pending those editors). Genre back with old chip-box mechanics (v185: chips + ';' input +
  suggestions in Fields, purple meta chips, filter/search kept).
- Rotation bounce on tap + delete playlist (v183, 2026-12-15): This week
  focus bounce/unfold now triggers on a single tap, not only on hold;
  custom playlists get a Delete playlist button (two-tap confirm, songs
  stay in the library, returns to Library home). Core playlists are not
  deletable yet — tied to the philosophy discussion. Browser-verified.
- Pick-a-playlist Import (v182, 2026-12-14): Import opens the Spotify
  playlist list, pick one, preview diff, confirm; lands in the
  same-named app playlist or creates it.
- Simplify Spotify mechanics (v181, 2026-12-14): Push/Import by exact name
  with diff preview + confirm; mapping/sync/refresh/find-audio removed.
  Import only same-name matches; Push creates missing Spotify playlists.
- Today resets on tab return (v179, 2026-12-14): expanded cards, note panels,
  week strip close; defaults to middle like first load. Verified in browser.
  v180: Practice's measured bottom padding cleared on exit, so
  card → playlist → song → Practice → Today renders like first load.
- Search add picks playlist immediately; + Song button removed (v48)
- Playlists & sync moved to Library bottom (practice audio first, Spotify mirror) (v48)
- Spotify area hidden under a collapsed fold in Playlists & sync (v50)
- App-side "Remove unmapped from list" hides unmapped Spotify playlists
  from the mapping list only — nothing touched on Spotify; Show N hidden
  brings them back (v49)
- Library folders: All Songs on top, Playable, Working on, More (v45)
- Select Move/Delete, filters, sorts (first pass — rethink below) (v46–47)
- Weekly graduation, small inline Graduate pill (v41–43)
- Week focus chosen only in This week, not Today (v51)
- Push to Spotify: all + per-playlist, preview diff, auto-match (v41)
- Filters & sorting rethink (v52–v55, 2026-12-14): compact segmented
  toolbar (Filter · Sort · Select), Push to Spotify as a small link beside
  the playlist name, two-per-line filter panel (Key | Tuning, Genre |
  BPM min–max, State | Clear; Artist filter removed — search covers it,
  genre now matches in search), color-coded active-filter pills
- Tracklist restyled like the old app (v56–v61, 2026-12-14): slim cards,
  title truncates with …, artist underneath, tuning/key/genre as tiny
  pills below the artist, no play buttons, action bar fixed above the
  tab bar always visible (← back alone on the left, Select · Filter ·
  Sort · + Song grouped right); back buttons everywhere else fixed
  bottom-left above the tab bar
- Library tab re-tap returns to Library home from inside a playlist/song
  card (v62)
- Song card redesign (v63, 2026-12-14): title/artist/tiny pills up top,
  Notes · Sections · Chords · Details · Playlists as expandable rows,
  Open in Spotify + Delete as quiet links, fixed bottom bar with back
  bottom-left and ▶ Practice filling the rest; Spotify embed gone;
  耳コピー mechanics removed (ear-copying = a custom playlist)
- Player slice 1 + Practice redesign (v64–v76, 2026-12-14): tap song
  loads paused into bottom mini-player, Play all + queue/next-prev/
  autoplay, no previews ever, source = Original/Backing/Cover+tabs;
  synced play state and Practice handoff preserving position (v65–v72,
  iframe-move v66/v67 rolled back — never move a live YouTube iframe);
  Practice page rebuilt to approved preview (compact transport, fine
  0.05 speed, current-section-only with per-section chords, song notes
  integrated with timestamp stamps) — v73 features, v74 full-page
  skeleton match, v76 overflow fix.
- Practice bottom sheet (v77–v105, 2026-12-14): old-app sheet player,
  big/small video, current-section-only + Sections overlay over video,
  section chords, thin seek bar + thin playhead, fine speed slider only,
  seekers (loop on ⏮→A ⏭→B, loop off ⏮→0:00 ⏭ hidden), section tap
  closes picker + autoplay only if already playing, opening a song
  clears A/B/loop, song notes swipe page, single-screen Practice.
  Save+next/chaining rejected and removed; BPM history parked.
- Today cleanup (v106–v118, 2026-12-14): one expanded card at a time,
  version on Today, note editor centered modal, date card alone at top
  (week range/until-pill/Today heading/focus header removed), scrolling
  back for notes under the cards, note cards tinted, content centered.
- Export/import whole library (v119, 2026-12-14): Library → Playlists &
  sync downloads/imports the full app state JSON (songs, playlists, notes,
  sections, chords, rotation crossed-outs, settings); Spotify login/
  mappings and local audio files excluded.
- Tap a song opens Practice directly (v120, 2026-12-14), loaded paused;
  ⋯ still opens the song card, Play all still uses the mini-player queue.
- Spotify sync diagnostics (v121, 2026-12-14): per-playlist sync report
  now shows raw/skipped counts (JW (B) → JW Workout returning 0 songs
  after a data reset — awaiting Andrew's diagnostic read).
- Logo + app name (v122, 2026-12-14): GUITAR PLAYER — six diagonal split
  pink/cyan strings of different thicknesses over pickups, cyberpunk
  grid/glitch; logo.svg + regenerated PNG icons wired in the manifest.
- Today notes fixes (v125–v127, 2026-12-14): card-note Save bug fixed
  (click was toggling the card and destroying the form), notes no longer
  pile inside the card / no counter on the pencil, presentation latest
  on top with category colored border + timestamp and Add note above.
- Bottom bar icons (v128, 2026-12-14): clean line icons — ◉ Today ·
  🗓 This week · ♫ Library · ✎ Notes.
- This week header (v124, v129–v130, 2026-12-14): date "13/12 SUN ~
  19/12 SAT" centered, decisions text and arrow gone, focus bounces
  (squash-and-bounce) and the rotation list unfolds underneath it.
- Rotation picker no longer shows Spotify playlist lines (v131,
  2026-12-14) — first step of simplifying Spotify mechanics.

## Next — by category & difficulty

### Quick wins (small, contained)
- Cool inspiring pictures in the app

### Medium (a focused session each)
- Improve playlist management (delete v183 custom-only; rename + drag-reorder songs v187)
- Continue improving Spotify integration
- Library redesign / theme & layout rethink
- Auto metadata on add — key/BPM/genre auto-fill, chords/tab links, bulk fill
- Code cleanup — collapse CSS override layers, split practice.js,
  layout check before every push (no rewrite, same look)

- Better calendar (from old app, 2026-12-16) — practice calendar: day navigation, month view, year grid, weekly counter
- Lick editor (from old app) — tab-grid notation, beats, per-lick tuning/notes
- Chord diagrams (from old app) — dot/barre/open-mute editor + library
- Saved tunings list (Manage Tunings) + tuning autocomplete (key autocomplete done v186)
- Global notepads — Creation, Fretboard Mastery, Tone Notes

- Song card view/edit mode (old app: opens read-only chips+progress, Edit reveals tabs) — discussed 2026-12-16
- Wheel picker for section start/end times + section total-duration chip (old card) — discussed 2026-12-16, undecided
- Notes surfaces audit (2026-12-16, later): old pattern clamped preview -> fullscreen view-first serif modal, autosave; pick-list a) fullscreen modal personal/tone, b) clamped previews, c) global notepads Creation/Fretboard/Tone, d) expand button

## Big (multi-session, needs care)
- Another Library version focused on playing + playlist management,
  rather than practice
- Login/sync (Supabase) — phone + PC share one library; covers Privacy
- Privacy: only Andrew uses it (login gate / private by default)
- Song as object — identity / sources / memberships / history refactor
- YouTube playlist mirror

### Discuss first
- App philosophy vs reusability/adaptability (Today, fixed playlists, etc.)
- App complexity & iteration strategy — workflow, testing, structure,
  what to simplify (before/alongside code cleanup)
- Version numbering — currently v183 and climbing fast; decide a scheme
  that survives long-term iteration (e.g. major.minor.patch, or date-based)
  instead of one endless counter

## Verify on phone
- v48+ actually landed (check served version, not just shipped)
- Dim check state reads dim before answering
- Today fits one screen
- Backing tracks are guitar-less now; cover+tabs plays in-app
- Picker search keeps focus
- Spotify Push needs the one-time disconnect/reconnect for write
  permission before first push

## Parked / optional
- Duration picker + jump-to-loop (old card) — Andrew 2026-12-16: not necessary / no need felt yet
- Refine player layout — parked 2026-12-15, player gets the job done for now
- Spotify full-track player (Web Playback SDK) — offered, not picked
- BPM history charts, themes (ear-copy mechanics removed in v63 —
  ear-copying now just means a custom playlist)
- Pocket-amp patch library, app name (see #11)
- Today "jam song" wording leftover, if it still exists
- Muse feedback about approval notifications buzzing his phone while
  on PC — drafted, still unsent, awaiting his go-ahead

- One-tap everything in Practice: section selection/jump and next/back seekers currently take 2 taps; 1 tap should do it. (2026-12-14)
