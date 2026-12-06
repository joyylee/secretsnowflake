// Rooms in the browser, against `npm run dev`: create, join by link, wrong passcode, "my profile", photos in fixed
// slots, room organizer and draw, delete, room full, App Check wiring, the group without ?r= unaffected, a closed
// room, a broken link and the daily cap. It loads firestore-rooms.rules into the emulator itself (rooms live in
// (default), like in production) and puts the group's rules back at the end. Re-runnable: it clears the emulator
// data first. E2E_WIDTH / E2E_HEIGHT change the phone viewport.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startEnv, startRoomsEnv, keysFor, roomKeysFor } from './rules-env.mjs';
import { WORDS } from '../js/words.js';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5500/';
const PASSCODE = process.env.DEV_PASSCODE || 'let-it-snow';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const VIEWPORT = { width: Number(process.env.E2E_WIDTH || 375), height: Number(process.env.E2E_HEIGHT || 812) };
const mobile = { viewport: VIEWPORT, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const step = (msg) => console.log(`ok - ${msg}`);

const ROOM_PASSCODE = 'snow-cocoa-mitten-sled';
const ROOM_ORG = 'frosty-owl-maple-cocoa-lantern';
const ROOM_NAME = 'Snow Crew';
// Must match the emulator storageBucket in js/backend.js.
const BUCKET = 'gs://demo-secretsnowflake.appspot.com';
const legacy = keysFor(PASSCODE);
const roomsRules = () => startRoomsEnv({ legacyPhotos: legacy.photos });
const groupRules = () => startEnv(legacy);

async function asAdmin(fn, { clear = false, rules = roomsRules } = {}) {
  const env = await rules();
  let result;
  try {
    if (clear) { await env.clearFirestore(); await env.clearStorage(); }
    await env.withSecurityRulesDisabled(async (c) => { result = await fn(c.firestore(), c.storage(BUCKET)); });
  } finally { await env.cleanup(); }
  return result;
}
const loadRules = async (rules) => (await rules()).cleanup();

await asAdmin(async (db) => {
  await db.collection('groups').doc(legacy.group).collection('profiles').doc('legacyHolly')
    .set({ name: 'Legacy Holly', allergies: '', color1: '#c56b3d', color2: '#ceab79', photos: [], updatedAt: new Date() });
}, { clear: true });

const browser = await chromium.launch();
const pageErrors = [];
const requests = [];
async function openPage(context, url) {
  const page = await context.newPage();
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => d.accept());
  if (url) await page.goto(url);
  return page;
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/rooms-r2-${name}.png`, fullPage: true });
const overflows = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
const noOverflow = async (page, where) => assert.equal(await overflows(page), false, `no horizontal scroll on ${where}`);
const backendCalls = () => requests.filter((u) => /:(8080|9199)\/|gstatic\.com\/firebasejs/.test(u));
const appCheckCalls = () => requests.filter((u) => /firebase-app-check|recaptcha/.test(u));
const sessionText = async (page) => (await page.locator('#session').innerText()).replace(/\s+/g, ' ').trim();
const dateIn = (page, ms) => page.evaluate((t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), ms);

async function makeImage(context, width, height) {
  const helper = await context.newPage();
  const dataUrl = await helper.evaluate(([w, h]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#0b6e4f'; g.fillRect(0, 0, w, h);
    return c.toDataURL('image/jpeg');
  }, [width, height]);
  await helper.close();
  return { name: `${width}x${height}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(dataUrl.split(',')[1], 'base64') };
}
const galleryDims = (page) => page.$$eval('#gallery img', (imgs) => Promise.all(imgs.map(async (img) => {
  await img.decode();
  return [img.naturalWidth, img.naturalHeight];
})));

