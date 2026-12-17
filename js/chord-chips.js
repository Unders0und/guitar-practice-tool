// Chord chips (v198): chord name parsing + curated voicings.
// Oolimo-style: name -> hand-curated open shapes + moveable
// (E/A/D-shape) grips transposed by algorithm. Voicing order:
// open/must-know first, then moveable by position (lowest first).
// A chip is { name, voicing: { frets: [6], custom?: true } } stored
// on the section, so voicing choices are per-song by construction.
// Frets: null = muted, 0 = open, n = fret n (low string first).

const PC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
const OPEN_PC = [4, 9, 2, 7, 11, 4]; // E A D G B e

const SUFFIX_ALIASES = {
  '': '', maj: '', M: '', major: '',
  m: 'm', min: 'm', '-': 'm', minor: 'm',
  5: '5', 6: '6', m6: 'm6', min6: 'm6',
  7: '7', maj7: 'maj7', M7: 'maj7', 'Δ7': 'maj7', ma7: 'maj7',
  m7: 'm7', min7: 'm7', mMaj7: 'mMaj7', mmaj7: 'mMaj7', mM7: 'mMaj7',
  9: '9', maj9: 'maj9', M9: 'maj9', m9: 'm9', min9: 'm9',
  11: '11', m11: 'm11', 13: '13',
  add9: 'add9', add2: 'add9', madd9: 'madd9',
  sus: 'sus4', sus4: 'sus4', sus2: 'sus2',
  '7sus4': '7sus4', sus7: '7sus4',
  dim: 'dim', '°': 'dim', dim7: 'dim7', '°7': 'dim7',
  aug: 'aug', '+': 'aug',
  m7b5: 'm7b5', 'ø': 'm7b5', 'ø7': 'm7b5', halfdim: 'm7b5',
  '7b9': '7b9', '7#9': '7#9', '7b5': '7b5', '7#5': '7#5',
};

