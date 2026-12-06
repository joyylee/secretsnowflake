// Ported from rooms-design/spike/test/rooms.test.mjs (T-04, T-18), against firestore-rooms.rules and storage.rules.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import { startRoomsEnv, roomKeysFor, sha256Hex } from './rules-env.mjs';
import { DAY_MS, MIN_MS, inMs, inDays, newRoom, roomsFixtures, seedRoomDirect } from './rooms-fixtures.mjs';
import { roomExpireAtMs } from '../js/rooms.js';

const MB = 1024 * 1024;
const { Timestamp, FieldValue } = firebase.firestore;
const legacyPhotos = sha256Hex(`legacy-photos-${process.pid}`);

let env;
let db;
let bucket;
let f;

const jpeg = (bytes = 1024) => new Uint8Array(bytes).fill(0xff);

before(async () => {
  env = await startRoomsEnv({ legacyPhotos });
  const ctx = env.unauthenticatedContext();
  db = ctx.firestore();
  bucket = ctx.storage();
  f = roomsFixtures(db);
});
after(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
});

test('first room is creatable when limits/rooms does not exist yet, and works end to end', async () => {
  const room = newRoom();
  assert.equal(await f.limitsBefore(), null);
  await assertSucceeds(f.createRoomBatch(room));
  const snap = await assertSucceeds(f.roomRef(room.group).get());
  assert.equal(snap.data().n, 0);
  assert.equal((await f.limitsBefore()).count, 1);

  const id = await assertSucceeds(f.addProfile(room));
  assert.equal(id, 'p1');
  const list = await assertSucceeds(f.roomRef(room.group).collection('profiles').get());
  assert.equal(list.size, 1);
  await assertSucceeds(f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { name: 'Frosty', expireAt: snap.data().expireAt })));

  const photo = bucket.ref(`r/${room.photos}/p1/0.jpg`);
  await assertSucceeds(photo.put(jpeg(), { contentType: 'image/jpeg' }));
  await assertSucceeds(photo.getMetadata());
  await assertSucceeds(photo.getDownloadURL());
  await assertSucceeds(photo.delete());
});

test('new profile via a real transaction (client flow)', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await assertSucceeds(db.runTransaction(async (tx) => {
    const r = await tx.get(f.roomRef(room.group));
    const n = r.data().n + 1;
    tx.update(f.roomRef(room.group), { n });
    tx.set(f.profileRef(room.group, `p${n}`), f.profile(room, `p${n}`, { expireAt: r.data().expireAt }));
  }));
  assert.equal((await f.roomRef(room.group).get()).data().n, 1);
});

test('daily cap: 25 rooms per UTC day across all visitors, the 26th is denied', async () => {
  for (let i = 1; i <= 25; i++) await assertSucceeds(f.createRoomBatch(newRoom()));
  assert.equal((await f.limitsBefore()).count, 25);
  await assertFails(f.createRoomBatch(newRoom()));
  await assertFails(f.createRoomBatch(newRoom(), { count: 1 }));
});

test('limiter from a previous day restarts at 1', async () => {
  await env.withSecurityRulesDisabled(async (c) => c.firestore().collection('limits').doc('rooms')
    .set({ at: inDays(-1), count: 25, lastRoom: 'a'.repeat(64), lastPhotos: 'b'.repeat(64) }));
  await assertFails(f.createRoomBatch(newRoom(), { count: 26 }));
  await assertSucceeds(f.createRoomBatch(newRoom()));
  assert.equal((await f.limitsBefore()).count, 1);
});

test('limiter cannot be reset, skipped, client-dated or written without hashes', async () => {
  await f.createRoomBatch(newRoom());
  const prev = await f.limitsBefore();
  const ok = { at: FieldValue.serverTimestamp(), count: 2, lastRoom: 'c'.repeat(64), lastPhotos: 'd'.repeat(64) };
  await assertFails(f.limitsRef().set({ ...ok, count: 1 }));
  await assertFails(f.limitsRef().set({ ...ok, count: 3 }));
  await assertFails(f.limitsRef().set({ ...ok, at: inDays(1), count: 1 }));
  await assertFails(f.limitsRef().set({ ...ok, at: inDays(-1) }));
  await assertFails(f.limitsRef().set({ ...ok, lastRoom: 'not-a-hash' }));
  await assertFails(f.limitsRef().set({ ...ok, extra: true }));
  await assertFails(f.limitsRef().delete());
  assert.deepEqual(await f.limitsBefore(), prev);
});