// --- Create --------------------------------------------------------------------------------------------------
const ownerContext = await browser.newContext({ ...mobile, permissions: ['clipboard-read', 'clipboard-write'] });
const owner = await openPage(ownerContext, `${BASE}?emulator`);
await owner.getByRole('link', { name: 'Start a new room' }).click();
await owner.getByRole('heading', { name: 'Start a new room' }).waitFor();
assert.equal(await owner.locator('#session').isHidden(), true);
const suggested = await owner.locator('#c-passcode').inputValue();
assert.equal(suggested.split('-').length, 4);
assert.ok(suggested.split('-').every((w) => WORDS.includes(w)), suggested);
const suggestedOrg = await owner.locator('#c-org').inputValue();
assert.equal(suggestedOrg.split('-').length, 6, 'the organizer\'s code suggestion is 6 words (66 bits)');
assert.ok(suggestedOrg.split('-').every((w) => WORDS.includes(w)), suggestedOrg);
await owner.locator('#c-passcode-suggest').click();
assert.notEqual(await owner.locator('#c-passcode').inputValue(), suggested);
await owner.waitForTimeout(300);
assert.deepEqual(backendCalls(), [], 'no Firebase traffic before Start the room');
await noOverflow(owner, 'the create form');
await shot(owner, '01-create');
step('gate links to "Start a new room"; the form suggests a 4-word passcode and a 6-word organizer\'s code from the wordlist; nothing is sent yet');

const createError = owner.locator('#create-error');
const submitCreate = () => owner.getByRole('button', { name: 'Start the room' }).click();
await owner.locator('#c-name').fill(ROOM_NAME);
await owner.locator('#c-passcode').fill('too-short');
await owner.locator('#c-people').fill('Ann\n');
await submitCreate();
await createError.getByText('Make the passcode at least 12 characters long').waitFor();
await owner.locator('#c-passcode').fill(ROOM_PASSCODE);
await submitCreate();
await createError.getByText('Add at least 2 people, one name per line.').waitFor();
await owner.locator('#c-people').fill('Ann\n  Bo  \nBO\n\nCy\n');
await owner.locator('#c-org').fill(` ${ROOM_PASSCODE.toUpperCase()}  fig `);
await submitCreate();
await createError.getByText('The organizer\'s code must not contain the passcode.').waitFor();
await owner.locator('#c-org').fill('owl tea cup fig');
await submitCreate();
await createError.getByText('Make the organizer\'s code at least 5 words or 24 characters long').waitFor();
await owner.locator('#c-org').fill('a'.repeat(30));
await submitCreate();
await createError.getByText('Use at least 10 different characters in the organizer\'s code').waitFor();
assert.deepEqual(backendCalls(), [], 'refused forms send nothing');
step('create refuses a short passcode, fewer than 2 names, an organizer\'s code containing the passcode, a short code and one repeated letter');

await owner.locator('#c-org').fill(ROOM_ORG);
const createdAt = Date.now();
await submitCreate();
await owner.getByRole('heading', { name: 'Your room is ready' }).waitFor();
const link = await owner.locator('#s-link').inputValue();
const r = new URL(link).searchParams.get('r');
assert.match(r, /^[0-9a-f]{32}$/);
assert.equal(new URL(link).searchParams.get('name'), ROOM_NAME);
assert.ok(new URL(link).searchParams.has('emulator'));
assert.equal(await owner.locator('#s-passcode').inputValue(), ROOM_PASSCODE);
assert.equal(await owner.locator('#s-org').inputValue(), ROOM_ORG);
assert.equal(await owner.locator('#created-open').getAttribute('href'), link);
assert.equal(await owner.locator('#c-passcode').inputValue(), '', 'the create form forgets the passcode');
assert.match(await owner.locator('#view-created').innerText(), /cannot be recovered/);
const room = roomKeysFor(r, ROOM_PASSCODE);
const roomDoc = await asAdmin((db) => db.collection('rooms').doc(room.group).get().then((d) => d.data()));
assert.equal(roomDoc.photos, room.photos);
const expireMs = roomDoc.expireAt.toMillis();
assert.ok(Math.abs(expireMs - (createdAt + 55 * 86400000)) < 5 * 60000, 'expires 55 days after creation');
const closesOn = await dateIn(owner, expireMs);
assert.equal(await owner.locator('#created-expiry').textContent(), `This room closes on ${closesOn}.`);
assert.equal(await owner.locator('#created-warning').isHidden(), true);
const participants = await asAdmin((db) => db.collection('rooms').doc(room.group).collection('meta').doc('participants').get()
  .then((d) => d.data()));
