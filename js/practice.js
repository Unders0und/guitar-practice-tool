// Practice tab (goal 3: make it easy to practice).
// Split v194: shared state/helpers in practice-state.js, player engine in
// practice-engine.js, rendering in practice-view.js; this file keeps song
// loading + delegated handlers and re-exports the public API for app.js.

import { state, save, uid, songById, updateSong } from './store.js';
import { putAudio, deleteAudio } from './audio-store.js';
import { searchSongs, scoreSongMatch } from './search.js';
import { stepQueue } from './player.js';
import {
  ui, player, buzz, currentSong, practiceOf, persistPractice, defaultAudio,
  parseTime, formatTime, youtubeIdFromUrl, applySetA, applySetB,
} from './practice-state.js';
import {
  ensureBlocks, syncSecFromBlocks, handleBlockInput,
  handleChordAction, chordsBlock, emptyLick, chipUi,
  normalizeSmartSections, effectiveEndSec, parseClock, fmtClock,
  unmappedGaps, materializeGap, transportTarget,
} from './section-blocks.js';
import {
  openChordEditor, closeChordEditor, handleChordEditorAction, handleChordEditorInput, handleChordEditorChange,
} from './song-card.js';
import {
  getTime, getDuration, seek, play, pause, applySpeed, effectiveSpeed, el, syncUI, syncTimeUI,
} from './practice-engine.js';
import {
  renderPractice, refreshSections, pickerListHtml, currentSection,
} from './practice-view.js';

export {
  parseTime, formatTime, youtubeIdFromUrl, applySetA, applySetB,
  loopBackTarget, snapRate, defaultPractice, defaultAudio,
} from './practice-state.js';
export { teardownPractice } from './practice-engine.js';
export { renderPractice } from './practice-view.js';

export function loadPracticeSong(songId, handoff = {}) {
  player.handoff = handoff;
  player.playing = !!handoff.playing;
  player.lastTime = handoff.time || 0;
  player.ended = false;
  player.seekTarget = null;
  state.lastPracticeSongId = songId;
  save();
  ui.pickerOpen = false;
  ui.attachOpen = false;
  ui.addSectionOpen = false;
  closeChordEditor();
  ui.error = '';
  ui.finder = { status: 'idle', results: [], songId: null };
  // Full setup happens in renderPractice -> setupPlayer.
  player.songId = songId;
  player.needsSetup = true;
  const song = songById(songId);
  if (song) {
    const p = practiceOf(song);
    if (p.a != null || p.b != null || p.loop) {
      persistPractice(song, { ...p, a: null, b: null, loop: false });
    }
  }
  if (song && !(song.audio && song.audio.kind) && !ui.autoTried.has(songId)) {
    ui.autoTried.add(songId);
    ui.finder = { status: 'loading', results: [], songId };
    searchSongs([song.artist, song.title].filter(Boolean).join(' '))
      .then(({ results }) => {
        const ranked = [...results].sort(
          (a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a),
        );
        const best = ranked[0];
        if (best && scoreSongMatch(song, best) > 0) {
          attachAudio(song, {
            kind: 'youtube', url: null, youtubeId: best.videoId, fileName: null,
          });
          if (!song.sourceUrl) {
            updateSong(song.id, { sourceUrl: `https://www.youtube.com/watch?v=${best.videoId}` });
          }
        } else {
          ui.finder = { status: 'done', results: ranked, songId };
          if (player.root && player.songId === songId) renderPractice(player.root);
        }
      })
      .catch(() => {
        ui.finder = { status: 'error', results: [], songId };
        if (player.root && player.songId === songId) renderPractice(player.root);
      });
  }
}

// --- Handlers (delegated from app.js) ---

function rerender() {
  if (player.root) renderPractice(player.root);
}

function attachAudio(song, audio) {
  updateSong(song.id, { audio });
  ui.attachOpen = false;
  ui.error = '';
  player.missingFile = false;
  player.needsSetup = true;
  buzz(15);
  rerender();
}