test('one limiter bump cannot create two rooms in one batch', async () => {
  const a = newRoom();
  const b = newRoom();
  await assertFails(f.createRoomBatch(a, { alsoRooms: [b] }));
  await assertFails(f.createRoomBatch(a, { alsoRooms: [{ group: b.group, photos: a.photos }] }));
  await assertSucceeds(f.createRoomBatch(a));
});

test('room create needs the bump, matching hashes, its own photoKey and its organizer key', async () => {
  const room = newRoom();
  const other = newRoom();
  await assertFails(f.createRoomBatch(room, { skipLimits: true }));
  await assertFails(f.createRoomBatch(room, { lastRoomOf: other.group }));
  await assertFails(f.createRoomBatch(room, { lastPhotosOf: other.photos }));
  await assertFails(f.createRoomBatch(room, { skipPhotoKey: true }));
  await assertFails(f.createRoomBatch(room, { photoKeyExpireAt: inDays(50) }));
  await assertFails(f.createRoomBatch(room, { skipOrganizer: true }));
  await assertSucceeds(f.createRoomBatch(room));
});

const badOrganizers = {
  'org not a hash': { org: 'my organizer code' },
  'org uppercase hex': { org: 'A'.repeat(64) },
  'expireAt differs from the room': { organizerExpireAt: inDays(54) },
  'extra field': { organizerExtra: { code: 'x' } },
};
for (const [label, o] of Object.entries(badOrganizers)) {
  test(`room create denied (organizer key: ${label})`, async () => {
    await assertFails(f.createRoomBatch(newRoom(), o));
  });
}

test('organizer key: unreadable, and fixed once the room exists', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  const ref = f.metaRef(room.group, 'organizer');
  await assertFails(ref.get());
  const { expireAt } = (await f.roomRef(room.group).get()).data();
  await assertFails(ref.set({ org: 'b'.repeat(64), expireAt }));
  await assertFails(ref.update({ org: 'b'.repeat(64) }));
  await assertFails(ref.delete());
  await env.withSecurityRulesDisabled(async (c) => c.firestore().doc(ref.path).delete());
  await assertFails(ref.set({ org: 'b'.repeat(64), expireAt }));
});

// T-05 R1 review, finding 1: TTL can delete rooms/{G} before its meta/organizer. G's photoKey stays as a tombstone,
// so a re-create needs a fresh S; it must not inherit the old organizer key, and it cannot overwrite it.
test('room re-create over a stale organizer key is denied, with or without a new organizer write', async () => {
  const old = newRoom();
  await seedRoomDirect(env, old, inDays(-1));
  await env.withSecurityRulesDisabled(async (c) => c.firestore().collection('rooms').doc(old.group).delete());
  const again = { ...newRoom(), r: old.r, group: old.group };
  await assertFails(f.createRoomBatch(again, { skipOrganizer: true }));
  await assertFails(f.createRoomBatch(again));
  await env.withSecurityRulesDisabled(async (c) => c.firestore().doc(f.metaRef(old.group, 'organizer').path).delete());
  await assertSucceeds(f.createRoomBatch(again));
});

const badRooms = {
  'counter not 0': { n: 1 },
  'expiry beyond 60 days': { expireAt: inDays(60.1) },
  'expiry in the past': { expireAt: inDays(-1) },
  'createdAt from client clock': { createdAt: Timestamp.fromMillis(Date.now() - 60000) },
  'extra field': { extra: { owner: 'x' } },
  'expiry as a number, not a timestamp': { expireAt: Date.now() + 55 * DAY_MS },
};
for (const [label, o] of Object.entries(badRooms)) {
  test(`room create denied (${label})`, async () => {
    await assertFails(f.createRoomBatch(newRoom(), o));
  });
}

