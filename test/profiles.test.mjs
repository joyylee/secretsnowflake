import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileSources } from '../js/profiles.js';

// Seeded, so a failure names a state that can be replayed.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const at = (ms) => ({ toMillis: () => ms });
const groupOwnId = (pid) => `p${pid}`;
const roomOwnId = () => null;

// A small random state: unique names (the organizer screen refuses duplicates), profiles with and without own ids,
// tags (also for people not on the list), list links and hand links (including duplicates, 'none' and deleted ids).
function randomState(rand) {
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  const pids = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + Math.floor(rand() * 4));
  const names = { a: 'Ann', b: 'Bo', c: 'Cy', d: 'Di', e: 'Eve' };
  const people = Object.fromEntries(pids.map((pid) => [pid, names[pid]]));
  const ids = ['pa', 'pb', 'pc', 'pd', 'pe', 'x1', 'x2', 'x3', 'x4', 'x5'];
  const profiles = [];
  for (const id of ids) {
    if (rand() < 0.45) continue;
    const p = { id, name: pick([...Object.values(names), 'Zed', 'Snow']), updatedAt: at(Math.floor(rand() * 10)) };
    if (rand() < 0.4) p.participant = pick([...pids, 'zz']);
    profiles.push(p);
  }
  const linkTargets = [...ids, 'gone'];
  const listProfiles = {};
  const links = {};
  for (const pid of pids) {
    if (rand() < 0.4) listProfiles[pid] = pick(linkTargets);
    if (rand() < 0.4) links[pid] = rand() < 0.2 ? 'none' : pick(linkTargets);
  }
  return { profiles, list: { people, profiles: listProfiles }, links, pids };
}

const mine = (s, pid) => s.resolve(pid) ?? s.auto(pid);

// (a) at most one person per profile, for the reveal (resolve) and for "Edit my profile" (resolve, else auto).
function assertOnePerProfile(s, pids, label) {
  for (const view of [s.resolve, (pid) => mine(s, pid)]) {
    const got = pids.map(view).filter(Boolean);
    assert.equal(new Set(got).size, got.length, `${label}: shared profile ${JSON.stringify(pids.map(view))}`);
  }
}

// What app.js relies on beyond the definition of resolve: a stale link is never used, and nobody gets a profile under
// someone else's own id or tag. The organizer rows themselves are checked in the browser (test/e2e-draw.mjs).
function assertNoForeignProfile(s, pids, label) {
  for (const pid of pids) {
    if (s.stale(pid)) assert.equal(s.hand(pid), undefined, `${label}: ${pid} stale link used`);
    const owner = s.resolve(pid) && s.owner(s.resolve(pid));
    assert.ok([undefined, pid].includes(owner), `${label}: ${pid} got ${owner}'s profile`);
  }
}

// (b) a person's own actions in the site: delete their profile, save it (tags it with them, newer), or add their own.
function ownActions(state, pid, ownProfileId) {
  const s = profileSources(state.profiles, state.list, state.links, ownProfileId);
  const id = mine(s, pid);
  const now = at(100);
  if (id) {
    return [
      ['delete', state.profiles.filter((p) => p.id !== id)],
      ['save', state.profiles.map((p) => (p.id === id ? { ...p, participant: pid, updatedAt: now } : p))],
    ];
  }
  const newId = ownProfileId(pid) ?? 'new1';
  if (state.profiles.some((p) => p.id === newId)) return [];
  return [['add', [...state.profiles, { id: newId, name: state.list.people[pid], participant: pid, updatedAt: now }]]];
}

for (const [mode, ownProfileId] of [['group', groupOwnId], ['room', roomOwnId]]) {
  test(`profileSources (${mode}): one person per profile, nobody else's action moves your profile`, () => {
    const rand = rng(mode === 'group' ? 37 : 73);
    for (let n = 0; n < 4000; n++) {
      const state = randomState(rand);
      const label = `${mode} #${n} ${JSON.stringify(state)}`;
      const s = profileSources(state.profiles, state.list, state.links, ownProfileId);
      assertOnePerProfile(s, state.pids, label);
      assertNoForeignProfile(s, state.pids, label);
      for (const actor of state.pids) {
        for (const [action, profiles] of ownActions(state, actor, ownProfileId)) {
          const t = profileSources(profiles, state.list, state.links, ownProfileId);
          assertOnePerProfile(t, state.pids, `${label} after ${actor} ${action}`);
          for (const other of state.pids.filter((p) => p !== actor)) {
            assert.equal(t.resolve(other), s.resolve(other), `${label}: ${actor} ${action} moved ${other}'s profile`);
            assert.equal(mine(t, other), mine(s, other), `${label}: ${actor} ${action} moved ${other}'s own profile`);
          }
        }
      }
    }
  });
}

test('profileSources: a hand link takes a list link or name match, never an own-id or tagged profile', () => {
  const profiles = [
    { id: 'samP', name: 'Sam', updatedAt: at(1) },
    { id: 'pcy', name: 'Snowy', updatedAt: at(1) },
    { id: 'cyOld', name: 'Cy Old', participant: 'cy', updatedAt: at(0) },
  ];
  const list = { people: { sam: 'Sam', samantha: 'Samantha', cy: 'Cy', di: 'Di' }, profiles: { sam: 'samP' } };
  const s = profileSources(profiles, list, { samantha: 'samP', di: 'cyOld', sam: 'pcy' }, groupOwnId);
  assert.deepEqual(['sam', 'samantha', 'cy', 'di'].map(s.resolve), [undefined, 'samP', 'pcy', undefined]);
  assert.deepEqual([s.stale('di'), s.stale('sam'), s.stale('samantha')], [true, true, false]);
  const unlinked = profileSources(profiles, list, {}, groupOwnId);
  assert.equal(unlinked.resolve('sam'), 'samP');
  // Cy deleting pcy gives Cy "Cy Old"; it never was Di's to lose.
  const afterDelete = profileSources(profiles.filter((p) => p.id !== 'pcy'), list, { di: 'cyOld' }, groupOwnId);
  assert.deepEqual([afterDelete.resolve('cy'), afterDelete.resolve('di')], ['cyOld', undefined]);
});

test('profileSources: a list link to a profile now tagged with someone else is ignored', () => {
  const profiles = [{ id: 'boP', name: 'Bo', participant: 'di', updatedAt: at(1) }];
  const list = { people: { bo: 'Bo', di: 'Di' }, profiles: { bo: 'boP' } };
  const s = profileSources(profiles, list, {}, groupOwnId);
  assert.deepEqual([s.resolve('bo'), s.resolve('di')], [undefined, 'boP']);
});
