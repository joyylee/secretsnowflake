// Runs the rooms functions of js/backend.js (the browser module, loaded through test/gstatic-loader.mjs) against
// firestore-rooms.rules and storage.rules, so the client's writes and the rules cannot drift apart.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { deleteApp, getApp } from 'firebase/app';
import { startRoomsEnv, roomKeysFor as nodeRoomKeysFor, roomOrganizerKey as nodeRoomOrganizerKey } from './rules-env.mjs';
import { DAY_MS } from './rooms-fixtures.mjs';
import { isDerangementOf, swapAssignments } from '../js/draw.js';
import {
  newRoomId, isRoomId, roomKeysFor, roomOrganizerKey, roomPhotoPath, ROOMS_PER_DAY,
} from '../js/rooms.js';

register('./gstatic-loader.mjs', import.meta.url);
globalThis.location = new URL('http://127.0.0.1/?emulator');
const backend = await import('../js/backend.js');

const CODE = 'owner organizer code';
const jpeg = () => new Uint8Array(1024).fill(0xff);
let env;

async function newKeys(passcode = 'snow cocoa mitten sled') {
  return roomKeysFor(newRoomId(), passcode);
}

const fields = { name: 'Snowy', allergies: 'none', notes: 'Size M', color1: '#112233', color2: '#445566' };

before(async () => {
  env = await startRoomsEnv();
});
after(async () => {
  await deleteApp(getApp());
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
});

test('js/rooms.js keys match an independent derivation; ids are 128-bit hex; passcodes are trimmed', async () => {
  const r = newRoomId();
  assert.ok(isRoomId(r));
  assert.notEqual(newRoomId(), r);
  assert.ok(!isRoomId(r.toUpperCase()) && !isRoomId(`${r}0`) && !isRoomId(undefined));
  assert.deepEqual(await roomKeysFor(r, '  snow cocoa  '), nodeRoomKeysFor(r, 'snow cocoa'));
  assert.equal(await roomOrganizerKey(r, ' owner '), nodeRoomOrganizerKey(r, 'owner'));
});

test('create, join, add and edit a profile with a photo, list, then delete it with its photo', async () => {
  const keys = await newKeys();
  const created = await backend.createRoom(keys, CODE);
  const room = await backend.getRoom(keys);
  assert.equal(room.expired, false);
  assert.equal(room.expireAt.toMillis(), created.expireAt.toMillis());
  assert.equal(await backend.getRoom(await roomKeysFor(keys.r, 'wrong passcode')), null);

  const id = await backend.createRoomProfile(room, fields);
  assert.equal(id, 'p1');
  const path = roomPhotoPath(room.photos, id, 0);
  await backend.uploadPhoto(path, jpeg());
  await backend.saveRoomProfile(room, id, { ...fields, notes: '', photos: [path] });
  const [listed] = await backend.listRoomProfiles(room);
  assert.equal(listed.id, 'p1');
  assert.deepEqual(listed.photos, [path]);
  assert.ok(!('notes' in listed));
  assert.match(await backend.photoUrl(path), /^http:\/\/127\.0\.0\.1:/);

  assert.equal(await backend.createRoomProfile(room, { ...fields, name: 'Frosty' }), 'p2');
  await backend.deleteRoomProfile(room, 'p1');
  assert.equal(await backend.getRoomProfile(room, 'p1'), null);
  assert.deepEqual((await backend.listRoomProfiles(room)).map((p) => p.name), ['Frosty']);
  await assert.rejects(env.withSecurityRulesDisabled((c) => c.storage().ref(path).getMetadata()));
});

test('owner enters participants and draws with the room organizer code; a wrong code is refused', async () => {
  const keys = await newKeys();
  const room = await backend.createRoom(keys, CODE);
  const list = { people: { a1: 'Ann', b2: 'Bo', c3: 'Cy' }, profiles: {} };
  await assert.rejects(backend.writeRoomParticipants(room, 'not the code', list), backend.isFirestoreDenied);
  await backend.writeRoomParticipants(room, ` ${CODE} `, list);
  await assert.rejects(backend.writeRoomDraw(room, 'not the code'), backend.isFirestoreDenied);
  await backend.writeRoomDraw(room, CODE);
  const draw = await backend.readRoomDraw(room);
  assert.ok(isDerangementOf(['a1', 'b2', 'c3'], draw.assignments));
  assert.equal(draw.participantsRev, (await backend.readRoomParticipants(room)).rev);
});