// R1 (T-04 review 2) pins the rule's upper bound; R2 pins the client's 55 days against it. Times are computed
// inside the tests so a slow run cannot shift them.
test('R1 expiry edge: just under 60 days is allowed; just over, an orphan key just over, a key 1 ms off are denied', async () => {
  await assertSucceeds(f.createRoomBatch(newRoom(), { expireAt: inMs(60 * DAY_MS - 2 * MIN_MS) }));
  await assertFails(f.createRoomBatch(newRoom(), { expireAt: inMs(60 * DAY_MS + 2 * MIN_MS) }));
  await assertFails(f.createRoomBatch(newRoom(), { expireAt: inMs(60 * DAY_MS + 2 * MIN_MS), skipRoom: true }));
  const expireAt = inDays(55);
  await assertFails(f.createRoomBatch(newRoom(),
    { expireAt, photoKeyExpireAt: Timestamp.fromMillis(expireAt.toMillis() + 1) }));
});

test('R2 clock skew: js/rooms.js expiry from a phone clock 5 days fast is allowed, 5 days + 2 min fast is denied', async () => {
  const fromClock = (skewMs) => ({ expireAt: Timestamp.fromMillis(roomExpireAtMs(Date.now() + skewMs)) });
  await assertSucceeds(f.createRoomBatch(newRoom(), fromClock(0)));
  await assertSucceeds(f.createRoomBatch(newRoom(), fromClock(5 * DAY_MS)));
  await assertFails(f.createRoomBatch(newRoom(), fromClock(5 * DAY_MS + 2 * MIN_MS)));
});

test('room create denied for a non-hex id or photos key equal to the room id', async () => {
  await assertFails(f.createRoomBatch({ group: 'NOT-HEX', photos: newRoom().photos }));
  const g = newRoom().group;
  await assertFails(f.createRoomBatch({ group: g, photos: g }));
});

test('orphan photoKey: allowed only with a bump, so it spends one of the 25 daily slots', async () => {
  const room = newRoom();
  await assertFails(db.collection('photoKeys').doc(room.photos).set({ expireAt: inDays(55) }));
  await assertSucceeds(f.createRoomBatch(room, { skipRoom: true, skipOrganizer: true }));
  assert.equal((await f.limitsBefore()).count, 1);
  await assertFails(db.collection('photoKeys').doc(room.photos).get());
  await assertSucceeds(bucket.ref(`r/${room.photos}/p20/2.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
});

test('residual risk: bump-only limiter writes can use up the daily cap', async () => {
  for (let i = 1; i <= 25; i++) {
    await assertSucceeds(f.limitsRef().set({ at: FieldValue.serverTimestamp(), count: i,
      lastRoom: 'a'.repeat(64), lastPhotos: 'b'.repeat(64) }));
  }
  await assertFails(f.createRoomBatch(newRoom()));
});

test('a second room cannot reuse a live room\'s photo key S in a later batch, even with its expireAt', async () => {
  const victim = newRoom();
  const expireAt = inDays(55);
  await assertSucceeds(f.createRoomBatch(victim, { expireAt }));
  await assertFails(f.createRoomBatch({ ...newRoom(), photos: victim.photos }, { expireAt, skipPhotoKey: true }));
});

// T-04 review 2 R6 and T-18 review: an expired photoKey blocks re-adoption because photoKeys have no update rule
// (writing it again is refused) and the room's expireAt must equal the key's (the old key's is in the past).
// Only a deleted key would let an S holder reopen the old room's photos, so photoKeys get no TTL.
test('photoKeys are tombstones: an expired S cannot be re-adopted, and clients cannot delete a photoKey', async () => {
  const victim = newRoom();
  await seedRoomDirect(env, victim, inDays(-1));
  await assertFails(db.collection('photoKeys').doc(victim.photos).delete());
  const attacker = { ...newRoom(), photos: victim.photos };
  await assertFails(f.createRoomBatch(attacker));
  await assertFails(f.createRoomBatch(attacker, { skipPhotoKey: true }));
  await assertFails(f.createRoomBatch(attacker, { skipPhotoKey: true, expireAt: inDays(-1) }));
  await env.withSecurityRulesDisabled(async (c) => c.firestore().collection('photoKeys').doc(victim.photos).delete());
  await assertSucceeds(f.createRoomBatch(attacker));
});

test('an existing photoKey cannot be overwritten to extend its expiry', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await assertFails(f.createRoomBatch({ ...newRoom(), photos: room.photos },
    { skipRoom: true, skipOrganizer: true, expireAt: inDays(59.9) }));
});

test('room and its first profile cannot be created in the same batch', async () => {
  const room = newRoom();
  const expireAt = inDays(55);
  const batch = db.batch();
  batch.set(f.limitsRef(), { at: FieldValue.serverTimestamp(), count: 1,
    lastRoom: sha256Hex(room.group), lastPhotos: sha256Hex(room.photos) });
  batch.set(f.roomRef(room.group), { photos: room.photos, n: 1, createdAt: FieldValue.serverTimestamp(), expireAt });
  batch.set(db.collection('photoKeys').doc(room.photos), { expireAt });
  batch.set(f.metaRef(room.group, 'organizer'), { org: 'a'.repeat(64), expireAt });
  batch.set(f.profileRef(room.group, 'p1'), f.profile(room, 'p1', { expireAt }));
  await assertFails(batch.commit());
});

test('G never usable in Storage: a photoKey whose id is an existing room id is denied', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await assertFails(f.createRoomBatch({ ...newRoom(), photos: room.group }, { skipRoom: true, skipOrganizer: true }));
  await assertFails(bucket.ref(`r/${room.group}/p1/0.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
});

test('S never usable in Firestore: a room whose id is an existing photoKey is denied, and S reads nothing', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await assertFails(f.createRoomBatch({ ...newRoom(), group: room.photos }));
  await assertFails(f.roomRef(room.photos).collection('profiles').get());
  await assertFails(f.profileRef(room.photos, 'p1').get());
  await assertFails(db.collection('groups').doc(room.photos).collection('profiles').get());
});

test('profile cap: 20 profiles per room, the 21st is denied', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  for (let i = 1; i <= 20; i++) await assertSucceeds(f.addProfile(room));
  await assertFails(f.addProfile(room));
  await assertFails(f.addProfile(room, { skipCounter: true, id: 'p21' }));
  const list = await f.roomRef(room.group).collection('profiles').get();
  assert.equal(list.size, 20);
});

