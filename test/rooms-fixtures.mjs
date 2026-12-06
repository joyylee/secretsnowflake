// Client-shaped writes for the rooms rules suites. Each override breaks one part of a write at a time.
import { randomBytes } from 'node:crypto';
import firebase from 'firebase/compat/app';
import { roomKeysFor, roomOrganizerKey, sha256Hex } from './rules-env.mjs';

export const DAY_MS = 86400000;
export const MIN_MS = 60000;
export const ROOM_ORGANIZER_CODE = `room-organizer-${process.pid}`;
const { Timestamp, FieldValue } = firebase.firestore;

export const inMs = (ms) => Timestamp.fromMillis(Date.now() + ms);
export const inDays = (d) => inMs(d * DAY_MS);
export const newRoom = (passcode = 'snow cocoa mitten sled') => roomKeysFor(randomBytes(16).toString('hex'), passcode);
const dayOf = (ts) => Math.floor(ts.toMillis() / DAY_MS);
const today = () => Math.floor(Date.now() / DAY_MS);

export function roomsFixtures(db) {
  const roomRef = (g) => db.collection('rooms').doc(g);
  const profileRef = (g, id) => roomRef(g).collection('profiles').doc(id);
  const metaRef = (g, doc) => roomRef(g).collection('meta').doc(doc);
  const limitsRef = () => db.collection('limits').doc('rooms');

  async function limitsBefore() {
    const snap = await limitsRef().get();
    return snap.exists ? snap.data() : null;
  }

  // Same writes as createRoom in js/backend.js, as a batch.
  async function createRoomBatch({ r, group, photos }, o = {}) {
    const prev = o.prev !== undefined ? o.prev : await limitsBefore();
    const count = o.count ?? (prev && dayOf(prev.at) === today() ? prev.count + 1 : 1);
    const expireAt = o.expireAt ?? inDays(55);
    const batch = db.batch();
    if (!o.skipLimits) {
      batch.set(limitsRef(), {
        at: o.at ?? FieldValue.serverTimestamp(),
        count,
        lastRoom: sha256Hex(o.lastRoomOf ?? group),
        lastPhotos: sha256Hex(o.lastPhotosOf ?? photos),
      });
    }
    if (!o.skipRoom) {
      batch.set(roomRef(group), {
        photos: o.roomPhotos ?? photos,
        n: o.n ?? 0,
        createdAt: o.createdAt ?? FieldValue.serverTimestamp(),
        expireAt,
        ...(o.extra ?? {}),
      });
    }
    if (!o.skipPhotoKey) batch.set(db.collection('photoKeys').doc(photos), { expireAt: o.photoKeyExpireAt ?? expireAt });
    if (!o.skipOrganizer) {
      batch.set(metaRef(group, 'organizer'), {
        org: o.org ?? roomOrganizerKey(r ?? 'no-r', ROOM_ORGANIZER_CODE),
        expireAt: o.organizerExpireAt ?? expireAt,
        ...(o.organizerExtra ?? {}),
      });
    }
    for (const extraRoom of o.alsoRooms ?? []) {
      batch.set(roomRef(extraRoom.group), { photos: extraRoom.photos, n: 0, createdAt: FieldValue.serverTimestamp(), expireAt });
      batch.set(metaRef(extraRoom.group, 'organizer'), { org: 'a'.repeat(64), expireAt });
      if (extraRoom.photos !== photos) batch.set(db.collection('photoKeys').doc(extraRoom.photos), { expireAt });
    }
    return batch.commit();
  }

  const profile = (room, id, overrides = {}) => ({
    name: 'Snowy',
    allergies: 'peanuts',
    color1: '#1a2b3c',
    color2: '#FFAA00',
    photos: [`r/${room.photos}/${id}/0.jpg`],
    updatedAt: FieldValue.serverTimestamp(),
    ...overrides,
  });

  // Same writes as createRoomProfile in js/backend.js: bump the room counter and create p{n+1} together.
  async function addProfile(room, o = {}) {
    const snap = await roomRef(room.group).get();
    const n = snap.data().n + (o.step ?? 1);
    const id = o.id ?? `p${n}`;
    const batch = db.batch();
    if (!o.skipCounter) batch.update(roomRef(room.group), { n, ...(o.counterExtra ?? {}) });
    if (!o.skipProfile) {
      batch.set(profileRef(room.group, id),
        profile(room, id, { expireAt: o.expireAt ?? snap.data().expireAt, ...(o.overrides ?? {}) }));
    }
    await batch.commit();
    return id;
  }

  return { roomRef, profileRef, metaRef, limitsRef, limitsBefore, createRoomBatch, profile, addProfile };
}

// Writes a room as an admin would find it later, e.g. expired; rules are bypassed.
export async function seedRoomDirect(env, room, expireAt, { n = 1 } = {}) {
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    const roomDoc = d.collection('rooms').doc(room.group);
    await roomDoc.set({ photos: room.photos, n, createdAt: Timestamp.now(), expireAt });
    await roomDoc.collection('meta').doc('organizer')
      .set({ org: roomOrganizerKey(room.r, ROOM_ORGANIZER_CODE), expireAt });
    await roomDoc.collection('profiles').doc('p1').set({
      name: 'Snowy', allergies: '', color1: '#000000', color2: '#ffffff', photos: [], updatedAt: Timestamp.now(), expireAt,
    });
    await d.collection('photoKeys').doc(room.photos).set({ expireAt });
  });
}
