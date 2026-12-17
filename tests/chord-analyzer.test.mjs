// Prototype test: node tests/chord-analyzer.test.mjs
import { analyzeChord } from '../js/chord-analyzer.js';

// [fingering, expected top candidate, also-expected in candidates]
const CASES = [
  // Open / barre triads
  ['x32010', 'C'], ['320003', 'G'], ['x02210', 'Am'], ['022000', 'Em'],
  ['xx0232', 'D'], ['133211', 'F'], ['x24432', 'Bm'], ['022100', 'E'],
  ['x02220', 'A'], ['xx0231', 'Dm'], ['x13331', 'Bb'], ['244222', 'F#m'],
  // 7ths
  ['320001', 'G7'], ['x02010', 'Am7', 'C6/A'], ['x32000', 'Cmaj7'],
  ['020100', 'E7'], ['xx0212', 'D7'], ['x21202', 'B7'],
  // sus / add
  ['x02230', 'Asus4'], ['x32030', 'Cadd9'], ['xx0230', 'Dsus2'],
  ['x02200', 'Asus2'],
  // dim / aug
  ['x2343x', 'Bdim'], ['x32110', 'Caug'], ['x4545x', 'C#m7b5'],
  // Slash / inversions
  ['x20003', 'G/B'], ['200232', 'D/F#'],
  // Jazz-ish (verified note sets)
  ['xx3210', 'Fmaj7'],            // F A C E
  [[null, 5, 3, 5, 5, 5], 'Dm9'], // D F C E A — full Dm9, no omission
  ['320201', 'G9'],               // G B D A B F
  // Ambiguous: same notes, bass decides ranking, both must appear
  ['x32210', 'Am/C', 'C6'],       // C E A C E: no G, so Am/C exact, C6 omits 5th
  ['xx0210', null, 'Dm9'],        // D A C E: Dm9(no 3rd) vs C/D etc.
];

let pass = 0, fail = 0;
for (const [fingering, expected, also] of CASES) {
  const r = analyzeChord(fingering);
  const names = r.candidates.map((c) => c.name);
  const topOk = expected === null || names[0] === expected;
  const alsoOk = !also || names.some((n) => n.startsWith(also));
  const ok = topOk && alsoOk;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${JSON.stringify(fingering)}` +
    ` notes=${r.notes.join(' ')} -> ${names.join(', ') || '(none)'}` +
    (expected ? `  [expected top: ${expected}]` : '') +
    (also ? `  [also: ${also}]` : ''));
  for (const m of r.remarks) console.log(`     remark: ${m}`);
  const top = r.candidates[0];
  if (top && top.remarks.length) console.log(`     top remarks: ${top.remarks.join(' ')}`);
}
console.log(`\n${pass} passed, ${fail} failed, ${CASES.length} cases`);
process.exit(fail ? 1 : 0);
