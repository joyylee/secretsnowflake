import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  randomDerangement, drawAssignments, isDerangementOf, randomInt, newDrawId, organizerKey, organizerProof,
  swapAssignments,
} from '../js/draw.js';
import { organizerKey as nodeOrganizerKey, proofFor as nodeProofFor } from './rules-env.mjs';

test('randomDerangement: permutation with no fixed point, n = 2..30', () => {
  for (let n = 2; n <= 30; n++) {
    for (let trial = 0; trial < 200; trial++) {
      const p = randomDerangement(n);
      assert.equal(p.length, n);
      assert.deepEqual([...p].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i), `not a permutation: ${p}`);
      p.forEach((v, i) => assert.notEqual(v, i, `self-assignment at ${i}: ${p}`));
    }
  }
});

test('randomDerangement: n = 2 is always the swap', () => {
  for (let i = 0; i < 50; i++) assert.deepEqual(randomDerangement(2), [1, 0]);
});

for (const n of [0, 1, 1.5, -3, '4']) {
  test(`randomDerangement: rejects n = ${JSON.stringify(n)}`, () => {
    assert.throws(() => randomDerangement(n), RangeError);
  });
}

test('drawAssignments: maps every id to another id, as a permutation', () => {
  const ids = ['a1', 'b2', 'c3', 'd4', 'e5'];
  for (let i = 0; i < 200; i++) {
    const a = drawAssignments(ids);
    assert.ok(isDerangementOf(ids, a), JSON.stringify(a));
  }
});

test('drawAssignments: duplicate ids are rejected', () => {
  assert.throws(() => drawAssignments(['a', 'b', 'a']));
});

test('isDerangementOf: rejects self, duplicates, missing and foreign ids', () => {
  const ids = ['a', 'b', 'c'];
  assert.ok(isDerangementOf(ids, { a: 'b', b: 'c', c: 'a' }));
  assert.ok(!isDerangementOf(ids, { a: 'a', b: 'c', c: 'b' }));
  assert.ok(!isDerangementOf(ids, { a: 'b', b: 'a', c: 'a' }));
  assert.ok(!isDerangementOf(ids, { a: 'b', b: 'a' }));
  assert.ok(!isDerangementOf(ids, { a: 'b', b: 'x', c: 'a' }));
});

test('swapAssignments: the new person takes the old one\'s place on both sides; every other match stays', () => {
  for (let n = 2; n <= 30; n++) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    for (let trial = 0; trial < 20; trial++) {
      const before = drawAssignments(ids);
      const old = ids[randomInt(n)];
      const after = swapAssignments(before, old, 'pNew');
      const newIds = ids.map((id) => (id === old ? 'pNew' : id));
      assert.ok(isDerangementOf(newIds, after), JSON.stringify(after));
      const giverOfOld = ids.find((g) => before[g] === old);
      assert.equal(after[giverOfOld], 'pNew');
      assert.equal(after.pNew, before[old]);
      assert.equal(old in after, false);
      for (const g of ids.filter((id) => id !== old && id !== giverOfOld)) assert.equal(after[g], before[g], `${g} moved`);
    }
  }
});

test('swapAssignments: refuses an old id not in the draw and a new id already in it', () => {
  assert.throws(() => swapAssignments({ a: 'b', b: 'a' }, 'x', 'e'), /not in the draw/);
  assert.throws(() => swapAssignments({ a: 'b', b: 'c', c: 'a' }, 'a', 'b'), /already in the draw/);
});

// n = 4 has 9 derangements: 6 four-cycles and 3 pairs of swaps.
function chiSquare(sample, draws) {
  const counts = new Map();
  for (let i = 0; i < draws; i++) {
    const key = sample().join('');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const expected = draws / 9;
  let chi = 0;
  for (const c of counts.values()) chi += (c - expected) ** 2 / expected;
  chi += (9 - counts.size) * expected;
  return { chi, distinct: counts.size };
}

// df = 8; the p = 1e-4 critical value is 31.83, so a correct generator fails this about once in 10,000 runs.
const CRITICAL = 31.83;

test('randomDerangement: uniform over the 9 derangements of 4 (chi-square smoke test)', () => {
  const { chi, distinct } = chiSquare(() => randomDerangement(4), 36000);
  assert.equal(distinct, 9);
  assert.ok(chi < CRITICAL, `chi-square ${chi.toFixed(2)} >= ${CRITICAL}`);
});

// Shows the smoke test has teeth: Sattolo's algorithm is a common derangement shortcut that only makes 4-cycles.
test('chi-square smoke test rejects Sattolo (biased: single cycles only)', () => {
  const sattolo = () => {
    const p = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) {
      const j = randomInt(i);
      [p[i], p[j]] = [p[j], p[i]];
    }
    return p;
  };
  const { chi, distinct } = chiSquare(sattolo, 36000);
  assert.equal(distinct, 6);
  assert.ok(chi >= CRITICAL, `chi-square ${chi.toFixed(2)} unexpectedly passed`);
});

test('randomInt: stays in range and hits every value', () => {
  for (const n of [1, 2, 3, 7, 30]) {
    const seen = new Set();
    for (let i = 0; i < 2000; i++) {
      const v = randomInt(n);
      assert.ok(Number.isInteger(v) && v >= 0 && v < n);
      seen.add(v);
    }
    assert.equal(seen.size, n);
  }
});

test('newDrawId: matches the drawId pattern in firestore.rules and does not repeat', () => {
  const seen = new Set(Array.from({ length: 1000 }, newDrawId));
  assert.equal(seen.size, 1000);
  for (const id of seen) assert.match(id, /^[A-Za-z0-9_-]{8,40}$/);
});

// The browser (Web Crypto) and the test helper (node:crypto) must agree, or organizer writes from the site would be
// denied while the rules tests pass.
test('organizerKey and organizerProof: match the hashes the rules tests use', async () => {
  const org = await organizerKey('  two words  ');
  assert.equal(org, nodeOrganizerKey('two words'));
  for (const [doc, rev] of [['participants', 1], ['draw', 12]]) {
    assert.equal(await organizerProof(doc, rev, org), nodeProofFor(doc, rev, org));
  }
});
