import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import {
  startEnv, startRoomsEnv, keysFor, organizerKey, proofFor, roomKeysFor, roomOrganizerKey, sha256Hex,
} from './rules-env.mjs';
import { inDays, newRoom, roomsFixtures, seedRoomDirect } from './rooms-fixtures.mjs';
import { drawAssignments } from '../js/draw.js';

const PASSCODE = `test-${process.pid}-${Date.now()}`;
const CODE = `organizer-code-${process.pid}-${Date.now()}`;
const FieldValue = firebase.firestore.FieldValue;
const now = () => FieldValue.serverTimestamp();

// The same participants and draw rules exist twice: in firestore.rules for the legacy group (ORG pasted into the
// rules) and in firestore-rooms.rules per room (ORG fixed at room creation in rooms/{G}/meta/organizer, and an
// expireAt equal to the room's). Every case below runs against both.
const legacyKeys = keysFor(PASSCODE);
const room = newRoom(PASSCODE);
let roomExpireAt;
const targets = [
  {
    name: 'legacy group',
    G: legacyKeys.group,
    WRONG_G: keysFor('not-the-passcode').group,
    orgFor: (code) => organizerKey(code),
    start: () => startEnv({ group: legacyKeys.group, photos: legacyKeys.photos, organizer: organizerKey(CODE) }),
    prepare: async () => {},
    collection: 'groups',
    extra: () => ({}),
  },
  {
    name: 'room',
    G: room.group,
    WRONG_G: roomKeysFor(room.r, 'not-the-passcode').group,
    orgFor: (code) => roomOrganizerKey(room.r, code),
    start: () => startRoomsEnv(),
    prepare: async (db) => {
      roomExpireAt = inDays(55);
      await roomsFixtures(db).createRoomBatch(room, { org: roomOrganizerKey(room.r, CODE), expireAt: roomExpireAt });
    },
    collection: 'rooms',
    extra: () => ({ expireAt: roomExpireAt }),
  },
];

