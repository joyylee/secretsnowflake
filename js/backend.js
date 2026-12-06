import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getFirestore, connectFirestoreEmulator, collection, doc, getDocs, getDoc, setDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import {
  getStorage, connectStorageEmulator, ref, uploadBytes, getDownloadURL, deleteObject,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js';
import { firebaseConfig, firestoreDatabaseId } from './firebase-config.js';

const isLocal = ['127.0.0.1', 'localhost'].includes(location.hostname);
const useEmulator = isLocal && new URLSearchParams(location.search).has('emulator');

const config = useEmulator
  ? { apiKey: 'demo', projectId: 'demo-secretsnowflake', storageBucket: 'demo-secretsnowflake.appspot.com', appId: 'demo' }
  : firebaseConfig;

const app = initializeApp(config);
// The emulator test harness (@firebase/rules-unit-testing 6.0.0) loads rules into (default) only.
const db = getFirestore(app, useEmulator ? '(default)' : firestoreDatabaseId);
const storage = getStorage(app);
if (useEmulator) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}

export const MAX_PHOTOS = 12;
export const isFirestoreDenied = (err) => err?.code === 'permission-denied';
export const isStorageDenied = (err) => err?.code === 'storage/unauthorized';

const profilesOf = (g) => collection(db, 'groups', g, 'profiles');

export async function listProfiles(g) {
  const snap = await getDocs(profilesOf(g));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export async function getProfile(g, id) {
  const snap = await getDoc(doc(profilesOf(g), id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export const newProfileId = (g) => doc(profilesOf(g)).id;

export function newPhotoPath(photosKey, profileId) {
  return `photos/${photosKey}/${profileId}/${crypto.randomUUID()}.jpg`;
}

export async function uploadPhoto(path, blob) {
  await uploadBytes(ref(storage, path), blob, { contentType: 'image/jpeg' });
}

export async function deletePhoto(path) {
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

export async function saveProfile(g, id, { name, allergies, notes, color1, color2, photos }) {
  await setDoc(doc(profilesOf(g), id), {
    name, allergies, color1, color2, photos, updatedAt: serverTimestamp(),
    // Sent only when filled in, so saves keep working against rules published before notes existed.
    ...(notes ? { notes } : {}),
  });
}