assert.deepEqual(Object.values(participants.people), ['Ann', 'Bo', 'Cy']);
assert.deepEqual(participants.profiles, {});
const idOf = Object.fromEntries(Object.entries(participants.people).map(([id, n]) => [n, id]));
step('Start the room creates it (55 days) with the trimmed, de-duplicated names Ann, Bo, Cy, and shows link, passcode, organizer\'s code, closing date and "cannot be recovered" once');

await owner.getByRole('button', { name: 'Copy the room link' }).click();
await owner.getByRole('button', { name: 'Copy the room link' }).getByText('Copied').waitFor();
assert.equal(await owner.evaluate(() => navigator.clipboard.readText()), link);
await owner.getByRole('button', { name: 'Copy the passcode' }).click();
assert.equal(await owner.evaluate(() => navigator.clipboard.readText()), ROOM_PASSCODE);
await noOverflow(owner, 'the room-ready screen');
await shot(owner, '02-created');
step('Copy buttons put the link and the passcode on the clipboard and say "Copied"');

const createdValues = () => owner.$$eval('#view-created input', (i) => i.map((n) => n.value));
// Playwright cannot be relied on to restore a page from the back/forward cache, so the event a phone fires on
// leaving the page is dispatched directly.
await owner.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
assert.deepEqual(await createdValues(), ['', '', '']);
step('pagehide (leaving the page for a back/forward cache) empties the room-ready link, passcode and code fields');

await owner.$$eval('#view-created input', (inputs, v) => inputs.forEach((n, i) => { n.value = v[i]; }), [link, ROOM_PASSCODE, ROOM_ORG]);
await owner.evaluate(() => { location.hash = '#/'; });
await owner.getByRole('heading', { name: 'Welcome to the gift exchange' }).waitFor();
assert.deepEqual(await createdValues(), ['', '', '']);
step('leaving the room-ready screen by a route change empties its link, passcode and code fields');

// --- Join ----------------------------------------------------------------------------------------------------
const annContext = await browser.newContext(mobile);
const ann = await openPage(annContext, link);
await ann.getByRole('heading', { name: `Welcome to ${ROOM_NAME}` }).waitFor();
assert.equal(await ann.locator('#passcode-label').textContent(), 'Room passcode');
await noOverflow(ann, 'the room gate');
await ann.getByLabel('Room passcode').fill('snow-cocoa-mitten-sleds');
await ann.getByRole('button', { name: 'Enter' }).click();
await ann.locator('#gate-error').getByText('That passcode did not work for this room.').waitFor();
assert.equal(await ann.evaluate(() => sessionStorage.length), 0);
await shot(ann, '03-gate-wrong');
step('the link opens a room gate named after the room; a wrong passcode is refused and nothing is stored');

async function enterRoom(page, passcode = ROOM_PASSCODE) {
  await page.getByLabel('Room passcode').fill(passcode);
  await page.getByRole('button', { name: 'Enter' }).click();
}
async function pickName(page, name) {
  await page.getByRole('heading', { name: 'Who are you?' }).waitFor();
  await page.getByLabel('Your name').selectOption({ label: name });
  await page.getByRole('button', { name: 'That\'s me' }).click();
  await page.getByRole('heading', { name: `Hi, ${name}`, exact: true }).waitFor();
}
await enterRoom(ann, `  ${ROOM_PASSCODE}  `);
await ann.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.deepEqual(await ann.$$eval('#who option', (o) => o.map((n) => n.textContent)), ['Choose your name', 'Ann', 'Bo', 'Cy']);
await noOverflow(ann, 'the name step');
await shot(ann, '04-who');
await pickName(ann, 'Ann');
assert.equal(await ann.evaluate((k) => localStorage.getItem(k), `snowflake.me.${r}`), idOf.Ann);
assert.equal(await sessionText(ann), 'Signed in to the room · Leave');
assert.equal(await ann.locator('#room-info').textContent(), `${ROOM_NAME}. This room closes on ${closesOn}.`);
assert.equal(await ann.locator('#list-add').isHidden(), true);
assert.equal(await ann.locator('#me-edit').textContent(), 'Add my profile');
assert.equal(await ann.locator('#me-reveal').textContent(), 'Draw not started yet.');
assert.deepEqual(await ann.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), `snowflake.keys.room.${r}`), room);
await noOverflow(ann, 'the room list');
await shot(ann, '05-list-empty');
step('the right passcode (spaces trimmed) opens the name step with the owner\'s names; "That\'s me" remembers Ann in localStorage; the list shows the closing date and only "Add my profile"');

