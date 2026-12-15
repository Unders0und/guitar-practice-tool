# Roadmap (Andrew, 2026-12-13)

## Done same night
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

## Next
1. Login/sync (Supabase recommended): cloud truth, local cache,
   last-write-wins, phone + PC share one library
2. ~~Rethink filters and sorting~~ — done 2026-12-14 (v52–v55)
3. ~~Rethink play button / Spotify button~~ — mostly done 2026-12-14
   (tracklist play buttons gone v56, song-card Spotify embed gone v63)
4. ~~Rethink song card layout entirely~~ — done 2026-12-14 (v63)
5. Rethink library theme and layout (maybe)
6. Song as object: identity / sources / memberships / history
7. YouTube playlist mirror
8. ~~Export/import whole library~~ — done 2026-12-14 (v119, Library → Playlists & sync)
9. Cool inspiring pictures in the app
10. Privacy: only Andrew uses it (login gate / private by default)
11. ~~Logo and app name rethink~~ — done 2026-12-14: GUITAR PLAYER, six diagonal split strings + pickups, cyberpunk grid/glitch (v122)
12. ~~Real app icons~~ — done 2026-12-14 (v122): logo.svg + regenerated icon-192/icon-512 PNGs from the GUITAR PLAYER logo, wired in manifest
13. ~~Improve the player experience~~ — done 2026-12-14 (v64–v76:
    mini-player + queue, tap loads paused, Play all, next/prev autoplay,
    synced state, Practice redesign with integrated notes/sections)
14. Auto metadata on add — key/BPM/genre auto-fill, chords/tab
    best-match links, bulk fill (Andrew 2026-12-14)

## Verify on phone
- v48+ actually landed (check served version, not just shipped)
- Dim check state reads dim before answering
- Today fits one screen
- Backing tracks are guitar-less now; cover+tabs plays in-app
- Picker search keeps focus
- Spotify Push needs the one-time disconnect/reconnect for write
  permission before first push

## Parked / optional
- Spotify full-track player (Web Playback SDK) — offered, not picked
- BPM history charts, themes (ear-copy mechanics removed in v63 —
  ear-copying now just means a custom playlist)
- Pocket-amp patch library, app name (see #11)
- Today "jam song" wording leftover, if it still exists
- Muse feedback about approval notifications buzzing his phone while
  on PC — drafted, still unsent, awaiting his go-ahead

- One-tap everything in Practice: section selection/jump and next/back seekers currently take 2 taps; 1 tap should do it. (2026-12-14)

## Next additions (2026-12-14)
15. Simplify Spotify mechanics (Andrew 2026-12-14): app is the main way
    of managing playlists now; Spotify was one-time setup. Keep push /
    occasional import, demote the rest. Started v131 (rotation picker
    shows no Spotify playlist lines).

## Code cleanup (added 2026-12-14)
Collapse styles.css override layers into one clean stylesheet, split practice.js
(player / sections / sources), add a layout check run before every push.
Same app, same look — no rewrite. Reason: appended CSS overrides fighting each
other caused repeated alignment fixes not applying (v142–v174 saga).

## Discuss: app complexity & iteration strategy (added 2026-12-14)
Sit down and discuss how complex the app is getting and the most efficient
strategy to keep iterating — workflow, testing, structure, what to simplify.
Do this before/alongside the code cleanup above.

## Today defaults to middle (added 2026-12-14)
Fix Today navigation/render so it always defaults to the middle the way it was
the first time — close any open cards when switching back to the tab.

## Refine player layout (added 2026-12-14)
Further polish of the Practice player layout.
