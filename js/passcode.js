const KEY = 'snowflake.keys';

// crypto.subtle exists only in secure contexts (https, or http on 127.0.0.1/localhost).
export const hasWebCrypto = () => Boolean(globalThis.crypto?.subtle);

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// group unlocks Firestore; photos unlocks Storage. They differ so a photo link never carries the Firestore key.
export async function keysFor(passcode) {
  const [group, photos] = await Promise.all([sha256Hex(passcode), sha256Hex(`photos:${passcode}`)]);
  return { group, photos };
}

export function savedKeys() {
  try {
    const keys = JSON.parse(sessionStorage.getItem(KEY));
    return keys?.group && keys?.photos ? keys : null;
  } catch {
    return null;
  }
}
export const saveKeys = (keys) => sessionStorage.setItem(KEY, JSON.stringify(keys));
export const forgetKeys = () => sessionStorage.removeItem(KEY);