test('profile counter and profile must move together, one step, with the matching id', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await assertFails(f.addProfile(room, { skipCounter: true }));
  await assertFails(f.addProfile(room, { skipProfile: true }));
  await assertFails(f.addProfile(room, { step: 2 }));
  await assertFails(f.addProfile(room, { id: 'p2' }));
  await assertFails(f.addProfile(room, { id: 'custom' }));
  await assertFails(f.addProfile(room, { counterExtra: { photos: 'e'.repeat(64) } }));
  await assertFails(f.addProfile(room, { counterExtra: { expireAt: inDays(59.9) } }));
  await assertFails(f.addProfile(room, { expireAt: inDays(200) }));
  await assertSucceeds(f.addProfile(room));
});

test('profile update keeps expireAt; the room itself cannot be deleted', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await f.addProfile(room);
  const { expireAt } = (await f.roomRef(room.group).get()).data();
  await assertSucceeds(f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { expireAt, name: 'Frosty' })));
  await assertFails(f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { expireAt: inDays(59.9) })));
  await assertFails(f.roomRef(room.group).delete());
});

test('profile delete: allowed with the room key; the id is not reused and still counts toward the cap', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await f.addProfile(room);
  const { expireAt } = (await f.roomRef(room.group).get()).data();
  await assertSucceeds(f.profileRef(room.group, 'p1').delete());
  await assertFails(f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { expireAt })));
  await assertFails(f.addProfile(room, { skipCounter: true, id: 'p1' }));
  assert.equal(await f.addProfile(room), 'p2');
  assert.equal((await f.roomRef(room.group).get()).data().n, 2);
  await assertFails(f.profileRef(newRoom().group, 'p2').delete());
});

