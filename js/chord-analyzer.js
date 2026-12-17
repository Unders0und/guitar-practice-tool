// Wired in v198 (create-chord naming + chip notes).
// Oolimo-style chord analyzer: fingering -> notes -> intervals ->
// chord-formula matching -> ranked candidate names (inversions/slash
// chords included), with remarks for ambiguous fingerings.
//
// Fingering: array of 6, low string first. null/-1/'x' = muted,
// 0 = open, n = fret n. A string like "x32010" also works (frets >9
// need the array form). Tuning: note names low->high, e.g. "EADGBe"
// (song tuning strings in this app) or ['E','A','D','G','B','E'].
// Accidentals in tuning: "EbAbDbGbBbEb" / "D#G#C#F#A#D#" parse too.

const PC = { C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
  'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10,
  Bb: 10, B: 11, Cb: 11 };
// Preferred spelling per pitch class (common guitar keys).
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const DEGREE = { 0: '1', 1: 'b9', 2: '9', 3: 'b3', 4: '3', 5: '11', 6: 'b5',
  7: '5', 8: '#5', 9: '6', 10: 'b7', 11: '7' };

// Chord formulas as interval sets (pitch classes relative to root).
// `omit` lists intervals that may be missing (usually the 5th) at a
// score penalty, with a remark. Order = simplicity prior for ranking.
const FORMULAS = [
  { suffix: '',        label: 'major',        iv: [0, 4, 7],          omit: [7] },
  { suffix: 'm',       label: 'minor',        iv: [0, 3, 7],          omit: [7] },
  { suffix: '5',       label: 'power chord',  iv: [0, 7] },
  { suffix: 'dim',     label: 'diminished',   iv: [0, 3, 6] },
  { suffix: 'aug',     label: 'augmented',    iv: [0, 4, 8] },
  { suffix: 'sus2',    label: 'sus2',         iv: [0, 2, 7] },
  { suffix: 'sus4',    label: 'sus4',         iv: [0, 5, 7] },
  { suffix: '6',       label: '6',            iv: [0, 4, 7, 9],      omit: [7] },
  { suffix: 'm6',      label: 'minor 6',      iv: [0, 3, 7, 9],      omit: [7] },
  { suffix: '7',       label: 'dominant 7',   iv: [0, 4, 7, 10],     omit: [7] },
  { suffix: 'maj7',    label: 'major 7',      iv: [0, 4, 7, 11],     omit: [7] },
  { suffix: 'm7',      label: 'minor 7',      iv: [0, 3, 7, 10],     omit: [7] },
  { suffix: 'mMaj7',   label: 'minor major 7',iv: [0, 3, 7, 11],     omit: [7] },
  { suffix: 'dim7',    label: 'diminished 7', iv: [0, 3, 6, 9] },
  { suffix: 'm7b5',    label: 'half-diminished 7', iv: [0, 3, 6, 10] },
  { suffix: 'aug7',    label: 'augmented 7',  iv: [0, 4, 8, 10] },
  { suffix: '7sus4',   label: '7sus4',        iv: [0, 5, 7, 10],     omit: [7] },
  { suffix: 'add9',    label: 'add9',         iv: [0, 2, 4, 7],      omit: [7] },
  { suffix: 'madd9',   label: 'minor add9',   iv: [0, 2, 3, 7],      omit: [7] },
  { suffix: '9',       label: 'dominant 9',   iv: [0, 2, 4, 7, 10],  omit: [7] },
  { suffix: 'maj9',    label: 'major 9',      iv: [0, 2, 4, 7, 11],  omit: [7] },
  { suffix: 'm9',      label: 'minor 9',      iv: [0, 2, 3, 7, 10],  omit: [7, 3] },
  { suffix: '11',      label: 'dominant 11',  iv: [0, 2, 4, 5, 7, 10], omit: [7, 4] },
  { suffix: 'm11',     label: 'minor 11',     iv: [0, 2, 3, 5, 7, 10], omit: [7] },
  { suffix: '13',      label: 'dominant 13',  iv: [0, 2, 4, 7, 9, 10], omit: [7, 2] },
  { suffix: '7b9',     label: '7b9',          iv: [0, 1, 4, 7, 10],  omit: [7] },
  { suffix: '7#9',     label: '7#9',          iv: [0, 3, 4, 7, 10],  omit: [7] },
  { suffix: '7b5',     label: '7b5',          iv: [0, 4, 6, 10] },
  { suffix: '7#5',     label: '7#5',          iv: [0, 4, 8, 10] },
  { suffix: 'maj7#5',  label: 'major 7#5',   iv: [0, 4, 8, 11] },
];