// Parse "Am", "F#m7", "Bb/D", "Cadd9" -> {root, rootPc, suffix, bass,
// bassPc, name} with normalized suffix, or null when not a chord name.
export function parseChordName(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, '');
  const m = s.match(/^([A-Ga-g])(#|b)?([^/]*)(?:\/([A-Ga-g])(#|b)?)?$/);
  if (!m) return null;
  const root = m[1].toUpperCase() + (m[2] || '');
  if (!(root in PC)) return null;
  const suffixRaw = m[3] || '';
  if (!(suffixRaw in SUFFIX_ALIASES)) return null;
  const suffix = SUFFIX_ALIASES[suffixRaw];
  let bass = null; let bassPc = null;
  if (m[4]) {
    bass = m[4].toUpperCase() + (m[5] || '');
    if (!(bass in PC)) return null;
    bassPc = PC[bass];
  }
  return { root, rootPc: PC[root], suffix, bass, bassPc,
    name: root + suffix + (bass ? `/${bass}` : '') };
}

const f = (s) => [...s].map((c) => (c === 'x' ? null : Number(c)));

// Curated open-position shapes, keyed `${rootPc}:${suffix}`.
const OPEN_SHAPES = {};
// v210: barre is NEVER inferred from a fingering. Preset voicings
// carry their barre explicitly (here / MOVEABLE barre families);
// custom fingerings render a barre only if Andrew activated it.
function open(root, suffix, shape, barre) {
  OPEN_SHAPES[`${PC[root]}:${suffix}`] = { frets: f(shape), ...(barre ? { barres: [barre] } : {}) };
}
open('C', '', 'x32010'); open('A', '', 'x02220'); open('G', '', '320003');
open('E', '', '022100'); open('D', '', 'xx0232'); open('F', '', '133211', { fret: 1, fromStr: 0, toStr: 5 });
open('B', '', 'x24442', { fret: 2, fromStr: 1, toStr: 5 });
open('A', 'm', 'x02210'); open('E', 'm', '022000'); open('D', 'm', 'xx0231');
open('B', 'm', 'x24432', { fret: 2, fromStr: 1, toStr: 5 });
open('F#', 'm', '244222', { fret: 2, fromStr: 0, toStr: 5 });
open('A', '7', 'x02020'); open('E', '7', '020100'); open('D', '7', 'xx0212');
open('G', '7', '320001'); open('B', '7', 'x21202'); open('C', '7', 'x32310');
open('C', 'maj7', 'x32000'); open('A', 'maj7', 'x02120');
open('D', 'maj7', 'xx0222'); open('F', 'maj7', 'xx3210');
open('G', 'maj7', '320002'); open('E', 'maj7', '021100');
open('A', 'm7', 'x02010'); open('E', 'm7', '020000');
open('D', 'm7', 'xx0211'); open('B', 'm7', 'x24232');
open('A', 'sus4', 'x02230'); open('D', 'sus4', 'xx0233');
open('E', 'sus4', '022200'); open('G', 'sus4', '330013');
open('A', 'sus2', 'x02200'); open('D', 'sus2', 'xx0230');
open('E', 'sus2', '024400');
open('C', 'add9', 'x32030'); open('G', 'add9', '320203');
open('A', 'add9', 'x02420');
open('C', '6', 'x32210'); open('A', '6', 'x02222');
open('G', '6', '320000'); open('E', '6', '022120');
open('A', 'm6', 'x02212'); open('E', 'm6', '022020');
open('B', 'dim', 'x2343x'); open('D', 'dim', 'xx0131');
open('C', 'aug', 'x32110'); open('E', 'aug', '032110');
open('B', 'm7b5', 'x2323x');
open('G', '9', '320201'); open('E', '9', '020102'); open('A', '9', 'x02423');
open('A', 'm9', 'x02413'); open('E', 'm9', '024030');
open('E', '5', '022xxx'); open('A', '5', 'x022xx'); open('D', '5', 'xx023x');

// Moveable grips: offsets from the root fret, root on string 0 (E
// shape), 1 (A shape) or 2 (D shape). null = muted.
const N = null;
const MOVEABLE = {
  '':     [[0,2,2,1,0,0], [N,0,2,2,2,0], [N,N,0,2,3,2]],
  m:      [[0,2,2,0,0,0], [N,0,2,2,1,0], [N,N,0,2,3,1]],
  5:      [[0,2,2,N,N,N], [N,0,2,2,N,N], [N,N,0,2,3,N]],
  6:      [[0,2,2,1,2,0], [N,0,2,2,2,2], [N,N,0,2,0,2]],
  m6:     [[0,2,2,0,2,0], [N,0,2,2,1,2], [N,N,0,2,0,1]],
  7:      [[0,2,0,1,0,0], [N,0,2,0,2,0], [N,N,0,2,1,2]],
  maj7:   [[0,2,1,1,0,0], [N,0,2,1,2,0], [N,N,0,2,2,2]],
  m7:     [[0,2,0,0,0,0], [N,0,2,0,1,0], [N,N,0,2,1,1]],
  mMaj7:  [[0,2,1,0,0,0], [N,0,2,1,1,0], [N,N,0,2,2,1]],
  sus4:   [[0,2,2,2,0,0], [N,0,2,2,3,0], [N,N,0,2,3,3]],
  sus2:   [[N,0,2,2,0,0], [N,N,0,2,3,0]],
  add9:   [[0,2,2,1,0,2], [N,0,2,4,2,0]],
  madd9:  [[0,2,2,0,0,2], [N,0,2,4,1,0]],
  9:      [[0,2,0,1,0,2], [N,0,2,4,2,3]],
  maj9:   [[0,2,1,1,0,2], [N,0,2,4,2,4]],
  m9:     [[0,2,0,0,0,2], [N,0,2,4,1,3]],
  dim:    [[N,0,1,2,1,N], [N,N,0,1,3,1]],
  aug:    [[0,3,2,1,1,0], [N,0,3,2,2,1], [N,N,0,3,3,2]],
  m7b5:   [[0,1,2,0,3,N], [N,0,1,0,1,N], [N,N,0,1,1,1]],
  dim7:   [[0,1,2,0,2,N], [N,0,1,2,1,2], [N,N,0,1,0,1]],
  '7sus4': [[0,2,0,2,0,0], [N,0,2,0,3,0], [N,N,0,2,1,3]],
  '7b9':  [[0,2,0,1,0,1], [N,0,2,3,2,3]],
  '7#9':  [[0,N,0,1,3,3], [N,0,2,5,2,3]],
  '7b5':  [[0,1,2,1,3,N], [N,0,1,0,2,N]],
  '7#5':  [[0,3,2,1,3,N], [N,0,3,0,2,1]],
  11:     [[0,2,0,2,0,2]],
  m11:    [[0,0,2,0,3,2]],
  13:     [[0,2,0,1,2,2], [N,0,2,0,2,2]],
};
const ROOT_STRING = { 0: 0, 1: 1, 2: 2 }; // shape index -> root string,
// except sus2/add9 families whose first shape is A-shape; handled below.
const SHAPE_ROOT_STRING = {
  sus2: [1, 2], dim: [1, 2],
};

// Classic E/A-shape barre families: shape 0 barres strings 0-5,
// shape 1 barres 1-5, D-shape (2) never. Other grips (dim/aug/
// jazz alterations, power chords, sus2) carry no preset barre.
const BARRE_FAMILIES = new Set(['', 'm', '6', 'm6', '7', 'maj7', 'm7',
  'mMaj7', 'sus4', '7sus4', 'add9', 'madd9', '9', 'maj9', 'm9',
  '11', 'm11', '13']);

function transpose(shape, rootString, rootPc, suffix, shapeIdx) {
  const rootFret = (rootPc - OPEN_PC[rootString] + 12) % 12;
  const frets = shape.map((off) => (off === null ? null : rootFret + off));
  const sounded = frets.filter((x) => x !== null);
  if (Math.max(...sounded) > 15) return null;
  const pos = sounded.filter((x) => x > 0);
  if (pos.length && Math.max(...pos) - Math.min(...pos) > 5) return null;
  const barres = BARRE_FAMILIES.has(suffix) && rootFret >= 1 && shapeIdx <= 1
    ? [{ fret: rootFret, fromStr: shapeIdx, toStr: 5 }] : undefined;
  return { frets, ...(barres ? { barres } : {}) };
}

const bassPcOf = (frets) => {
  const i = frets.findIndex((x) => x !== null);
  return i < 0 ? null : (OPEN_PC[i] + frets[i]) % 12;
};

// All curated voicings for a parsed chord, best first:
// [{frets, kind:'open'|'moveable'}]. Slash chords get bass-adjusted
// variants of the base voicings.
export function voicingsFor(parsed) {
  if (!parsed) return [];
  const out = [];
  const seen = new Set();
  const push = (voicing, kind) => {
    if (!voicing) return;
    const { frets, barres } = voicing;
    const key = frets.map((x) => (x === null ? 'x' : x)).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ frets, kind, ...(barres ? { barres } : {}) });
  };
  push(OPEN_SHAPES[`${parsed.rootPc}:${parsed.suffix}`], 'open');
  const shapes = MOVEABLE[parsed.suffix] || [];
  const rootStrings = SHAPE_ROOT_STRING[parsed.suffix]
    || shapes.map((_, i) => ROOT_STRING[i] ?? 0);
  const moveable = shapes
    .map((shape, i) => transpose(shape, rootStrings[i], parsed.rootPc, parsed.suffix, i))
    .filter(Boolean)
    .sort((a, b) => Math.max(...a.frets.filter((x) => x !== null))
      - Math.max(...b.frets.filter((x) => x !== null)));
  moveable.forEach((voicing) => push(voicing, 'moveable'));

  if (parsed.bassPc === null || parsed.bassPc === parsed.rootPc) return out;
  // Slash chord: keep voicings already bassed right, else re-bass a
  // base voicing by putting the bass note on a low string (0..5).
  const slashed = [];
  const seenSlash = new Set();
  const pushSlash = (frets, kind, barres) => {
    const key = frets.map((x) => (x === null ? 'x' : x)).join(',');
    if (seenSlash.has(key) || bassPcOf(frets) !== parsed.bassPc) return;
    seenSlash.add(key);
    slashed.push({ frets, kind, ...(barres && barres.length ? { barres } : {}) });
  };
  out.forEach(({ frets, kind, barres }) => {
    if (bassPcOf(frets) === parsed.bassPc) pushSlash(frets, kind, barres);
  });
  out.forEach(({ frets, kind, barres }) => {
    for (let s = 0; s <= 2; s++) {
      const fret = (parsed.bassPc - OPEN_PC[s] + 12) % 12;
      if (fret > 5) continue;
      const variant = frets.map((x, i) => (i < s ? null : i === s ? fret : x));
      // Keep the grip playable: no sounded fret far from the bass.
      const pos = variant.filter((x) => x !== null && x > 0);
      if (pos.length && (Math.max(...pos) - Math.min(...pos) > 5 || Math.max(...pos) > fret + 5)) continue;
      // Re-bassing mutes strings before s: shrink/drop the barre.
      const adj = (barres || []).map((b) => ({ ...b, fromStr: Math.max(b.fromStr, s) }))
        .filter((b) => b.toStr - b.fromStr >= 1);
      pushSlash(variant, kind, adj);
      break;
    }
  });
  return slashed.length ? slashed : out;
}