for (const t of targets) describe(t.name, () => {
  const { G, WRONG_G } = t;
  const ORG = t.orgFor(CODE);

  let env;
  let db;

  before(async () => {
    env = await t.start();
    db = env.unauthenticatedContext().firestore();
  });
  after(async () => env?.cleanup());
  beforeEach(async () => {
    await env.clearFirestore();
    await t.prepare(db);
  });

  const metaRef = (doc, g = G) => db.collection(t.collection).doc(g).collection('meta').doc(doc);
  const people = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, `Person ${i}`]));
  const participants = (over = {}) => ({
    people: { p0: 'Ann', p1: 'Bo', p2: 'Cy' }, profiles: { p0: 'abc123' }, updatedAt: now(), ...t.extra(), ...over,
  });
  const ids = (p) => Object.keys(p.people);
  const draw = (pIds, over = {}) => ({
    assignments: drawAssignments(pIds), drawId: 'draw_0001', participantsRev: 1, createdAt: now(), ...t.extra(), ...over,
  });

  // Everyone, organizer included, writes from the same unauthenticated client; only the proof differs.
  const signed = (doc, data, rev, org = ORG) => ({ ...data, rev, proof: proofFor(doc, rev, org) });
  const write = (doc, data, rev, org, g) => metaRef(doc, g).set(signed(doc, data, rev, org));

  async function setup({ withDraw = false } = {}) {
    const p = participants();
    await assertSucceeds(write('participants', p, 1));
    if (withDraw) await assertSucceeds(write('draw', draw(ids(p)), 1));
    return p;
  }

  test('organizer: creates and updates participants, then draws and re-draws', async () => {
    const p = await setup();
    await assertSucceeds(write('participants', participants({ people: { ...p.people, p3: 'Di' } }), 2));
    const pIds = ['p0', 'p1', 'p2', 'p3'];
    await assertSucceeds(write('draw', draw(pIds, { participantsRev: 2 }), 1));
    await assertSucceeds(write('draw', draw(pIds, { participantsRev: 2, drawId: 'draw_0002' }), 2));
    const snap = await assertSucceeds(metaRef('draw').get());
    assert.equal(snap.data().rev, 2);
    assert.equal(snap.data().drawId, 'draw_0002');
  });

  test('members: can get participants and draw with the group key', async () => {
    await setup({ withDraw: true });
    const p = await assertSucceeds(metaRef('participants').get());
    assert.equal(p.data().profiles.p0, 'abc123');
    const d = await assertSucceeds(metaRef('draw').get());
    assert.equal(Object.keys(d.data().assignments).length, 3);
  });

  test('wrong group key: cannot read or write participants and draw', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const ref = (doc) => c.firestore().collection(t.collection).doc(WRONG_G).collection('meta').doc(doc);
      await ref('participants').set(signed('participants', participants(), 1));
    });
    await assertFails(metaRef('participants', WRONG_G).get());
    await assertFails(metaRef('draw', WRONG_G).get());
    await assertFails(write('participants', participants(), 2, ORG, WRONG_G));
  });

  test('members: readable meta docs never contain ORG or the organizer code', async () => {
    await setup({ withDraw: true });
    for (const doc of ['participants', 'draw']) {
      const text = JSON.stringify((await metaRef(doc).get()).data());
      assert.ok(!text.includes(ORG) && !text.includes(CODE), `${doc} leaks the organizer key`);
    }
  });

  // Each attack is a write a member can make from what members can read (G, the stored docs) plus guesses.
  const memberAttacks = {
    'no rev or proof': async () => metaRef('participants').set(participants()),
    'rev bumped, no proof': async () => metaRef('participants').set({ ...participants(), rev: 2 }),
    'replays the current proof at the same rev': async () => {
      const cur = (await metaRef('participants').get()).data();
      return metaRef('participants').set({ ...participants({ people: people(2) }), rev: cur.rev, proof: cur.proof });
    },
    'replays the current proof at rev + 1': async () => {
      const cur = (await metaRef('participants').get()).data();
      return metaRef('participants').set({ ...participants(), rev: cur.rev + 1, proof: cur.proof });
    },
    'proof made with a wrong organizer code': async () => write('participants', participants(), 2, t.orgFor('guess')),
    'proof made with the group key G': async () => write('participants', participants(), 2, G),
    'ORG-shaped value made from the passcode': async () => write('participants', participants(), 2, t.orgFor(PASSCODE)),
    'proof = sha256 of the readable proof': async () => {
      const cur = (await metaRef('participants').get()).data();
      return metaRef('participants').set({ ...participants(), rev: 2, proof: sha256Hex(cur.proof) });
    },
    'delete participants': async () => metaRef('participants').delete(),
  };

  for (const [label, attack] of Object.entries(memberAttacks)) {
    test(`member denied: participants write, ${label}`, async () => {
      await setup();
      await assertFails(attack());
    });
  }

  const drawAttacks = {
    'rev bumped, no proof': async (pIds) => metaRef('draw').set(draw(pIds, { participantsRev: 2, rev: 2 })),
    'replays the current draw proof at the same rev': async (pIds) => {
      const cur = (await metaRef('draw').get()).data();
      return metaRef('draw').set({ ...draw(pIds, { participantsRev: 2 }), rev: cur.rev, proof: cur.proof });
    },
    // participants is at rev 2 after this setup; its proof must not unlock draw rev 2.
    'reuses the participants proof for the same rev': async (pIds) => {
      const p = (await metaRef('participants').get()).data();
      return metaRef('draw').set({ ...draw(pIds, { participantsRev: p.rev }), rev: p.rev, proof: p.proof });
    },
    'proof made with a wrong organizer code': async (pIds) => write('draw', draw(pIds, { participantsRev: 2 }), 2, t.orgFor('guess')),
    'delete draw': async () => metaRef('draw').delete(),
  };

  for (const [label, attack] of Object.entries(drawAttacks)) {
    test(`member denied: draw write, ${label}`, async () => {
      const p = await setup({ withDraw: true });
      await assertSucceeds(write('participants', p, 2));
      await assertFails(attack(ids(p)));
    });
  }

  test('member denied: creating the draw before the organizer does', async () => {
    const p = await setup();
    await assertFails(metaRef('draw').set({ ...draw(ids(p)), rev: 1, proof: proofFor('draw', 1, t.orgFor('guess')) }));
  });

  test('organizer denied: rev that skips, repeats or is not an int', async () => {
    await setup();
    await assertFails(write('participants', participants(), 3));
    await assertFails(write('participants', participants(), 1));
    await assertFails(metaRef('participants').set({ ...participants(), rev: '2', proof: proofFor('participants', 2, ORG) }));
    await assertFails(metaRef('participants').set({ ...participants(), rev: 2.0001, proof: proofFor('participants', 2.0001, ORG) }));
  });

  test('organizer denied: create at rev 2', async () => {
    await assertFails(write('participants', participants(), 2));
  });

  test('organizer denied: delete participants and draw', async () => {
    await setup({ withDraw: true });
    await assertFails(metaRef('participants').delete());
    await assertFails(metaRef('draw').delete());
  });

  test('organizer: 30 participants and a 30-person draw fit the rules budget', async () => {
    const p30 = participants({ people: people(30), profiles: Object.fromEntries(ids({ people: people(30) }).map((id) => [id, `prof${id}`])) });
    await assertSucceeds(write('participants', p30, 1));
    await assertSucceeds(write('draw', draw(ids(p30)), 1));
  });

  // The rules check notSelf slot by slot in key order (p0, p1, p10, ..., p19, p2, p20, ..., p29, p3, ..., p9), five
  // slots per rules line, so each line gets one case: slots 0, 5, 11, 16, 22 and 29 (p9, the last one).
  for (const self of ['p0', 'p13', 'p19', 'p23', 'p29', 'p9']) {
    test(`organizer denied: 30-person draw with ${self} drawing themselves`, async () => {
      const p30 = participants({ people: people(30), profiles: {} });
      await assertSucceeds(write('participants', p30, 1));
      const others = ids(p30).filter((id) => id !== self);
      const assignments = Object.fromEntries(others.map((id, i) => [id, others[(i + 1) % others.length]]));
      assignments[self] = self;
      await assertFails(write('draw', draw(ids(p30), { assignments }), 1));
    });
  }

  const badParticipants = {
    'only 1 person': { people: people(1), profiles: {} },
    '31 people': { people: people(31), profiles: {} },
    'people not a map': { people: ['Ann', 'Bo'] },
    'bad participant id': { people: { 'p 0': 'Ann', p1: 'Bo' }, profiles: {} },
    'name not a string': { people: { p0: { name: 'Ann' }, p1: 'Bo' }, profiles: {} },
    'empty name': { people: { p0: '', p1: 'Bo' }, profiles: {} },
    'name too long': { people: { p0: 'x'.repeat(61), p1: 'Bo' }, profiles: {} },
    'name with a newline': { people: { p0: 'Ann\nBo', p1: 'Cy' }, profiles: {} },
    'bad name in the 30th slot': { people: { ...people(29), p29: '' }, profiles: {} },
    'profiles missing': { profiles: undefined },
    'profile for a non-participant': { profiles: { zz: 'abc123' } },
    'bad profile id': { profiles: { p0: '../x' } },
    'extra top-level field': { note: 'x' },
    'client updatedAt': { updatedAt: firebase.firestore.Timestamp.fromDate(new Date(2000, 0, 1)) },
  };

  for (const [label, over] of Object.entries(badParticipants)) {
    test(`organizer denied: bad participants (${label})`, async () => {
      const data = participants(over);
      for (const [k, v] of Object.entries(over)) if (v === undefined) delete data[k];
      await assertFails(write('participants', data, 1));
    });
  }

  const badDraws = {
    'self-assignment': () => ({ assignments: { p0: 'p0', p1: 'p2', p2: 'p1' } }),
    'two givers, one receiver': () => ({ assignments: { p0: 'p1', p1: 'p0', p2: 'p0' } }),
    'missing a participant': () => ({ assignments: { p0: 'p1', p1: 'p0' } }),
    'unknown receiver': () => ({ assignments: { p0: 'p1', p1: 'p2', p2: 'zz' } }),
    'unknown giver': () => ({ assignments: { p0: 'p1', p1: 'p2', p2: 'p0', zz: 'p0' } }),
    'self-assignment in the last of 3 slots': () => ({ assignments: { p0: 'p1', p1: 'p0', p2: 'p2' } }),
    'stale participantsRev': () => ({ participantsRev: 0 }),
    'bad drawId': () => ({ drawId: 'x' }),
    'extra field': () => ({ seed: 42 }),
    'client createdAt': () => ({ createdAt: firebase.firestore.Timestamp.fromDate(new Date(2000, 0, 1)) }),
  };

  for (const [label, over] of Object.entries(badDraws)) {
    test(`organizer denied: bad draw (${label})`, async () => {
      const p = await setup();
      await assertFails(write('draw', draw(ids(p), over()), 1));
    });
  }

  test('organizer denied: draw before participants exist', async () => {
    await assertFails(write('draw', draw(['p0', 'p1', 'p2']), 1));
  });

  // Hand links (meta/links): organizer-only like the list, but a doc of their own so they leave the draw alone.
  const links = (over = {}) => ({ links: { p0: 'oddProf', p1: 'none' }, updatedAt: now(), ...t.extra(), ...over });

  test('organizer: creates and updates links, members read them, and the draw stays current', async () => {
    const p = await setup({ withDraw: true });
    await assertSucceeds(write('links', links(), 1));
    await assertSucceeds(write('links', links({ links: {} }), 2));
    await assertSucceeds(write('links', links({ links: Object.fromEntries(ids({ people: people(30) }).map((id) => [id, 'none'])) }), 3));
    const snap = await assertSucceeds(metaRef('links').get());
    assert.equal(snap.data().rev, 3);
    // A re-draw for list rev 1 is still accepted: links writes never move the list's rev.
    await assertSucceeds(write('draw', draw(ids(p)), 2));
  });

  test('wrong group key: cannot read or write links', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await c.firestore().collection(t.collection).doc(WRONG_G).collection('meta').doc('links').set(signed('links', links(), 1));
    });
    await assertFails(metaRef('links', WRONG_G).get());
    await assertFails(write('links', links(), 2, ORG, WRONG_G));
  });

  // Each proof names its doc, so a proof a member can read on one doc never signs another doc at the same rev.
  const linksAttacks = {
    'no rev or proof': async () => metaRef('links').set(links()),
    'rev bumped, no proof': async () => metaRef('links').set({ ...links(), rev: 2 }),
    'replays the current links proof at rev + 1': async () => {
      const cur = (await metaRef('links').get()).data();
      return metaRef('links').set({ ...links({ links: {} }), rev: cur.rev + 1, proof: cur.proof });
    },
    'proof made with a wrong organizer code': async () => write('links', links(), 2, t.orgFor('guess')),
    'proof made with the group key G': async () => write('links', links(), 2, G),
    'reuses the participants proof for the same rev': async () => {
      const pr = (await metaRef('participants').get()).data();
      return metaRef('links').set({ ...links(), rev: pr.rev, proof: pr.proof });
    },
    'reuses the draw proof for the same rev': async () => {
      const d = (await metaRef('draw').get()).data();
      return metaRef('links').set({ ...links(), rev: d.rev, proof: d.proof });
    },
    'delete links': async () => metaRef('links').delete(),
  };

  for (const [label, attack] of Object.entries(linksAttacks)) {
    test(`member denied: links write, ${label}`, async () => {
      const p = await setup({ withDraw: true });
      await assertSucceeds(write('participants', p, 2));
      await assertSucceeds(write('draw', draw(ids(p), { participantsRev: 2 }), 2));
      await assertSucceeds(write('links', links(), 1));
      await assertFails(attack());
    });
  }

  test('member denied: a links proof does not sign the participants or the draw at its rev', async () => {
    const p = await setup({ withDraw: true });
    await assertSucceeds(write('links', links(), 1));
    await assertSucceeds(write('links', links(), 2));
    const l = (await metaRef('links').get()).data();
    await assertFails(metaRef('participants').set({ ...participants({ people: people(2) }), rev: l.rev, proof: l.proof }));
    await assertFails(metaRef('draw').set({ ...draw(ids(p)), rev: l.rev, proof: l.proof }));
    await assertSucceeds(write('participants', participants({ people: people(2), profiles: {} }), 2));
  });

  test('organizer denied: delete links', async () => {
    await setup();
    await assertSucceeds(write('links', links(), 1));
    await assertFails(metaRef('links').delete());
  });

  const badLinks = {
    'links not a map': { links: ['oddProf'] },
    'links missing': { links: undefined },
    '31 links': { links: Object.fromEntries(ids({ people: people(31) }).map((id) => [id, 'none'])) },
    'bad participant id': { links: { 'p 0': 'oddProf' } },
    'bad profile id': { links: { p0: '../x' } },
    'empty profile id': { links: { p0: '' } },
    'extra top-level field': { note: 'x' },
    'client updatedAt': { updatedAt: firebase.firestore.Timestamp.fromDate(new Date(2000, 0, 1)) },
  };

  for (const [label, over] of Object.entries(badLinks)) {
    test(`organizer denied: bad links (${label})`, async () => {
      const data = links(over);
      for (const [k, v] of Object.entries(over)) if (v === undefined) delete data[k];
      await assertFails(write('links', data, 1));
    });
  }

  test('organizer denied: meta docs other than participants and draw', async () => {
    await assertFails(write('settings', { x: 1 }, 1));
    await assertFails(metaRef('settings').get());
  });
});