const wide = await makeImage(annContext, 800, 600);
const tall = await makeImage(annContext, 600, 800);
const small = await makeImage(annContext, 400, 300);
await ann.getByRole('link', { name: 'Add my profile' }).click();
await ann.getByRole('heading', { name: 'Add profile' }).waitFor();
assert.equal(await ann.getByLabel('Name', { exact: true }).inputValue(), 'Ann');
await ann.getByLabel('Allergies').fill('Peanuts');
await ann.getByLabel('Anything else?').fill('Loves tea');
await ann.locator('#f-photos').setInputFiles([wide, tall]);
await ann.waitForFunction(() => document.querySelectorAll('#edit-photos img').length === 2);
await ann.getByRole('button', { name: 'Save profile' }).click();
await ann.getByRole('heading', { name: 'Ann', exact: true }).waitFor();
await ann.waitForFunction(() => document.querySelectorAll('#gallery img[src]').length === 2);
assert.match(await ann.evaluate(() => location.hash), /^#\/p\/p1$/);
const roomProfile = (id) => asAdmin((db) => db.collection('rooms').doc(room.group).collection('profiles').doc(id).get()
  .then((d) => d.data() ?? null));
const slots = (id, ...n) => n.map((s) => `r/${room.photos}/${id}/${s}.jpg`);
assert.deepEqual((await roomProfile('p1')).photos, slots('p1', 0, 1));
assert.deepEqual(await galleryDims(ann), [[800, 600], [600, 800]]);
const srcs = await ann.$$eval('#gallery img', (imgs) => imgs.map((img) => decodeURIComponent(img.src)));
assert.ok(srcs.every((src) => src.includes(`r/${room.photos}/p1/`) && !src.includes(room.group)), 'photo links carry S, never G');
assert.equal(await ann.getByRole('link', { name: 'Edit this profile' }).isVisible(), true);
await noOverflow(ann, 'a room profile');
await shot(ann, '06-my-profile');
step('Add my profile saves p1 with 2 photos in slots 0 and 1 (links carry S, never G); my own profile shows "Edit this profile"');

const boContext = await browser.newContext(mobile);
const bo = await openPage(boContext, link);
await enterRoom(bo);
await pickName(bo, 'Bo');
await bo.locator('.card', { hasText: 'Ann' }).click();
await bo.getByRole('heading', { name: 'Ann', exact: true }).waitFor();
await bo.waitForFunction(() => document.querySelectorAll('#gallery img[src]').length === 2);
assert.equal(await bo.locator('#profile-edit').isHidden(), true);
await shot(bo, '07-other-profile');
await bo.getByRole('link', { name: 'Back to everyone' }).click();
await bo.getByRole('link', { name: 'Add my profile' }).click();
await bo.getByRole('heading', { name: 'Add profile' }).waitFor();
await bo.locator('#f-photos').setInputFiles([small]);
await bo.waitForFunction(() => document.querySelectorAll('#edit-photos img').length === 1);
await bo.getByRole('button', { name: 'Save profile' }).click();
await bo.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
assert.deepEqual((await roomProfile('p2')).photos, slots('p2', 0));
assert.equal(await bo.getByRole('link', { name: 'Edit this profile' }).isVisible(), true);
await bo.getByRole('link', { name: 'Back to everyone' }).click();
// The list keeps the previous panel until its reload resolves.
await bo.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
assert.equal(await bo.locator('#me-edit').getAttribute('href'), '#/edit/p2');
step('another member sees Ann\'s profile without an edit button, adds their own (p2) and gets "Edit my profile"');

const ann2 = await openPage(annContext, link);
await enterRoom(ann2);
await ann2.getByRole('heading', { name: 'Hi, Ann', exact: true }).waitFor();
assert.equal(await ann2.locator('#view-who').isHidden(), true);
assert.equal(await ann2.locator('#me-edit').textContent(), 'Edit my profile');
await ann2.close();
step('a new tab on the same browser needs the passcode again but remembers "Ann" (no name step)');

// Slot 0 is freed and refilled in one save, so its cached link must not show the old photo.
await ann.getByRole('link', { name: 'Edit this profile' }).click();
await ann.getByRole('heading', { name: 'Edit Ann' }).waitFor();
await ann.waitForFunction(() => document.querySelectorAll('#edit-photos img[src]').length === 2);
await ann.getByRole('button', { name: 'Remove photo 1' }).click();
await ann.locator('#f-photos').setInputFiles([tall, small]);
await ann.waitForFunction(() => document.querySelectorAll('#edit-photos img').length === 3);
await shot(ann, '08-edit-slots');
await ann.getByRole('button', { name: 'Save profile' }).click();
await ann.getByRole('heading', { name: 'Ann', exact: true }).waitFor();
await ann.waitForFunction(() => document.querySelectorAll('#gallery img[src]').length === 3);
assert.deepEqual((await roomProfile('p1')).photos, slots('p1', 1, 2, 0));
assert.deepEqual(await galleryDims(ann), [[600, 800], [600, 800], [400, 300]]);
const stored = await asAdmin((_, st) => Promise.all(slots('p1', 0, 1, 2).map((p) => st.ref(p).getMetadata().then(() => true, () => false))));
assert.deepEqual(stored, [true, true, true]);
step('editing: removing photo 1 and adding 2 fills the empty slot 2 first, then reuses slot 0, which shows the new photo, not the old one');

// --- Organizer and draw --------------------------------------------------------------------------------------
// The same tab that started the room, as "Open the room" (its href was checked above) would open it.
await owner.goto(link);
await owner.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.equal(await owner.locator('#gate').isHidden(), true, 'the owner is already signed in to the new room');
await owner.getByRole('link', { name: 'Organizer' }).click();
await owner.getByRole('heading', { name: 'Organizer' }).waitFor();
await owner.waitForFunction(() => document.querySelectorAll('#org-people input').length === 3);
assert.deepEqual(await owner.$$eval('#org-people input', (i) => i.map((n) => n.value)), ['Ann', 'Bo', 'Cy']);
assert.deepEqual(await owner.$$eval('#org-people .hint', (h) => h.map((n) => n.textContent)), ['Has a profile', 'Has a profile', 'No profile yet']);
// The rows now link Ann and Bo to their profiles, so the list is saved before the draw, as in the group.
await owner.getByLabel('Organizer code').fill(ROOM_PASSCODE);
await owner.getByRole('button', { name: 'Save participants' }).click();
await owner.locator('#org-error').getByText('That organizer code did not work. Use the organizer\'s code chosen when this room was started.').waitFor();
await owner.getByLabel('Organizer code').fill(ROOM_ORG);
await owner.getByRole('button', { name: 'Save participants' }).click();
await owner.locator('#org-status').getByText('Saved.', { exact: true }).waitFor();
await owner.getByRole('button', { name: 'Start draw' }).click();
await owner.locator('#draw-status').getByText('Draw done. Everyone can now see who they give to.').waitFor();
await noOverflow(owner, 'the room organizer screen');
await shot(owner, '09-organizer');
const draw = await asAdmin((db) => db.collection('rooms').doc(room.group).collection('meta').doc('draw').get().then((d) => d.data()));
assert.deepEqual(Object.keys(draw.assignments).sort(), Object.values(idOf).sort());
assert.ok(Object.entries(draw.assignments).every(([giver, receiver]) => giver !== receiver));
step('the room organizer screen lists the owner\'s names; a wrong code gets the room message; the owner\'s code runs the draw');

await ann.getByRole('link', { name: 'Back to everyone' }).click();
await ann.reload();
await ann.getByRole('heading', { name: 'Hi, Ann', exact: true }).waitFor();
const receiver = participants.people[draw.assignments[idOf.Ann]];
await ann.locator('#me-reveal').getByText(`You are the Secret Snowflake for ${receiver}`).waitFor();
await shot(ann, '10-reveal');
step(`Ann sees exactly her stored match (${receiver})`);

// --- Delete --------------------------------------------------------------------------------------------------
await bo.getByRole('link', { name: 'Edit my profile' }).click();
await bo.getByRole('heading', { name: 'Edit Bo' }).waitFor();
await bo.getByRole('button', { name: 'Delete profile' }).click();
await bo.getByRole('heading', { name: 'Everyone' }).waitFor();
await bo.waitForFunction(() => document.querySelectorAll('.card').length === 1);
assert.equal(await roomProfile('p2'), null);
assert.deepEqual(await asAdmin((_, st) => st.ref(slots('p2', 0)[0]).getMetadata().then(() => 'kept', (e) => e.code)), 'storage/object-not-found');
await bo.waitForFunction(() => document.getElementById('me-edit').textContent === 'Add my profile');
step('deleting a room profile removes the card, the doc and its photo file');

await asAdmin((db) => db.collection('rooms').doc(room.group).update({ n: 20 }));
await bo.getByRole('link', { name: 'Add my profile' }).click();
await bo.getByRole('button', { name: 'Save profile' }).click();
await bo.locator('#edit-error').getByText('This room already has 20 profiles, the most a room can hold (deleted ones still count).').waitFor();
await shot(bo, '11-room-full');
await asAdmin((db) => db.collection('rooms').doc(room.group).update({ n: 2 }));
step('a room at 20 profiles says so instead of a rules error');

// --- App Check, behind its config flag ------------------------------------------------------------------------
assert.deepEqual(appCheckCalls(), [], 'App Check is off by default: no App Check or reCAPTCHA request');
const checkContext = await browser.newContext(mobile);
await checkContext.route('**/js/app-check-config.js', (rt) => rt.fulfill({
  contentType: 'text/javascript', body: 'export const appCheck = { enabled: true, siteKey: \'e2e-site-key\' };',
}));
await checkContext.route('https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js', (rt) => rt.fulfill({
  contentType: 'text/javascript',
  body: `export class ReCaptchaEnterpriseProvider { constructor(key) { this.key = key; } }
    export function initializeAppCheck(app, o) {
      globalThis.appCheckSeen = { app: app.name, key: o.provider.key, refresh: o.isTokenAutoRefreshEnabled };
      return {};
    }`,
}));
const before = requests.length;
const checked = await openPage(checkContext, link);
await enterRoom(checked);
await checked.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.deepEqual(await checked.evaluate(() => globalThis.appCheckSeen), { app: '[DEFAULT]', key: 'e2e-site-key', refresh: true });
const later = requests.slice(before);
const firstEmulator = later.findIndex((u) => /:(8080|9199)\//.test(u));
const appCheckAt = later.findIndex((u) => u.includes('firebase-app-check.js'));
assert.ok(appCheckAt >= 0 && appCheckAt < firstEmulator, 'App Check loads before the first Firestore request');
await checkContext.close();
step('with the flag on, App Check starts with reCAPTCHA Enterprise and the site key before any Firestore request');

const warnings = [];
const placeholderContext = await browser.newContext(mobile);
await placeholderContext.route('**/js/app-check-config.js', (rt) => rt.fulfill({
  contentType: 'text/javascript',
  body: 'export const appCheck = { enabled: true, siteKey: \'REPLACE_WITH_RECAPTCHA_ENTERPRISE_SITE_KEY\' };',
}));
const beforePlaceholder = requests.length;
const placeholder = await openPage(placeholderContext);
placeholder.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
await placeholder.goto(link);
await enterRoom(placeholder);
await placeholder.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.deepEqual(requests.slice(beforePlaceholder).filter((u) => /firebase-app-check|recaptcha/.test(u)), []);
assert.deepEqual(warnings.filter((w) => w.includes('placeholder site key')), [
  'App Check is enabled but js/app-check-config.js still has the placeholder site key; App Check not started.']);
await placeholderContext.close();
step('with the flag on but the placeholder key, App Check is not started, one warning is logged, and the room still opens');

// --- The group (no ?r=) is unaffected --------------------------------------------------------------------------
await loadRules(groupRules);
try {
  const groupContext = await browser.newContext(mobile);
  const group = await openPage(groupContext, `${BASE}?emulator`);
  await group.getByRole('heading', { name: 'Welcome to the gift exchange' }).waitFor();
  await group.getByLabel('Group passcode').fill(PASSCODE);
  await group.getByRole('button', { name: 'Enter' }).click();
  await group.getByRole('heading', { name: 'Everyone' }).waitFor();
  await group.waitForFunction(() => document.querySelectorAll('.card').length === 1);
  assert.deepEqual(await group.$$eval('.card-name', (c) => c.map((n) => n.textContent)), ['Legacy Holly']);
  assert.equal(await sessionText(group), 'Signed in to the group · Leave');
  assert.equal(await group.locator('#room-info').isHidden(), true);
  assert.equal(await group.locator('#list-add').isVisible(), true);
  assert.deepEqual(await group.evaluate(() => JSON.parse(sessionStorage.getItem('snowflake.keys'))), legacy);
  await shot(group, '12-group-unaffected');
  await ann.goto(`${BASE}?emulator`);
  await ann.getByLabel('Group passcode').waitFor();
  assert.equal(await ann.locator('#session').isHidden(), true, 'room keys do not open the group');
  step('without ?r= the group works as before: its gate, its one profile, its keys; a room tab does not carry into it');

  await owner.goto(`${BASE}?emulator#/create`);
  await owner.getByRole('heading', { name: 'Start a new room' }).waitFor();
  await owner.locator('#c-people').fill('Ann\nBo');
  await submitCreate();
  await createError.getByText('Could not start a room: the server refused it.').waitFor();
  step('with rules that have no rooms (the group\'s), Start the room explains that rooms are not set up');
} finally {
  await loadRules(roomsRules);
}

// --- Daily cap, closed room, broken link ----------------------------------------------------------------------
await asAdmin(async (db) => {
  const { Timestamp } = (await import('firebase/compat/app')).default.firestore;
  await db.collection('limits').doc('rooms').set({ at: Timestamp.now(), count: 25, lastRoom: 'a'.repeat(64), lastPhotos: 'b'.repeat(64) });
});
await submitCreate();
await createError.getByText('Lots of rooms were started today. Try again tomorrow.').waitFor();
await shot(owner, '15-daily-cap');
step('the 26th room of the day gets "Lots of rooms were started today"');

await asAdmin(async (db) => {
  const { Timestamp } = (await import('firebase/compat/app')).default.firestore;
  await db.collection('rooms').doc(room.group).update({ expireAt: Timestamp.fromMillis(Date.now() - 60000) });
});
await ann.goto(link);
await ann.locator('#gate-error').getByText('This room closed on').waitFor();
const closedOn = await dateIn(ann, Date.now() - 60000);
assert.equal(await ann.locator('#gate-error').textContent(), `This room closed on ${closedOn}. Rooms close 55 days after they start.`);
assert.equal(await ann.evaluate((k) => sessionStorage.getItem(k), `snowflake.keys.room.${r}`), null);
await shot(ann, '13-closed');
step('a remembered session in a closed room lands on the gate with "This room closed on <date>" and forgets the keys');

const callsBefore = backendCalls().length;
const broken = await openPage(annContext, `${BASE}?emulator&r=${r.slice(0, 20)}`);
await broken.locator('#gate-error').getByText('This room link is incomplete.').waitFor();
await enterRoom(broken);
await broken.locator('#gate-error').getByText('This room link is incomplete.').waitFor();
assert.equal(backendCalls().length, callsBefore, 'a broken link sends nothing');
await shot(broken, '14-broken-link');
step('a cut-off room link says so, before and after a passcode, without contacting the server');

assert.deepEqual(pageErrors, []);
await browser.close();
await loadRules(groupRules);
console.log('e2e-rooms: all steps passed');