// Same optional notes and participant fields as firestore.rules validProfile.
const roomNotes = [
  ['notes present', { notes: 'Size M, no scented candles' }, true],
  ['notes at 500 chars', { notes: 'x'.repeat(500) }, true],
  ['notes absent', {}, true],
  ['notes too long', { notes: 'x'.repeat(501) }, false],
  ['notes not string', { notes: ['wishlist'] }, false],
  ['notes null', { notes: null }, false],
  ['participant present', { participant: 'kat' }, true],
  ['participant too long', { participant: 'a'.repeat(41) }, false],
  ['participant with a path', { participant: '../kat' }, false],
  ['participant not string', { participant: 7 }, false],
];
for (const [label, overrides, allowed] of roomNotes) {
  test(`room profile create and update ${allowed ? 'allowed' : 'denied'} (${label})`, async () => {
    const room = newRoom();
    await f.createRoomBatch(room);
    const check = allowed ? assertSucceeds : assertFails;
    await check(f.addProfile(room, { overrides }));
    if (!allowed) await assertSucceeds(f.addProfile(room));
    const { expireAt } = (await f.roomRef(room.group).get()).data();
    await check(f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { expireAt, name: 'Frosty', ...overrides })));
  });
}

test('profile photo paths: fixed slots 0..2 under this room and profile only', async () => {
  const room = newRoom();
  const other = newRoom();
  await f.createRoomBatch(room);
  await f.addProfile(room);
  const { expireAt } = (await f.roomRef(room.group).get()).data();
  const put = (photos) => f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { expireAt, photos }));
  await assertSucceeds(put(Array.from({ length: 3 }, (_, i) => `r/${room.photos}/p1/${i}.jpg`)));
  await assertFails(put(Array.from({ length: 4 }, () => `r/${room.photos}/p1/0.jpg`)));
  for (const bad of [
    `r/${room.photos}/p1/3.jpg`,
    `r/${room.photos}/p1/11.jpg`,
    `r/${room.photos}/p1/a.jpg`,
    `r/${room.photos}/p2/0.jpg`,
    `r/${other.photos}/p1/0.jpg`,
    `r/${room.group}/p1/0.jpg`,
    `photos/${room.photos}/p1/0.jpg`,
    `r/${room.photos}/p1/0.png`,
  ]) {
    await assertFails(put([bad]));
  }
});

test('wrong passcode or room: nothing readable or writable', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await f.addProfile(room);
  const wrong = roomKeysFor(room.r, 'wrong passcode');
  const snap = await assertSucceeds(f.roomRef(wrong.group).get());
  assert.equal(snap.exists, false);
  await assertFails(f.roomRef(wrong.group).collection('profiles').get());
  await assertFails(f.profileRef(wrong.group, 'p1').get());
  await assertFails(f.profileRef(wrong.group, 'p1').set(f.profile(wrong, 'p1', { expireAt: inDays(1) })));
  await assertFails(f.profileRef(wrong.group, 'p1').delete());
  await assertFails(f.roomRef(wrong.group).update({ n: 1 }));
  await assertFails(f.metaRef(wrong.group, 'participants').get());
  await assertFails(bucket.ref(`r/${wrong.photos}/p1/0.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
});

test('no enumeration: rooms list, collection-group profiles and meta, photoKeys and limits list are denied', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await f.addProfile(room);
  await assertFails(db.collection('rooms').get());
  await assertFails(db.collectionGroup('profiles').get());
  await assertFails(db.collectionGroup('meta').get());
  await assertFails(db.collection('photoKeys').get());
  await assertFails(db.collection('limits').get());
  await assertFails(db.collection('limits').doc('other').set({ x: 1 }));
  await assertFails(f.roomRef(room.group).collection('other').doc('x').set({ a: 1 }));
});

test('expired room: reads, profile writes and deletes, counter bump and photo access are denied', async () => {
  const room = newRoom();
  await seedRoomDirect(env, room, inDays(-1));
  await env.withSecurityRulesDisabled(async (c) => c.storage().ref(`r/${room.photos}/p1/0.jpg`)
    .put(jpeg(), { contentType: 'image/jpeg' }));
  await assertFails(f.roomRef(room.group).collection('profiles').get());
  await assertFails(f.profileRef(room.group, 'p1').set(f.profile(room, 'p1', { expireAt: inDays(-1) })));
  await assertFails(f.profileRef(room.group, 'p1').delete());
  await assertFails(f.addProfile(room));
  await assertFails(bucket.ref(`r/${room.photos}/p1/0.jpg`).getMetadata());
  await assertFails(bucket.ref(`r/${room.photos}/p1/1.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
});

test('storage: upload size cap is 1.5 MB', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await assertFails(bucket.ref(`r/${room.photos}/p1/0.jpg`).put(jpeg(1.5 * MB), { contentType: 'image/jpeg' }));
  await assertSucceeds(bucket.ref(`r/${room.photos}/p1/0.jpg`).put(jpeg(1.5 * MB - 1), { contentType: 'image/jpeg' }));
});

