import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDocs, getDoc, setDoc, deleteDoc, serverTimestamp,
  runTransaction, Timestamp,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import {
  getStorage, connectStorageEmulator, ref, uploadBytes, getDownloadURL, deleteObject,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js';
import { firebaseConfig, firestoreDatabaseId } from './firebase-config.js';
import { appCheck } from './app-check-config.js';
import { drawAssignments, isDerangementOf, newDrawId, organizerKey, organizerProof } from './draw.js';
import { sha256Hex } from './passcode.js';
import { ROOMS_PER_DAY, roomExpireAtMs, roomOrganizerKey } from './rooms.js';

const isLocal = ['127.0.0.1', 'localhost'].includes(location.hostname);
const useEmulator = isLocal && new URLSearchParams(location.search).has('emulator');

const config = useEmulator
  ? { apiKey: 'demo', projectId: 'demo-secretsnowflake', storageBucket: 'demo-secretsnowflake.appspot.com', appId: 'demo' }
  : firebaseConfig;

const app = initializeApp(config);
// Must run before Firestore or Storage are used (https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider).
// Loaded only when enabled, so the site makes no reCAPTCHA request until then. A placeholder key cannot get tokens,
// so it is skipped with a warning rather than started.
const appCheckKeyMissing = appCheck.siteKey.startsWith('REPLACE_WITH_');
if (appCheck.enabled && appCheckKeyMissing) {
  console.warn('App Check is enabled but js/app-check-config.js still has the placeholder site key; App Check not started.');
}
if (appCheck.enabled && !appCheckKeyMissing) {
  const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import(
    'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js');
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheck.siteKey), isTokenAutoRefreshEnabled: true });
}
// The emulator test harness (@firebase/rules-unit-testing 6.0.0) loads rules into (default) only.
const db = getFirestore(app, useEmulator ? '(default)' : firestoreDatabaseId);
// Rooms live in (default) because Storage rules can only read that database (SETUP.md "Rooms"). In the emulator
// this is the same instance as db, so it is connected once.
const roomsDb = getFirestore(app, '(default)');
const storage = getStorage(app);
if (useEmulator) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}

export const MAX_PHOTOS = 3;
export const isFirestoreDenied = (err) => err?.code === 'permission-denied';
export const isStorageDenied = (err) => err?.code === 'storage/unauthorized';

const profilesOf = (g) => collection(db, 'groups', g, 'profiles');

