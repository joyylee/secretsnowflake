import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import { startEnv, keysFor } from './rules-env.mjs';

const { group: G, photos: S } = keysFor(`test-${process.pid}-${Date.now()}`);
const { group: WRONG_G, photos: WRONG_S } = keysFor('not-the-passcode');
const ID = 'abc123';
const FieldValue = firebase.firestore.FieldValue;

let env;
let db;
let bucket;

const profile = (overrides = {}) => ({
  name: 'Snowy',
  allergies: 'peanuts',
  color1: '#1a2b3c',
  color2: '#FFAA00',
  photos: [`photos/${S}/${ID}/p1.jpg`],
  updatedAt: FieldValue.serverTimestamp(),
  ...overrides,
});
const profileRef = (g, id = ID) => db.collection('groups').doc(g).collection('profiles').doc(id);
const jpeg = (bytes = 1024) => new Uint8Array(bytes).fill(0xff);

before(async () => {
  env = await startEnv({ group: G, photos: S });
  const ctx = env.unauthenticatedContext();
  db = ctx.firestore();
  bucket = ctx.storage();
});
after(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
});

async function seedProfile(g) {
  await env.withSecurityRulesDisabled(async (c) => {
    await c.firestore().collection('groups').doc(g).collection('profiles').doc(ID)
      .set(profile());
  });
}

async function seedPhoto(s) {
  await env.withSecurityRulesDisabled(async (c) => {
    await c.storage().ref(`photos/${s}/${ID}/p1.jpg`).put(jpeg(), { contentType: 'image/jpeg' });
  });
}

test('firestore: right group can create, update, get and list', async () => {
  await assertSucceeds(profileRef(G).set(profile()));
  await assertSucceeds(profileRef(G).set(profile({ name: 'Frosty', photos: [] })));
  const snap = await assertSucceeds(profileRef(G).get());
  assert.equal(snap.data().name, 'Frosty');
  const list = await assertSucceeds(db.collection('groups').doc(G).collection('profiles').get());
  assert.equal(list.size, 1);
});

// The photos key S appears in every photo link, so it must not unlock Firestore.
for (const [label, key] of [['wrong passcode', WRONG_G], ['photos key S used as group id', S]]) {
  test(`firestore: ${label} is denied get, list, write and delete`, async () => {
    await seedProfile(key);
    await assertFails(profileRef(key).get());
    await assertFails(db.collection('groups').doc(key).collection('profiles').get());
    await assertFails(profileRef(key).set(profile()));
    await assertFails(profileRef(key, 'new1').set(profile()));
    await assertFails(profileRef(key).delete());
  });
}

test('firestore: paths outside groups/{G}/profiles are denied', async () => {
  await assertFails(db.collection('groups').doc(G).set({ x: 1 }));
  await assertFails(db.collection('other').doc('x').get());
  await assertFails(db.collection('groups').doc(G).collection('other').doc('x').set({ a: 1 }));
});

test('firestore: right group can delete a profile', async () => {
  await seedProfile(G);
  await assertSucceeds(profileRef(G).delete());
  assert.equal((await assertSucceeds(profileRef(G).get())).exists, false);
});

// notes and participant are optional: a profile without them (saved before the fields existed) must stay writable.
for (const [label, overrides] of [['notes present', { notes: 'Size M, no scented candles' }], ['notes at 500 chars', { notes: 'x'.repeat(500) }], ['notes absent', {}],
  ['participant present', { participant: 'kat' }], ['participant at 40 chars', { participant: 'a'.repeat(40) }]]) {
  test(`firestore: valid profile allowed (${label})`, async () => {
    await assertSucceeds(profileRef(G).set(profile(overrides)));
  });
}