// Spell an interval from a root with the correct letter name
// (E major's 3rd is G#, not Ab). Letter steps per interval:
const LETTER_STEPS = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 4, 9: 5, 10: 6, 11: 6 };
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
function spell(root, interval) {
  const rootLetter = NAMES[root][0];
  const letter = LETTERS[(LETTERS.indexOf(rootLetter) + LETTER_STEPS[interval]) % 7];
  let diff = ((root + interval) % 12 - PC[letter] + 18) % 12 - 6;
  return letter + (diff > 0 ? '#'.repeat(diff) : 'b'.repeat(-diff));
}

export function parseTuning(tuning) {
  if (Array.isArray(tuning)) return tuning.map((n) => PC[n]);
  const s = String(tuning || 'EADGBe').trim();
  const parts = s.match(/[A-Ga-g][#b]?/g) || [];
  if (parts.length !== 6) return [4, 9, 2, 7, 11, 4]; // EADGBE
  return parts.map((p) => PC[p[0].toUpperCase() + p.slice(1)]);
}

export function parseFingering(fingering) {
  if (typeof fingering === 'string') {
    return [...fingering.trim()].map((c) =>
      c === 'x' || c === 'X' ? null : Number(c));
  }
  return fingering.map((f) =>
    f === null || f === undefined || f === 'x' || f === 'X' || f < 0 ? null : f);
}

// Returns { notes, bass, candidates: [{name, root, suffix, bass,
// inversion, omitted, score, remarks[]}], remarks[] }
export function analyzeChord(fingering, tuning) {
  const frets = parseFingering(fingering);
  const open = parseTuning(tuning);
  const sounded = frets
    .map((f, i) => (f === null ? null : (open[i] + f) % 12))
    .filter((n) => n !== null);
  if (sounded.length < 2) {
    return { notes: sounded.map((n) => NAMES[n]), bass: null,
      candidates: [], remarks: ['Fewer than two sounded strings — not a chord.'] };
  }
  const bass = sounded[0];
  const pitchSet = [...new Set(sounded)];
  const candidates = [];

  for (let root = 0; root < 12; root++) {
    const rel = new Set(pitchSet.map((n) => (n - root + 12) % 12));
    FORMULAS.forEach((formula, fi) => {
      const iv = new Set(formula.iv);
      // Every sounded note must belong to the formula (no extra notes).
      if (![...rel].every((n) => iv.has(n))) return;
      const missing = formula.iv.filter((n) => !rel.has(n));
      const allowed = new Set(formula.omit || []);
      if (!missing.every((n) => allowed.has(n))) return;
      if (!rel.has(0)) return; // root must sound (rootless = other root's chord)

      let score = 100 - fi;                       // simpler types first
      if (missing.length) score -= 18 * missing.length;
      const bassIv = (bass - root + 12) % 12;
      if (bassIv === 0) score += 30;              // root in bass: strongest
      else if (iv.has(bassIv)) score += 8;        // chord tone in bass
      // Prefer interpretations where bass is a defining tone (3rd/7th).
      if (bassIv === 3 || bassIv === 4) score += 4;

      const inversion = bassIv === 0 ? 'root position'
        : bassIv === 3 || bassIv === 4 ? '1st inversion'
        : bassIv === 7 ? '2nd inversion'
        : bassIv === 10 || bassIv === 11 ? '3rd inversion' : null;
      const name = NAMES[root] + formula.suffix +
        (bassIv === 0 ? '' : '/' + NAMES[bass]);
      const remarks = [];
      if (missing.length) {
        remarks.push('No ' + missing.map((n) => DEGREE[n]).join('/') +
          ' — omitted ' + missing.map((n) => NAMES[(root + n) % 12]).join(', ') + '.');
      }
      if (inversion && inversion !== 'root position') remarks.push(inversion + '.');
      candidates.push({ name, root: NAMES[root], suffix: formula.suffix,
        notes: formula.iv.filter((n) => rel.has(n)).map((n) => spell(root, n)),
        label: formula.label, bass: NAMES[bass], inversion,
        omitted: missing.map((n) => DEGREE[n]), score, remarks });
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const remarks = [];
  const exact = candidates.filter((c) => !c.omitted.length);
  if (exact.length > 1 && exact[0].score - exact[1].score <= 30) {
    remarks.push('Ambiguous fingering: ' +
      exact.slice(0, 3).map((c) => c.name).join(' / ') +
      ' use the same notes — pick by context (key, progression, bass).');
  }
  if (!candidates.length) {
    remarks.push('No standard chord formula matches these notes (' +
      pitchSet.map((n) => NAMES[n]).join(' ') + ').');
  }
  return { notes: sounded.map((n) => NAMES[n]), bass: NAMES[bass],
    candidates: candidates.slice(0, 6), remarks };
}