describe('room only', () => {
  let env;
  let db;
  let f;
  const ORG = roomOrganizerKey(room.r, CODE);
  before(async () => {
    env = await startRoomsEnv();
    db = env.unauthenticatedContext().firestore();
    f = roomsFixtures(db);
  });
  after(async () => env?.cleanup());
  beforeEach(async () => env.clearFirestore());

  const people = { p0: 'Ann', p1: 'Bo', p2: 'Cy' };
  const participants = (expireAt, over = {}) => ({ people, profiles: {}, updatedAt: now(), expireAt, ...over });
  const write = (g, doc, data, rev, org = ORG) => f.metaRef(g, doc).set({ ...data, rev, proof: proofFor(doc, rev, org) });

  test('participants, draw and links must carry the room\'s expireAt', async () => {
    const expireAt = inDays(55);
    await f.createRoomBatch(room, { org: ORG, expireAt });
    await assertFails(write(room.group, 'participants', participants(inDays(54)), 1));
    const missing = participants(expireAt);
    delete missing.expireAt;
    await assertFails(write(room.group, 'participants', missing, 1));
    await assertSucceeds(write(room.group, 'participants', participants(expireAt), 1));
    const d = { assignments: drawAssignments(Object.keys(people)), drawId: 'draw_0001', participantsRev: 1, createdAt: now() };
    await assertFails(write(room.group, 'draw', { ...d, expireAt: inDays(54) }, 1));
    await assertFails(write(room.group, 'draw', d, 1));
    await assertSucceeds(write(room.group, 'draw', { ...d, expireAt }, 1));
    const l = { links: { p0: 'p1' }, updatedAt: now() };
    await assertFails(write(room.group, 'links', { ...l, expireAt: inDays(54) }, 1));
    await assertFails(write(room.group, 'links', l, 1));
    await assertSucceeds(write(room.group, 'links', { ...l, expireAt }, 1));
  });

  test('the same organizer code is a different ORG in another room', async () => {
    const other = newRoom(PASSCODE);
    const expireAt = inDays(55);
    await f.createRoomBatch(room, { org: ORG, expireAt });
    await f.createRoomBatch(other, { org: roomOrganizerKey(other.r, CODE), expireAt });
    await assertFails(write(other.group, 'participants', participants(expireAt), 1, ORG));
    await assertFails(write(other.group, 'participants', participants(expireAt), 1, organizerKey(CODE)));
    await assertSucceeds(write(other.group, 'participants', participants(expireAt), 1, roomOrganizerKey(other.r, CODE)));
  });

  test('expired room: participants, draw and links can be neither read nor written', async () => {
    const expireAt = inDays(-1);
    await seedRoomDirect(env, room, expireAt);
    await env.withSecurityRulesDisabled(async (c) => c.firestore().doc(f.metaRef(room.group, 'organizer').path)
      .set({ org: ORG, expireAt }));
    await env.withSecurityRulesDisabled(async (c) => c.firestore().doc(f.metaRef(room.group, 'participants').path)
      .set({ ...participants(expireAt), updatedAt: firebase.firestore.Timestamp.now(), rev: 1, proof: proofFor('participants', 1, ORG) }));
    await env.withSecurityRulesDisabled(async (c) => c.firestore().doc(f.metaRef(room.group, 'links').path)
      .set({ links: {}, expireAt, updatedAt: firebase.firestore.Timestamp.now(), rev: 1, proof: proofFor('links', 1, ORG) }));
    await assertFails(f.metaRef(room.group, 'participants').get());
    await assertFails(write(room.group, 'participants', participants(expireAt), 2));
    await assertFails(f.metaRef(room.group, 'links').get());
    await assertFails(write(room.group, 'links', { links: {}, updatedAt: now(), expireAt }, 2));
  });
});