const badShapes = {
  'extra field': { isAdmin: true },
  'missing field': { allergies: undefined },
  'empty name': { name: '' },
  'name too long': { name: 'x'.repeat(61) },
  'name not string': { name: 42 },
  'allergies too long': { allergies: 'x'.repeat(501) },
  'notes too long': { notes: 'x'.repeat(501) },
  'notes not string': { notes: ['wishlist'] },
  'notes null': { notes: null },
  'participant empty': { participant: '' },
  'participant too long': { participant: 'a'.repeat(41) },
  'participant with a path': { participant: '../kat' },
  'participant not string': { participant: 7 },
  'participant null': { participant: null },
  'color without #': { color1: '1a2b3c' },
  'color short': { color1: '#abc' },
  'color not hex': { color2: '#gggggg' },
  'color with suffix': { color2: '#aabbcc; x' },
  'photos not list': { photos: 'photos/x.jpg' },
  'too many photos (4)': { photos: Array.from({ length: 4 }, (_, i) => `photos/${S}/${ID}/p${i}.jpg`) },
  'bad path in the last slot': { photos: [`photos/${S}/${ID}/p0.jpg`, `photos/${S}/${ID}/p1.jpg`, `photos/${S}/other/p2.jpg`] },
  'photo from another group': { photos: [`photos/${WRONG_S}/${ID}/p1.jpg`] },
  'photo under the Firestore key': { photos: [`photos/${G}/${ID}/p1.jpg`] },
  'photo from another profile': { photos: [`photos/${S}/other/p1.jpg`] },
  'photo not jpg': { photos: [`photos/${S}/${ID}/p1.png`] },
  'photo path traversal': { photos: [`photos/${S}/${ID}/../x/p1.jpg`] },
  'photo not string': { photos: [7] },
  'updatedAt client time': { updatedAt: firebase.firestore.Timestamp.fromDate(new Date(2000, 0, 1)) },
};

for (const [label, overrides] of Object.entries(badShapes)) {
  test(`firestore: bad profile shape denied (${label})`, async () => {
    const data = profile(overrides);
    for (const [k, v] of Object.entries(overrides)) if (v === undefined) delete data[k];
    await assertFails(profileRef(G).set(data));
  });
}

test('firestore: 3 valid photos allowed', async () => {
  const photos = Array.from({ length: 3 }, (_, i) => `photos/${S}/${ID}/p${i}.jpg`);
  await assertSucceeds(profileRef(G).set(profile({ photos })));
});

test('firestore: bad document id denied', async () => {
  await assertFails(profileRef(G, 'bad id!').set(profile()));
});

test('storage: right group can upload, read, list and delete an image', async () => {
  const ref = bucket.ref(`photos/${S}/${ID}/p1.jpg`);
  await assertSucceeds(ref.put(jpeg(), { contentType: 'image/jpeg' }));
  await assertSucceeds(ref.getDownloadURL());
  await assertSucceeds(ref.getMetadata());
  const listing = await assertSucceeds(bucket.ref(`photos/${S}/${ID}`).listAll());
  assert.equal(listing.items.length, 1);
  await assertSucceeds(ref.delete());
});

for (const [label, key] of [['wrong passcode', WRONG_S], ['Firestore key G', G]]) {
  test(`storage: ${label} is denied read, list, write and delete`, async () => {
    await seedPhoto(key);
    const ref = bucket.ref(`photos/${key}/${ID}/p1.jpg`);
    await assertFails(ref.getDownloadURL());
    await assertFails(ref.getMetadata());
    await assertFails(bucket.ref(`photos/${key}/${ID}`).listAll());
    await assertFails(bucket.ref(`photos/${key}/${ID}/p2.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
    await assertFails(ref.delete());
  });
}

for (const contentType of ['text/html', 'application/octet-stream', 'image/svg+xml', 'image/png']) {
  test(`storage: upload with contentType ${contentType} denied`, async () => {
    await assertFails(bucket.ref(`photos/${S}/${ID}/p1.jpg`).put(jpeg(), { contentType }));
  });
}

const badNames = {
  'not .jpg': `photos/${S}/${ID}/p1.svg`,
  'no profile folder': `photos/${S}/p1.jpg`,
  'nested too deep': `photos/${S}/${ID}/x/p1.jpg`,
  'bad characters': `photos/${S}/${ID}/p 1.jpg`,
};
for (const [label, path] of Object.entries(badNames)) {
  test(`storage: object name denied (${label})`, async () => {
    await assertFails(bucket.ref(path).put(jpeg(), { contentType: 'image/jpeg' }));
  });
}

test('storage: upload of 5 MB or more denied, just under allowed', async () => {
  const limit = 5 * 1024 * 1024;
  await assertFails(bucket.ref(`photos/${S}/${ID}/big.jpg`).put(jpeg(limit), { contentType: 'image/jpeg' }));
  await assertSucceeds(bucket.ref(`photos/${S}/${ID}/ok.jpg`).put(jpeg(limit - 1), { contentType: 'image/jpeg' }));
});

test('storage: paths outside photos/{S} are denied', async () => {
  await assertFails(bucket.ref(`other/${S}/x.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
  await assertFails(bucket.ref(`${S}.jpg`).put(jpeg(), { contentType: 'image/jpeg' }));
});