export function handlePracticeAction(action, elBtn) {
  const song = currentSong();
  if (action === 'practice-pick') {
    loadPracticeSong(elBtn.dataset.id);
    buzz(10);
    rerender();
    return;
  }
  if (action === 'practice-picker-toggle') {
    ui.pickerOpen = !ui.pickerOpen;
    rerender();
    return;
  }
  if (!song) return;
  const p = practiceOf(song);

  const chordResult = handleChordAction(song, action, elBtn, save, () => refreshSections(song));
  if (chordResult === true) return;
  // v203: tapping the single chord diagram in NOW PLAYING opens
  // the chord editor overlay (fingering + voicing), same editor
  // as the song card.
  if (chordResult === 'create' || chordResult === 'edit') {
    openChordEditor(song, chipUi.createTarget);
    refreshSections(song);
    return;
  }
  if (handleChordEditorAction(song, action, elBtn, () => refreshSections(song))) return;
  if (action === 'practice-layer') {
    ui.nowLayer = elBtn.dataset.layer || 'play';
    refreshSections(song);
  } else if (action === 'practice-note-seek') {
    seek(parseTime(elBtn.dataset.time) || 0);
  } else if (action === 'practice-restart' || action === 'practice-prev-point'
      || action === 'practice-loop-end' || action === 'practice-next-point') {
    // v221: ⏮/⏭ walk timeline points (beginning, A, B, next A…).
    // Crossing into another section/gap/loop sets A/B to that
    // entry; loop on/off is preserved (v220 rule). Within the
    // same entry it is a plain seek.
    const dir = (action === 'practice-loop-end' || action === 'practice-next-point') ? 1 : -1;
    const target = transportTarget(song, getTime(), dir, getDuration() || undefined, p);
    if (!target) return; // at beginning/end: stay
    if (target.crossed && target.entry) {
      persistPractice(song, { ...p, a: target.entry.startSec,
        b: target.entry.endSec != null && target.entry.endSec > target.entry.startSec
          ? target.entry.endSec : null,
        loop: !!p.loop });
    }
    buzz(12);
    const wasPlaying = player.playing;
    seek(target.time);
    if (wasPlaying) play();
    else setTimeout(() => { if (!player.playing) pause(); }, 350);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-video-size') {
    ui.videoSmall = !ui.videoSmall;
    const wrap = el('.yt-wrap');
    if (wrap) wrap.classList.toggle('small', ui.videoSmall);
    elBtn.textContent = ui.videoSmall ? '⤢ Big' : '⤡ Small';
  } else if (action === 'practice-next') {
    const id = stepQueue(1);
    if (id) { loadPracticeSong(id, { playing: true }); rerender(); }
  } else if (action === 'practice-page') {
    ui.practicePage = parseInt(elBtn.dataset.page, 10) || 0;
    const pages = el('.practice-pages');
    if (pages) pages.style.transform = `translateX(-${ui.practicePage * 100}%)`;
    document.querySelectorAll('.pager-dot').forEach((d, i) =>
      d.classList.toggle('on', i === ui.practicePage));
  } else if (action === 'practice-sections-toggle') {
    ui.sectionsOpen = !ui.sectionsOpen;
    refreshSections(song);
  } else if (action === 'practice-sections-full') {
    ui.sectionsFull = !ui.sectionsFull;
    refreshSections(song);
  } else if (action === 'practice-source-toggle') {
    ui.sourceOpen = !ui.sourceOpen;
    if (ui.sourceOpen) {
      const act = (song.audio || {}).active || 'original';
      ui.sourceTab = act;
      const st = ui[act];
      if (!(st && st.songId === song.id && st.status === 'done')) {
        handlePracticeAction(
          act === 'backing' ? 'practice-source-backing'
            : act === 'cover' ? 'practice-cover-search'
            : 'practice-source-original', elBtn);
        return;
      }
    }
    refreshSections(song);
  } else if (action === 'practice-play') {
    buzz(12);
    if (player.playing) pause(); else play();
  } else if (action === 'practice-back') {
    seek(getTime() - 5);
  } else if (action === 'practice-forward') {
    seek(getTime() + 5);
  } else if (action === 'practice-set-a') {
    persistPractice(song, applySetA(p, getTime()));
    buzz(12);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-set-b') {
    persistPractice(song, applySetB(p, getTime()));
    buzz(12);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-clear-ab') {
    persistPractice(song, { ...p, a: null, b: null });
    buzz(10);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-loop') {
    persistPractice(song, { ...p, loop: !p.loop });
    buzz(12);
    syncUI();
  } else if (action === 'practice-speed-step') {
    const next = Math.min(1.5, Math.max(0.5,
      Math.round((p.speed + 0.05 * parseInt(elBtn.dataset.dir, 10)) * 20) / 20));
    persistPractice(song, { ...p, speed: next });
    const slider = el('.speed-slider');
    if (slider) slider.value = next;
    applySpeed(song);
    syncUI();
  } else if (action === 'practice-speed-chip') {
    const speed = parseFloat(elBtn.dataset.value);
    persistPractice(song, { ...p, speed });
    const slider = el('.speed-slider');
    if (slider) slider.value = speed;
    document.querySelectorAll('.speed-chips .chip').forEach((c) => {
      c.classList.toggle('on', Math.abs(parseFloat(c.dataset.value) - speed) < 0.001);
    });
    applySpeed(song);
    buzz(10);
    syncUI();
  } else if (action === 'section-check') {
    // Same learned toggle as the song card (double-tap).
    const now = Date.now();
    if (ui.lastCheckTap && ui.lastCheckTap.id === elBtn.dataset.id && now - ui.lastCheckTap.at < 400) {
      const sec = song.sections.find((x) => x.id === elBtn.dataset.id);
      if (sec) { sec.learned = !sec.learned; save(); buzz(10); }
      ui.lastCheckTap = { id: null, at: 0 };
      refreshSections(song);
    } else {
      ui.lastCheckTap = { id: elBtn.dataset.id, at: now };
    }
  } else if (action === 'delete-section') {
    // v207: delete from the Practice picker, same as the card.
    const sec = song.sections.find((x) => x.id === elBtn.dataset.id);
    if (!confirm(`Delete "${(sec && sec.name) || 'this section'}"?`)) return;
    song.sections = song.sections.filter((x) => x.id !== elBtn.dataset.id);
    save();
    buzz(10);
    refreshSections(song);
  } else if (action === 'section-drag-handle') {
    // Drag is pointer-driven (wirePracticeSectionDrag); click does nothing.
  } else if (action === 'delete-loop') {
    const sec = song.sections.find((x) => x.id === elBtn.dataset.id);
    const loop = sec && (sec.loops || []).find((l) => l.id === elBtn.dataset.loop);
    if (!confirm(`Delete loop "${(loop && loop.name) || 'this loop'}"?`)) return;
    sec.loops = sec.loops.filter((l) => l.id !== elBtn.dataset.loop);
    save(); buzz(10); refreshSections(song);
  } else if (action === 'practice-loop') {
    const sec = song.sections.find((x) => x.id === elBtn.dataset.id);
    const loop = sec && (sec.loops || []).find((l) => l.id === elBtn.dataset.loop);
    if (!loop) return;
    const start = parseTime(loop.start); const end = parseTime(loop.end);
    persistPractice(song, { ...p, a: start, b: end, loop: true });
    buzz(15); ui.sectionsOpen = false;
    const wasPlaying = player.playing;
    seek(start);
    if (wasPlaying) play(); else setTimeout(() => { if (!player.playing) pause(); }, 350);
    syncUI(); refreshSections(song);
  } else if (action === 'practice-section') {
    normalizeSmartSections(song);
    const sec = song.sections.find((s) => s.id === elBtn.dataset.id);
    if (!sec) return;
    const start = parseTime(sec.start);
    const end = effectiveEndSec(song, sec);
    if (start == null) return;
    persistPractice(song, {
      ...p, a: start, b: end != null && end > start ? end : null, loop: true,
    });
    buzz(15);
    ui.sectionsOpen = false;
    const wasPlaying = player.playing;
    seek(start);
    if (wasPlaying) play();
    else setTimeout(() => { if (!player.playing) pause(); }, 350);
    syncUI();
    refreshSections(song);
  } else if (action === 'practice-gap') {
    // v219: tap an unmapped row = jump there + loop the span.
    const start = Number(elBtn.dataset.start);
    const end = elBtn.dataset.end === '' ? null : Number(elBtn.dataset.end);
    if (!Number.isFinite(start)) return;
    persistPractice(song, { ...p, a: start,
      b: end != null && end > start ? end : null, loop: true });
    buzz(15);
    ui.sectionsOpen = false;
    const wasPlaying = player.playing;
    seek(start);
    if (wasPlaying) play();
    else setTimeout(() => { if (!player.playing) pause(); }, 350);
    syncUI();
    refreshSections(song);
  } else if (action === 'gap-convert') {
    // v219: one tap materializes the gap as a real section.
    const gap = unmappedGaps(song, getDuration() || undefined)
      .find((g) => g.id === elBtn.dataset.id)
      || { startSec: Number(elBtn.dataset.start),
           endSec: elBtn.dataset.end === '' ? null : Number(elBtn.dataset.end) };
    if (!Number.isFinite(gap.startSec)) return;
    materializeGap(song, gap, uid());
    save();
    buzz(15);
    refreshSections(song);
  } else if (action === 'practice-save-section') {
    if (p.a == null || p.b == null) return;
    normalizeSmartSections(song);
    const parent = song.sections.find((sec) => {
      const st = parseTime(sec.start); const en = effectiveEndSec(song, sec);
      return st != null && p.a >= st && (en == null || p.b <= en)
        && !(Math.abs(p.a - st) < 0.5 && en != null && Math.abs(p.b - en) < 0.5);
    });
    if (parent) {
      // Nested = named loop point; shares ALL parent content.
      parent.loops = parent.loops || [];
      parent.loops.push({ id: uid(), name: `${parent.name || 'Section'}.${parent.loops.length + 1}`,
        start: formatTime(p.a), end: formatTime(p.b) });
    } else {
      if (song.sections.some((sec) => Math.abs(parseTime(sec.start) - p.a) < 0.5)
        && !confirm('Another section already starts at this time. Add anyway?')) return;
      const top = song.sections.length;
      song.sections.push({ id: uid(), name: String(top + 1).padStart(2, '0'),
        start: formatTime(p.a), end: formatTime(p.b), loops: [] });
    }
    normalizeSmartSections(song);
    save();
    persistPractice(song, { ...p, a: p.b, b: null });
    buzz(15);
    rerender();
  } else if (action === 'practice-add-section-open') {
    ui.addSectionOpen = true;
    ui.sectionsOpen = true;
    refreshSections(song);
    const input = el('.practice-add-section-form input');
    if (input) input.focus();
  } else if (action === 'practice-add-section-cancel') {
    ui.addSectionOpen = false;
    refreshSections(song);
  } else if (action === 'practice-attach-toggle') {
    ui.attachOpen = !ui.attachOpen;
    ui.error = '';
    rerender();
  } else if (action === 'practice-source-original') {
    const prevTab_original = ui.sourceTab; ui.sourceTab = 'original';
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (false) {
    } else if (prevTab_original === 'original' && ui.original.songId === song.id && ui.original.status === 'done') {
      ui.original = { status: 'idle', results: [], songId: null };
      rerender();
    } else if (ui.original.songId === song.id && ui.original.status === 'done') {
      rerender();
    } else {
      ui.original = { status: 'loading', results: [], songId: song.id };
      rerender();
      searchSongs([song.artist, song.title].filter(Boolean).join(' '))
        .then(({ results }) => {
          const ranked = [...results].sort(
            (a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a),
          );
          ui.original = { status: 'done', results: ranked, songId: song.id };
          rerender();
        })
        .catch(() => {
          ui.original = { status: 'error', results: [], songId: song.id };
          rerender();
        });
    }
  } else if (action === 'practice-source-backing') {
    const prevTab_backing = ui.sourceTab; ui.sourceTab = 'backing';
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (false) {
    } else if (prevTab_backing === 'backing' && ui.backing.songId === song.id && ui.backing.status === 'done') {
      ui.backing = { status: 'idle', results: [], songId: null };
      rerender();
    } else if (ui.backing.songId === song.id && ui.backing.status === 'done') {
      rerender();
    } else if (!ui.backingSearch) {
      ui.backingSearch = true;
      ui.backing = { status: 'loading', results: [], songId: song.id };
      rerender();
      searchSongs(`${[song.artist, song.title].filter(Boolean).join(' ')} guitar backing track`)
        .then(({ results }) => {
          ui.backingSearch = false;
          const ranked = [...results].sort((a, b) => {
            const bonus = (r) => (/backing track/i.test(r.title) ? 12 : 0)
              + (/no guitar|without guitar|guitarless|minus guitar/i.test(r.title) ? 8 : 0)
              + (/guitar/i.test(r.title) ? 4 : 0)
              - (/drumless|no drums|without drums|minus drums|no bass|bassless|vocalless|no vocals/i.test(r.title) ? 40 : 0);
            return (scoreSongMatch(song, b) + bonus(b)) - (scoreSongMatch(song, a) + bonus(a));
          });
          ui.backing = { status: 'done', results: ranked, songId: song.id };
          rerender();
        })
        .catch(() => {
          ui.backingSearch = false;
          ui.backing = { status: 'error', results: [], songId: song.id };
          rerender();
        });
    }
  } else if (action === 'practice-attach-original') {
    ui.sourceOpen = false; ui.sourceTab = null;
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    ui.original = { status: 'idle', results: [], songId: null };
    attachAudio(song, { ...audio, youtubeId: elBtn.dataset.id, active: 'original' });
  } else if (action === 'practice-attach-backing') {
    ui.sourceOpen = false; ui.sourceTab = null;
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    ui.backing = { status: 'idle', results: [], songId: null };
    attachAudio(song, { ...audio, backingId: elBtn.dataset.id, active: 'backing' });
  } else if (action === 'practice-backing-refind') {
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    updateSong(song.id, { audio: { ...audio, backingId: null, coverId: null, active: 'original' } });
    handlePracticeAction('practice-source-backing', elBtn);
  } else if (action === 'practice-cover-search') {
    const prevTab_cover = ui.sourceTab; ui.sourceTab = 'cover';
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (prevTab_cover === 'cover' && ui.cover.songId === song.id && ui.cover.status === 'done') {
      ui.cover = { status: 'idle', results: [], songId: null };
      rerender();
      return;
    }
    if (ui.cover.songId === song.id && ui.cover.status === 'done') { rerender(); return; }
    ui.cover = { status: 'loading', results: [], songId: song.id };
    rerender();
    searchSongs(`${[song.artist, song.title].filter(Boolean).join(' ')} guitar cover tab`)
      .then(({ results }) => {
        if (ui.cover.songId !== song.id) return;
        const ranked = [...results].sort((a, b) => {
          const bonus = (r) => (/\btab\b|tabs|tablature/i.test(r.title) ? 8 : 0)
            + (/cover/i.test(r.title) ? 5 : 0);
          return (scoreSongMatch(song, b) + bonus(b)) - (scoreSongMatch(song, a) + bonus(a));
        });
        ui.cover = { status: 'done', results: ranked, songId: song.id };
        rerender();
      })
      .catch(() => {
        if (ui.cover.songId !== song.id) return;
        ui.cover = { status: 'error', results: [], songId: song.id };
        rerender();
      });
  } else if (action === 'practice-attach-cover') {
    ui.sourceOpen = false; ui.sourceTab = null;
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    ui.cover = { status: 'idle', results: [], songId: null };
    attachAudio(song, { ...audio, coverId: elBtn.dataset.id, active: 'cover' });
  } else if (action === 'practice-find-audio') {
    ui.finder = { status: 'loading', results: [], songId: song.id };
    rerender();
    const query = [song.artist, song.title].filter(Boolean).join(' ');
    searchSongs(query).then(({ results }) => {
      if (ui.finder.songId !== song.id) return;
      ui.finder = {
        status: 'done', songId: song.id,
        results: [...results].sort((a, b) => scoreSongMatch(song, b) - scoreSongMatch(song, a)),
      };
      rerender();
    }).catch(() => {
      if (ui.finder.songId !== song.id) return;
      ui.finder = { status: 'error', results: [], songId: song.id };
      rerender();
    });
  } else if (action === 'practice-attach-yt') {
    attachAudio(song, { kind: 'youtube', url: null, youtubeId: elBtn.dataset.id, fileName: null });
    if (!song.sourceUrl) updateSong(song.id, { sourceUrl: `https://www.youtube.com/watch?v=${elBtn.dataset.id}` });
  } else if (action === 'practice-use-source') {
    const id = youtubeIdFromUrl(song.sourceUrl);
    if (id) attachAudio(song, { kind: 'youtube', url: null, youtubeId: id, fileName: null });
  } else if (action === 'practice-remove-audio') {
    const audio = { ...defaultAudio(), ...(song.audio || {}) };
    if (audio.kind === 'file') deleteAudio(song.id).catch(() => {});
    attachAudio(song, defaultAudio());
  }
}