export function defaultVoicing(parsed) {
  const [first] = voicingsFor(parsed);
  return first ? { frets: [...first.frets],
    ...(first.barres ? { barres: first.barres.map((b) => ({ ...b })) } : {}) } : null;
}

export function makeChip(name) {
  const parsed = parseChordName(name);
  if (!parsed) return null;
  return { name: parsed.name, voicing: defaultVoicing(parsed) };
}

// Split typed/migrated chord text into chips + leftover tokens that
// don't parse as chord names (kept as text, never lost).
export function parseChordText(text) {
  const chips = [];
  const leftover = [];
  String(text || '').split(/[\s,;|]+/).filter((t) => t && !/^[-–—]+$/.test(t)).forEach((token) => {
    const parts = token.split(/[-–—]+/).filter(Boolean);
    if (parts.length > 1 && parts.every((p) => parseChordName(p))) {
      parts.forEach((p) => chips.push(makeChip(p)));
      return;
    }
    const chip = makeChip(token.replace(/^[([{"']+|[)\]}"'.]+$/g, ''));
    if (chip) chips.push(chip);
    else leftover.push(token);
  });
  return { chips, leftover };
}

// Voicing cycle list for a chip: custom fingering first (when set),
// then curated voicings that differ from it.
export function chipVoicings(chip) {
  const parsed = parseChordName(chip.name);
  const curated = voicingsFor(parsed).map((v) => ({ frets: v.frets, kind: v.kind, ...(v.barres ? { barres: v.barres } : {}) }));
  const cur = chip.voicing && chip.voicing.frets;
  if (cur && chip.voicing.custom) {
    const key = cur.join(',');
    return [{ frets: cur, kind: 'custom', barres: chip.voicing.barres },
      ...curated.filter((v) => v.frets.join(',') !== key)];
  }
  return curated;
}

export function chipVoicingIndex(chip) {
  const list = chipVoicings(chip);
  const cur = chip.voicing && chip.voicing.frets;
  if (!cur) return 0;
  const idx = list.findIndex((v) => v.frets.join(',') === cur.join(','));
  return idx >= 0 ? idx : 0;
}

// v214: curated chord names for editor quick-search suggestions.
const CURATED_ROOTS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const CURATED_SUFFIXES = ['', 'm', '5', '6', 'm6', '7', 'maj7', 'm7', 'mMaj7',
  '9', 'maj9', 'm9', '11', 'm11', '13', 'add9', 'madd9', 'sus4', 'sus2',
  '7sus4', 'dim', 'dim7', 'aug', 'm7b5', '7b9', '7#9', '7b5', '7#5'];
export function curatedChordNames(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (const root of CURATED_ROOTS) {
    for (const suffix of CURATED_SUFFIXES) {
      const name = root + suffix;
      if (name.toLowerCase().startsWith(q) && name.toLowerCase() !== q) out.push(name);
      if (out.length >= 12) return out;
    }
  }
  return out;
}