async function listSorted(profiles) {
  const snap = await getDocs(profiles);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

async function readProfile(profileRef) {
  const snap = await getDoc(profileRef);
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export const listProfiles = (g) => listSorted(profilesOf(g));
export const getProfile = (g, id) => readProfile(doc(profilesOf(g), id));

export const newProfileId = (g) => doc(profilesOf(g)).id;

export function newPhotoPath(photosKey, profileId) {
  return `photos/${photosKey}/${profileId}/${crypto.randomUUID()}.jpg`;
}

// Room photos reuse fixed slot paths, so a cached link for a path may point at a replaced or deleted file.
export async function uploadPhoto(path, blob) {
  urlCache.delete(path);
  await uploadBytes(ref(storage, path), blob, { contentType: 'image/jpeg' });
}

export async function deletePhoto(path) {
  urlCache.delete(path);
  try {
    await deleteObject(ref(storage, path));
  } catch (err) {
    if (err?.code !== 'storage/object-not-found') throw err;
  }
}

const urlCache = new Map();
export function photoUrl(path) {
  if (!urlCache.has(path)) {
    urlCache.set(path, getDownloadURL(ref(storage, path)).catch((err) => {
      urlCache.delete(path);
      throw err;
    }));
  }
  return urlCache.get(path);
}

const profileFields = ({ name, allergies, notes, participant, color1, color2, photos }) => ({
  name, allergies, color1, color2, photos, updatedAt: serverTimestamp(),
  // Sent only when filled in, so saves keep working against rules published before notes existed.
  ...(notes ? { notes } : {}),
  ...(participant ? { participant } : {}),
});

// Rules published before the participant tag existed refuse it, so such a save is retried once without it.
async function untaggedIfRefused(fields, write) {
  try {
    return await write(fields);
  } catch (err) {
    if (!fields.participant || !isFirestoreDenied(err)) throw err;
    return write({ ...fields, participant: undefined });
  }
}

export async function saveProfile(g, id, fields) {
  await untaggedIfRefused(fields, (f) => setDoc(doc(profilesOf(g), id), profileFields(f)));
}

// The doc goes first: rules published before deletes were allowed refuse it, and then nothing is lost. Photos are
// removed afterwards on a best-effort basis; one that fails is left unreferenced, like photos from a failed save.
async function deleteProfileAt(profileRef) {
  const profile = await readProfile(profileRef);
  if (!profile) return;
  await deleteDoc(profileRef);
  await Promise.allSettled(profile.photos.map(deletePhoto));
}

export const deleteProfile = (g, id) => deleteProfileAt(doc(profilesOf(g), id));

const metaRef = (g, name) => doc(db, 'groups', g, 'meta', name);

async function readMeta(metaDoc) {
  const snap = await getDoc(metaDoc);
  return snap.exists() ? snap.data() : null;
}

// { people: {participantId: name}, profiles: {participantId: profileId}, rev, ... } or null before the first save.
export const readParticipants = (g) => readMeta(metaRef(g, 'participants'));
// { assignments: {giverId: receiverId}, participantsRev, drawId, rev, ... } or null before the first draw.
// It belongs to the current list only while participantsRev equals the participants doc's rev.
export const readDraw = (g) => readMeta(metaRef(g, 'draw'));
// { links: {participantId: profileId | 'none'}, rev, ... } or null: the organizer's hand links. A doc of its own, so
// changing one does not touch the participants rev the draw is tied to.
export const readLinks = (g) => readMeta(metaRef(g, 'links'));

// The rules accept exactly the next rev, signed with ORG. A denied write means a wrong organizer code, or another
// organizer write to the same doc committed first: the transaction is not retried then, because the rules already
// see the new rev (observed in the emulator, test/e2e-draw.mjs). Each call writes one doc: the draw rules read the
// participants doc with get(), which sees the state before the request, so a batch that changes both would be refused.
async function signedWrite(metaDoc, org, build) {
  const name = metaDoc.id;
  return runTransaction(metaDoc.firestore, async (tx) => {
    const current = await tx.get(metaDoc);
    const rev = current.exists() ? current.data().rev + 1 : 1;
    const data = { ...(await build(tx, current)), rev, proof: await organizerProof(name, rev, org) };
    tx.set(metaDoc, data);
    return data;
  });
}

const participantsFields = ({ people, profiles }) => ({ people, profiles, updatedAt: serverTimestamp() });

// A swap keeps the matches of one stored draw, so it is worked out from a list rev and a draw rev
// ({ participantsRev, drawRev }). If another tab or device saved the list or wrote the draw since, the swap would
// bring back an old draw (everyone's match changes), so its writes are refused, checked inside their transactions.
export class StaleSwapError extends Error {
  constructor(what) {
    super(`the ${what} changed since the swap was worked out`);
    this.code = `swap/${what}-changed`;
  }
}
const revOf = (snap) => (snap.exists() ? snap.data().rev : 0);
function checkSwapBase(base, participantsSnap, drawSnap) {
  if (revOf(participantsSnap) !== base.participantsRev) throw new StaleSwapError('list');
  if (revOf(drawSnap) !== base.drawRev) throw new StaleSwapError('draw');
}

// The list write of a swap (base given) is refused unless the list and the draw are still those of its base.
const listBuild = (list, drawDoc, base, extra = {}) => async (tx, current) => {
  if (base) checkSwapBase(base, current, await tx.get(drawDoc));
  return { ...participantsFields(list), ...extra };
};

// Draws against the participants list as stored now, so the result always matches the current rev. A swap
// ({ assignments, participantsRev, drawRev }) writes its assignments instead, and only onto the list and draw revs it
// was worked out from.
async function drawFields(tx, participantsDoc, current, swap) {
  const p = await tx.get(participantsDoc);
  if (!p.exists()) throw new Error('save the participants before drawing');
  const { people, rev } = p.data();
  const ids = Object.keys(people);
  if (swap) {
    checkSwapBase(swap, p, current);
    if (!isDerangementOf(ids, swap.assignments)) throw new StaleSwapError('list');
  }
  return {
    assignments: swap?.assignments ?? drawAssignments(ids), drawId: newDrawId(), participantsRev: rev,
    createdAt: serverTimestamp(),
  };
}

export const writeParticipants = async (g, orgCode, list, swapBase) => signedWrite(
  metaRef(g, 'participants'), await organizerKey(orgCode), listBuild(list, metaRef(g, 'draw'), swapBase),
);

export const writeDraw = async (g, orgCode, swap) => signedWrite(
  metaRef(g, 'draw'), await organizerKey(orgCode), (tx, current) => drawFields(tx, metaRef(g, 'participants'), current, swap),
);

const linksFields = (links) => ({ links, updatedAt: serverTimestamp() });

export const writeLinks = async (g, orgCode, links) => signedWrite(
  metaRef(g, 'links'), await organizerKey(orgCode), () => linksFields(links),
);

// Rooms (firestore-rooms.rules, (default) database). A room handle is { r, group, photos, expireAt, n } from
// createRoom or getRoom; r is the id from the link, group and photos come from roomKeysFor in rooms.js.
const roomRef = (g) => doc(roomsDb, 'rooms', g);
const roomProfilesOf = (g) => collection(roomRef(g), 'profiles');
const roomMetaRef = (g, name) => doc(roomRef(g), 'meta', name);
const limitsRef = doc(roomsDb, 'limits', 'rooms');
const DAY_MS = 86400000;

export class RoomsCapError extends Error {
  constructor() {
    super(`${ROOMS_PER_DAY} rooms were already started today (UTC); try again tomorrow`);
    this.code = 'rooms/daily-cap';
  }
}

// The rules count rooms per UTC day of the server clock. The client can only guess whether the stored limiter
// is from today, so on a refusal it retries once with the other guess (a phone clock on the wrong side of
// midnight). One transaction bumps the limiter and creates the room, its photoKey and its organizer key.
export async function createRoom({ r, group, photos }, orgCode) {
  const org = await roomOrganizerKey(r, orgCode);
  const [lastRoom, lastPhotos] = await Promise.all([sha256Hex(group), sha256Hex(photos)]);
  const expireAt = Timestamp.fromMillis(roomExpireAtMs());
  const attempt = (sameDay) => runTransaction(roomsDb, async (tx) => {
    const limits = await tx.get(limitsRef);
    const continues = limits.exists() && sameDay(limits.data().at);
    const count = continues ? limits.data().count + 1 : 1;
    if (count > ROOMS_PER_DAY) throw new RoomsCapError();
    tx.set(limitsRef, { at: serverTimestamp(), count, lastRoom, lastPhotos });
    tx.set(roomRef(group), { photos, n: 0, createdAt: serverTimestamp(), expireAt });
    tx.set(doc(roomsDb, 'photoKeys', photos), { expireAt });
    tx.set(roomMetaRef(group, 'organizer'), { org, expireAt });
  });
  const clientSameDay = (at) => Math.floor(at.toMillis() / DAY_MS) === Math.floor(Date.now() / DAY_MS);
  try {
    await attempt(clientSameDay);
  } catch (first) {
    if (!(first instanceof RoomsCapError) && !isFirestoreDenied(first)) throw first;
    try {
      await attempt((at) => !clientSameDay(at));
    } catch (second) {
      throw first instanceof RoomsCapError ? first : second;
    }
  }
  return { r, group, photos, expireAt, n: 0 };
}

// null when no room has these keys (wrong passcode or link); expired rooms are returned with expired: true.
export async function getRoom({ r, group, photos }) {
  const snap = await getDoc(roomRef(group));
  if (!snap.exists() || snap.data().photos !== photos) return null;
  const { expireAt, n } = snap.data();
  return { r, group, photos, expireAt, n, expired: expireAt.toMillis() <= Date.now() };
}

export const listRoomProfiles = (room) => listSorted(roomProfilesOf(room.group));
export const getRoomProfile = (room, id) => readProfile(doc(roomProfilesOf(room.group), id));

// Profile ids come from the room counter (p1..p20), so the id is known only after this commits; the profile is
// created without photos, which go into its fixed slots (roomPhotoPath) and are saved with saveRoomProfile.
export async function createRoomProfile(room, fields) {
  return untaggedIfRefused(fields, (f) => runTransaction(roomsDb, async (tx) => {
    const snap = await tx.get(roomRef(room.group));
    const n = snap.data().n + 1;
    const id = `p${n}`;
    tx.update(roomRef(room.group), { n });
    tx.set(doc(roomProfilesOf(room.group), id), { ...profileFields({ ...f, photos: [] }), expireAt: room.expireAt });
    return id;
  }));
}

export async function saveRoomProfile(room, id, fields) {
  await untaggedIfRefused(fields, (f) => setDoc(doc(roomProfilesOf(room.group), id), { ...profileFields(f), expireAt: room.expireAt }));
}

export const deleteRoomProfile = (room, id) => deleteProfileAt(doc(roomProfilesOf(room.group), id));

export const readRoomParticipants = (room) => readMeta(roomMetaRef(room.group, 'participants'));
export const readRoomDraw = (room) => readMeta(roomMetaRef(room.group, 'draw'));
export const readRoomLinks = (room) => readMeta(roomMetaRef(room.group, 'links'));

export const writeRoomParticipants = async (room, orgCode, list, swapBase) => signedWrite(
  roomMetaRef(room.group, 'participants'), await roomOrganizerKey(room.r, orgCode),
  listBuild(list, roomMetaRef(room.group, 'draw'), swapBase, { expireAt: room.expireAt }),
);

export const writeRoomDraw = async (room, orgCode, swap) => signedWrite(
  roomMetaRef(room.group, 'draw'), await roomOrganizerKey(room.r, orgCode),
  async (tx, current) => ({
    ...(await drawFields(tx, roomMetaRef(room.group, 'participants'), current, swap)), expireAt: room.expireAt,
  }),
);

export const writeRoomLinks = async (room, orgCode, links) => signedWrite(
  roomMetaRef(room.group, 'links'), await roomOrganizerKey(room.r, orgCode), () => ({ ...linksFields(links), expireAt: room.expireAt }),
);