test('storage: contentType cannot be changed to text/html by updateMetadata', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  const ref = bucket.ref(`r/${room.photos}/p1/0.jpg`);
  await assertSucceeds(ref.put(jpeg(), { contentType: 'image/jpeg' }));
  await assertFails(ref.updateMetadata({ contentType: 'text/html' }));
});

test('storage: listAll works only inside one profile folder of a live key', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  await bucket.ref(`r/${room.photos}/p1/0.jpg`).put(jpeg(), { contentType: 'image/jpeg' });
  await assertSucceeds(bucket.ref(`r/${room.photos}/p1`).listAll());
  await assertFails(bucket.ref(`r/${room.photos}`).listAll());
  await assertFails(bucket.ref('r').listAll());
  await assertFails(bucket.ref(`r/${newRoom().photos}/p1`).listAll());
});

test('storage: slot overwrite is allowed (update)', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  const ref = bucket.ref(`r/${room.photos}/p20/2.jpg`);
  await assertSucceeds(ref.put(jpeg(), { contentType: 'image/jpeg' }));
  await assertSucceeds(ref.put(jpeg(2048), { contentType: 'image/jpeg' }));
});

for (const contentType of ['image/png', 'image/svg+xml', 'text/html', 'application/octet-stream']) {
  test(`storage: contentType ${contentType} denied`, async () => {
    const room = newRoom();
    await f.createRoomBatch(room);
    await assertFails(bucket.ref(`r/${room.photos}/p1/0.jpg`).put(jpeg(), { contentType }));
  });
}

const badObjectNames = {
  'profile slot 21': (s) => `r/${s}/p21/0.jpg`,
  'profile slot 0': (s) => `r/${s}/p0/0.jpg`,
  'photo slot 3': (s) => `r/${s}/p1/3.jpg`,
  'photo slot 11': (s) => `r/${s}/p1/11.jpg`,
  'not .jpg': (s) => `r/${s}/p1/0.png`,
  'free-form name': (s) => `r/${s}/p1/abc.jpg`,
  'nested too deep': (s) => `r/${s}/p1/x/0.jpg`,
  'no profile folder': (s) => `r/${s}/0.jpg`,
};
for (const [label, name] of Object.entries(badObjectNames)) {
  test(`storage: object name denied (${label})`, async () => {
    const room = newRoom();
    await f.createRoomBatch(room);
    await assertFails(bucket.ref(name(room.photos)).put(jpeg(), { contentType: 'image/jpeg' }));
  });
}

test('storage: S without a photoKey document is denied', async () => {
  const s = newRoom().photos;
  await env.withSecurityRulesDisabled(async (c) => c.storage().ref(`r/${s}/p1/0.jpg`)
    .put(jpeg(), { contentType: 'image/jpeg' }));
  await assertFails(bucket.ref(`r/${s}/p1/0.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
  await assertFails(bucket.ref(`r/${s}/p1/0.jpg`).getMetadata());
  await assertFails(bucket.ref(`r/${s}/p1/0.jpg`).delete());
});

test('the rooms database serves no legacy groups/ paths; legacy photos/ still work in the shared storage.rules', async () => {
  const room = newRoom();
  await f.createRoomBatch(room);
  const legacyProfile = { name: 'Old', allergies: '', color1: '#000000', color2: '#ffffff', photos: [],
    updatedAt: FieldValue.serverTimestamp() };
  await assertFails(db.collection('groups').doc(room.group).collection('profiles').doc('p1').set(legacyProfile));
  await assertFails(db.collection('groups').doc(room.group).collection('profiles').get());
  await assertSucceeds(bucket.ref(`photos/${legacyPhotos}/abc/x.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
  await assertFails(bucket.ref(`photos/${room.photos}/abc/x.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
});
