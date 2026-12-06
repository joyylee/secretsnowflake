import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

export const GROUP_PLACEHOLDER = 'REPLACE_WITH_PASSCODE_SHA256';
export const PHOTOS_PLACEHOLDER = 'REPLACE_WITH_PHOTOS_SHA256';
export const sha256Hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
// Must match js/passcode.js keysFor().
export const keysFor = (passcode) => ({ group: sha256Hex(passcode), photos: sha256Hex(`photos:${passcode}`) });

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
export function startEnv({ group, photos, firestorePhotos = photos }) {
  return initializeTestEnvironment({
    projectId: 'demo-secretsnowflake',
    firestore: {
      rules: rulesWith('firestore.rules', { [GROUP_PLACEHOLDER]: group, [PHOTOS_PLACEHOLDER]: firestorePhotos }),
      host: '127.0.0.1',
      port: 8080,
    },
    storage: { rules: rulesWith('storage.rules', { [PHOTOS_PLACEHOLDER]: photos }), host: '127.0.0.1', port: 9199 },
  });
}
