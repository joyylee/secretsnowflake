// Pure draw logic: no DOM, no Firebase. Works in browsers and Node 20+ (globalThis.crypto).
import { sha256Hex } from './passcode.js';

const UINT32_RANGE = 2 ** 32;

// Unbiased integer in [0, n): rejects the top partial block of the 32-bit range instead of using modulo directly.
export function randomInt(n) {
  if (!Number.isInteger(n) || n < 1 || n > UINT32_RANGE) throw new RangeError(`bad range ${n}`);
  const limit = UINT32_RANGE - (UINT32_RANGE % n);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

export function randomPermutation(n) {
  const p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return p;
}

// Rejection sampling over uniform permutations is uniform over derangements; about e (~2.72) tries on average.
// Sattolo's algorithm is avoided on purpose: it only yields single cycles, which is not uniform over derangements.
export function randomDerangement(n) {
  if (!Number.isInteger(n) || n < 2) throw new RangeError('a draw needs at least 2 people');
  for (;;) {
    const p = randomPermutation(n);
    if (p.every((v, i) => v !== i)) return p;
  }
}

// ids: participant ids. Returns { giverId: receiverId }, the shape stored in groups/{G}/meta/draw.assignments.
export function drawAssignments(ids) {
  if (new Set(ids).size !== ids.length) throw new Error('participant ids must be unique');
  const p = randomDerangement(ids.length);
  return Object.fromEntries(ids.map((id, i) => [id, ids[p[i]]]));
}

// One person takes another's place in a draw: whoever gave to oldId gives to newId, and newId gives to whoever oldId
// gave to. Every other match stays, and since newId was not in the draw nobody ends up giving to themselves.
export function swapAssignments(assignments, oldId, newId) {
  if (!Object.hasOwn(assignments, oldId)) throw new Error(`${oldId} is not in the draw`);
  if (Object.hasOwn(assignments, newId)) throw new Error(`${newId} is already in the draw`);
  const swap = (id) => (id === oldId ? newId : id);
  return Object.fromEntries(Object.entries(assignments).map(([giver, receiver]) => [swap(giver), swap(receiver)]));
}

export function isDerangementOf(ids, assignments) {
  const keys = Object.keys(assignments);
  const values = Object.values(assignments);
  const all = new Set(ids);
  return keys.length === ids.length && keys.every((k) => all.has(k))
    && new Set(values).size === ids.length && values.every((v) => all.has(v))
    && keys.every((k) => assignments[k] !== k);
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// 20 characters from the set firestore.rules accepts for drawId ([A-Za-z0-9_-]{8,40}).
export const newDrawId = () => Array.from({ length: 20 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join('');

// ORG and proof must match orgKey() and organizerSigned() in firestore.rules and the SETUP.md command.
// Trimmed like the passcode, so stray spaces typed around the code do not matter.
export const organizerKey = (code) => sha256Hex(`organizer:${code.trim()}`);
export const organizerProof = (doc, rev, org) => sha256Hex(`${doc}:${rev}:${org}`);
