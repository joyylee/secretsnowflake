import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

export const GROUP_PLACEHOLDER = 'REPLACE_WITH_PASSCODE_SHA256';
export const PHOTOS_PLACEHOLDER = 'REPLACE_WITH_PHOTOS_SHA256';
export const ORGANIZER_PLACEHOLDER = 'REPLACE_WITH_ORGANIZER_SHA256';
export const sha256Hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
// Must match js/passcode.js keysFor().
export const keysFor = (passcode) => ({ group: sha256Hex(passcode), photos: sha256Hex(`photos:${passcode}`) });
// Independent of js/draw.js on purpose, so a mismatch between the browser and the rules shows up in tests.
export const organizerKey = (code) => sha256Hex(`organizer:${code}`);
export const proofFor = (doc, rev, org) => sha256Hex(`${doc}:${rev}:${org}`);
// Shared by test/dev.mjs and test/e2e-draw.mjs, which reloads the rules with it.
export const DEV_ORGANIZER_CODE = process.env.DEV_ORGANIZER_CODE || 'snowy-owl-dev-organizer';
// Must match js/rooms.js; written independently, like organizerKey above.
export const roomKeysFor = (r, passcode) => ({
  r, group: sha256Hex(`group:${r}:${passcode}`), photos: sha256Hex(`photos:${r}:${passcode}`),
});
export const roomOrganizerKey = (r, code) => sha256Hex(`organizer:${r}:${code}`);

const FIRESTORE = { host: '127.0.0.1', port: 8080 };
const STORAGE = { host: '127.0.0.1', port: 9199 };

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

export function rulesWith(name, replacements) {
  let src = read(name);
  for (const [placeholder, hash] of Object.entries(replacements)) {
    if (!src.includes(placeholder)) throw new Error(`${name} lost its ${placeholder} placeholder`);
    src = src.replaceAll(placeholder, hash);
  }
  return src;
}

// Hashes are injected into the running emulator only, so no hash is ever written to disk.
// firestorePhotos lets a test simulate the two rules files disagreeing on the photos hash.
// organizer defaults to a random key, so callers that do not test the organizer cannot write meta docs.
// editFirestoreRules lets a test load an older version of the rules, as an organizer who has not re-published would have.
export function startEnv({
  group, photos, firestorePhotos = photos, organizer = organizerKey(`unused-${Math.random()}`), editFirestoreRules = (src) => src,
}) {
  return initializeTestEnvironment({
    projectId: 'demo-secretsnowflake',
    firestore: {
      rules: editFirestoreRules(rulesWith('firestore.rules', {
        [GROUP_PLACEHOLDER]: group, [PHOTOS_PLACEHOLDER]: firestorePhotos, [ORGANIZER_PLACEHOLDER]: organizer,
      })),
      ...FIRESTORE,
    },
    storage: { rules: rulesWith('storage.rules', { [PHOTOS_PLACEHOLDER]: photos }), ...STORAGE },
  });
}

// The Firestore emulator takes one ruleset per project (firebase-tools 15.38.1 lib/emulator/firestoreEmulator.js:94)
// and warns "does not support multiple databases yet" for a multi-database firebase.json (controller.js:479), so the rooms suites load firestore-rooms.rules on their
// own, into (default), which is where rooms live in production too. storage.rules is the same file as above.
export function startRoomsEnv({ legacyPhotos = sha256Hex(`unused-${Math.random()}`), editFirestoreRules = (src) => src } = {}) {
  return initializeTestEnvironment({
    projectId: 'demo-secretsnowflake',
    firestore: { rules: editFirestoreRules(read('firestore-rooms.rules')), ...FIRESTORE },
    storage: { rules: rulesWith('storage.rules', { [PHOTOS_PLACEHOLDER]: legacyPhotos }), ...STORAGE },
  });
}
