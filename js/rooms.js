// Pure room key logic: no DOM, no Firebase. Works in browsers and Node 20+ (globalThis.crypto).
import { sha256Hex } from './passcode.js';

const DAY_MS = 86400000;
// firestore-rooms.rules accepts expireAt up to request.time + 60 days; sending 55 tolerates a phone clock up to
// 5 days fast. The Storage lifecycle Age (SETUP.md) stays at 60, measured from each upload.
export const ROOM_DAYS = 55;
export const roomExpireAtMs = (nowMs = Date.now()) => nowMs + ROOM_DAYS * DAY_MS;

export const ROOMS_PER_DAY = 25;
export const PROFILES_PER_ROOM = 20;

// R: 128 random bits, carried in the share link as ?r=.
export function newRoomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const isRoomId = (r) => typeof r === 'string' && /^[0-9a-f]{32}$/.test(r);

// G unlocks the room in Firestore, S its photos in Storage. Both are salted with R, which a photo link does not
// contain, so a forwarded photo link cannot be cracked offline without the room link. Trimmed like the passcode.
export async function roomKeysFor(r, passcode) {
  const p = passcode.trim();
  const [group, photos] = await Promise.all([sha256Hex(`group:${r}:${p}`), sha256Hex(`photos:${r}:${p}`)]);
  return { r, group, photos };
}

// The room's ORG for the draw (firestore-rooms.rules meta/organizer); proofs use organizerProof from draw.js.
export const roomOrganizerKey = (r, code) => sha256Hex(`organizer:${r}:${code.trim()}`);

export const roomPhotoPath = (photosKey, profileId, slot) => `r/${photosKey}/${profileId}/${slot}.jpg`;

// Checks for the create-room form. Each returns a message for whoever fills it in, or '' when the value is fine.
export const PASSCODE_MIN = 12;
export const ROOM_NAME_MAX = 40;
const PEOPLE_MAX = 30;
const PERSON_NAME_MAX = 60;

export const passcodeProblem = (passcode) => (passcode.trim().length >= PASSCODE_MIN ? ''
  : `Make the passcode at least ${PASSCODE_MIN} characters long, or tap Suggest for 4 random words.`);

// Members can read the draw proofs and try organizer codes against them offline (SETUP.md "Rooms"), so the code must
// be long and must not contain the passcode (passcode plus one word is ~11 bits for a member to guess): 5 words of
// 3+ letters or 24 characters, with at least 10 different characters so "aaaa..." does not pass. The site suggests
// 6 words (66 bits).
export const ORGANIZER_WORDS = 6;
// Edge separators are dropped so a passcode of only hyphens cannot refuse every code (suggestCode would never end).
const comparable = (text) => text.toLowerCase().replace(/[\s-]+/g, '-').replace(/^-|-$/g, '');
export function organizerCodeProblem(code, passcode) {
  const c = code.trim();
  if (!c) return 'Choose an organizer\'s code, or tap Suggest.';
  const p = comparable(passcode);
  if (p && comparable(c).includes(p)) return 'The organizer\'s code must not contain the passcode.';
  if (new Set(c.toLowerCase()).size < 10) return 'Use at least 10 different characters in the organizer\'s code, or tap Suggest.';
  const words = c.split(/[\s-]+/).filter((w) => w.length >= 3).length;
  return words >= 5 || c.length >= 24 ? ''
    : 'Make the organizer\'s code at least 5 words or 24 characters long, or tap Suggest.';
}

// One name per line: trimmed, blank lines dropped, and a repeat of an earlier name (ignoring case) dropped.
export function attendeeNames(text) {
  const names = [];
  for (const line of text.split('\n')) {
    const name = line.trim();
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  const long = names.find((n) => n.length > PERSON_NAME_MAX);
  if (long) return { error: `"${long.slice(0, 20)}…" is longer than ${PERSON_NAME_MAX} characters. Shorten it.` };
  if (names.length < 2) return { error: 'Add at least 2 people, one name per line.' };
  if (names.length > PEOPLE_MAX) return { error: `A room can hold up to ${PEOPLE_MAX} people; this list has ${names.length}.` };
  return { names };
}