// A swap is tied to the list and draw revs it was worked out from; a tab that is out of date must not bring back an
// older draw, so each of its two writes is refused (and writes nothing) once either rev moved.
test('a swap is refused, writing nothing, once the list or the draw moved past the revs it was worked out from', async () => {
  const room = await backend.createRoom(await newKeys(), CODE);
  const list = { people: { a1: 'Ann', b2: 'Bo', c3: 'Cy' }, profiles: {} };
  const swapped = { people: { a1: 'Ann', b2: 'Bo', e4: 'Eve' }, profiles: {} };
  const stale = (code) => (err) => err instanceof backend.StaleSwapError && err.code === code;
  const state = async () => ({ list: await backend.readRoomParticipants(room), draw: await backend.readRoomDraw(room) });
  await backend.writeRoomParticipants(room, CODE, list);
  await backend.writeRoomDraw(room, CODE);
  const loaded = await state();
  await backend.writeRoomDraw(room, CODE);
  let now = await state();
  await assert.rejects(backend.writeRoomParticipants(room, CODE, swapped, { participantsRev: 1, drawRev: loaded.draw.rev }),
    stale('swap/draw-changed'));
  assert.deepEqual(await state(), now, 'a tab that loaded the older draw saves nothing');

  await backend.writeRoomParticipants(room, CODE, swapped, { participantsRev: 1, drawRev: now.draw.rev });
  const swap = { assignments: swapAssignments(now.draw.assignments, 'c3', 'e4'), participantsRev: 2, drawRev: now.draw.rev };
  await backend.writeRoomDraw(room, CODE);
  now = await state();
  await assert.rejects(backend.writeRoomDraw(room, CODE, swap), stale('swap/draw-changed'));
  assert.deepEqual(await state(), now, 'a draw written between the two writes stays');
  await backend.writeRoomParticipants(room, CODE, list);
  now = await state();
  await assert.rejects(backend.writeRoomDraw(room, CODE, { ...swap, drawRev: now.draw.rev }), stale('swap/list-changed'));
  assert.deepEqual(await state(), now, 'a list saved between the two writes stays');

  await backend.writeRoomDraw(room, CODE);
  const base = await state();
  await backend.writeRoomParticipants(room, CODE, swapped, { participantsRev: base.list.rev, drawRev: base.draw.rev });
  const assignments = swapAssignments(base.draw.assignments, 'c3', 'e4');
  await backend.writeRoomDraw(room, CODE, { assignments, participantsRev: base.list.rev + 1, drawRev: base.draw.rev });
  const done = await state();
  assert.deepEqual(done.draw.assignments, assignments);
  assert.equal(done.draw.participantsRev, done.list.rev);
});

test('daily cap: the 26th room of the UTC day gets RoomsCapError and writes nothing', async () => {
  await env.withSecurityRulesDisabled(async (c) => c.firestore().collection('limits').doc('rooms').set({
    at: new Date(), count: ROOMS_PER_DAY, lastRoom: 'a'.repeat(64), lastPhotos: 'b'.repeat(64),
  }));
  const keys = await newKeys();
  await assert.rejects(backend.createRoom(keys, CODE), (err) => err instanceof backend.RoomsCapError
    && err.code === 'rooms/daily-cap');
  assert.equal(await backend.getRoom(keys), null);
});

// The client guesses whether limits/rooms is from the server's UTC day with its own clock; a clock a day slow
// guesses wrong, is refused once, and the retry with the other guess succeeds.
test('a phone clock a day slow still creates a room (retry with the other day guess)', async () => {
  await env.withSecurityRulesDisabled(async (c) => c.firestore().collection('limits').doc('rooms').set({
    at: new Date(Date.now() - DAY_MS), count: 3, lastRoom: 'a'.repeat(64), lastPhotos: 'b'.repeat(64),
  }));
  const keys = await newKeys();
  const realNow = Date.now;
  Date.now = () => realNow() - DAY_MS;
  try {
    await backend.createRoom(keys, CODE);
  } finally {
    Date.now = realNow;
  }
  let count;
  await env.withSecurityRulesDisabled(async (c) => {
    count = (await c.firestore().collection('limits').doc('rooms').get()).data().count;
  });
  assert.equal(count, 1);
  assert.ok(await backend.getRoom(keys));
});