export function handlePracticeSubmit(form) {
  const song = currentSong();
  if (!song) return;
  if (form.classList.contains('practice-url-form')) {
    const url = form.elements.url.value.trim();
    if (!url) return;
    const ytId = youtubeIdFromUrl(url);
    if (ytId) {
      attachAudio(song, { kind: 'youtube', url: null, youtubeId: ytId, fileName: null });
    } else {
      attachAudio(song, {
        kind: 'url',
        url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
        youtubeId: null,
        fileName: null,
      });
    }
  } else if (form.classList.contains('practice-yt-form')) {
    const id = youtubeIdFromUrl(form.elements.url.value);
    if (!id) {
      ui.error = "That doesn't look like a YouTube link.";
      rerender();
      return;
    }
    attachAudio(song, { kind: 'youtube', url: null, youtubeId: id, fileName: null });
  } else if (form.classList.contains('practice-add-section-form')) {
    const name = form.elements.name.value.trim() || 'Section';
    const startSec = parseClock(form.elements.start && form.elements.start.value);
    const start = startSec != null ? startSec : getTime();
    normalizeSmartSections(song);
    if (song.sections.some((sec) => Math.abs(parseTime(sec.start) - start) < 0.5)
      && !confirm('Another section already starts at this time. Add anyway?')) return;
    song.sections.push({ id: uid(), name, start: formatTime(start), end: '', loops: [] });
    normalizeSmartSections(song);
    save();
    ui.addSectionOpen = false;
    buzz(15);
    refreshSections(song);
  }
}

export function getPracticePlayback() {
  return {
    songId: player.songId,
    playing: player.playing,
    time: getTime(),
  };
}

export function handlePracticeInput(target) {
  if (handleChordEditorInput(target, currentSong())) return;
  if (target.dataset && target.dataset.blockSection) {
    handleBlockInput(currentSong(), target, save);
    return;
  }
  if (target.classList.contains('practice-search')) {
    ui.search = target.value;
    const list = el('.practice-picker-list');
    if (list) list.innerHTML = pickerListHtml();
  } else if (target.classList.contains('speed-slider')) {
    const song = currentSong();
    if (!song) return;
    const speed = parseFloat(target.value);
    persistPractice(song, { ...practiceOf(song), speed });
    applySpeed(song);
    const speedVal = el('.speed-value');
    if (speedVal) speedVal.textContent = `${effectiveSpeed(song).toFixed(2)}×`;
    document.querySelectorAll('.speed-chips .chip').forEach((c) => {
      c.classList.toggle('on', Math.abs(parseFloat(c.dataset.value) - speed) < 0.001);
    });
  }
}

export async function handlePracticeChange(target) {
  if (handleChordEditorChange(target)) return;
  if (!target.classList.contains('practice-file')) return;
  const song = currentSong();
  const file = target.files && target.files[0];
  if (!song || !file) return;
  try {
    await putAudio(song.id, file);
    attachAudio(song, {
      kind: 'file', url: null, youtubeId: null, fileName: file.name,
    });
  } catch {
    ui.error = 'Could not store that file on this device.';
    rerender();
  }
}
