// Rooms in the browser, against `npm run dev`: create, join by link, wrong passcode, "my profile", photos in fixed
// slots, room organizer and draw, one profile per person and hand links, delete, room full, rules without the meta
// docs, App Check wiring, the group without ?r= unaffected, a closed room, a broken link and the daily cap. It loads firestore-rooms.rules into the emulator itself (rooms live in
// (default), like in production) and puts the group's rules back at the end. Re-runnable: it clears the emulator
// data first. E2E_WIDTH / E2E_HEIGHT change the phone viewport.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { countedRandomDraws, failableWrites } from './e2e-helpers.mjs';
import { startEnv, startRoomsEnv, keysFor, roomKeysFor } from './rules-env.mjs';
import { WORDS } from '../js/words.js';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5500/';
const PASSCODE = process.env.DEV_PASSCODE || 'let-it-snow';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const VIEWPORT = { width: Number(process.env.E2E_WIDTH || 375), height: Number(process.env.E2E_HEIGHT || 812) };
const mobile = { viewport: VIEWPORT, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const step = (msg) => console.log(`ok - ${msg}`);
const DRAW_DONE = 'Draw done. Everyone can now see who they give to.';
const ROOM_DRAWN = 'The names are saved and the draw is done: everyone sees their match after picking their name.';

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
const dialogs = [];
async function openPage(context, url) {
  const page = await context.newPage();
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('dialog', (d) => { dialogs.push(d.message()); return d.accept(); });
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
await failableWrites(ownerContext, ['writeRoomParticipants', 'writeRoomDraw']);
await countedRandomDraws(ownerContext);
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
assert.equal(await owner.getByRole('button', { name: 'Run the draw' }).isHidden(), true);
assert.equal(await owner.locator('#created-draw-status').textContent(), ROOM_DRAWN);
const roomMeta = (keys) => asAdmin(async (db) => {
  const meta = db.collection('rooms').doc(keys.group).collection('meta');
  const [p, d] = await Promise.all(['participants', 'draw'].map((n) => meta.doc(n).get()));
  return { participants: p.data() ?? null, draw: d.data() ?? null };
});
let { participants, draw: firstDraw } = await roomMeta(room);
assert.deepEqual(Object.values(participants.people), ['Ann', 'Bo', 'Cy']);
assert.deepEqual(participants.profiles, {});
const idOf = Object.fromEntries(Object.entries(participants.people).map(([id, n]) => [n, id]));
assert.equal(firstDraw.participantsRev, participants.rev);
assert.deepEqual(Object.keys(firstDraw.assignments).sort(), Object.values(idOf).sort());
assert.ok(Object.entries(firstDraw.assignments).every(([giver, receiver]) => giver !== receiver));
step('Start the room creates it (55 days) with the trimmed, de-duplicated names Ann, Bo, Cy, runs the first draw right away, and shows link, passcode, organizer\'s code, closing date and "cannot be recovered" once');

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
assert.equal(await ann.locator('#me-reveal').textContent(),
  `Your Secret Snowflake is ${participants.people[firstDraw.assignments[idOf.Ann]]}. They haven't made a profile yet.`);
assert.deepEqual(await ann.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), `snowflake.keys.room.${r}`), room);
await noOverflow(ann, 'the room list');
await shot(ann, '05-list-empty');
step('the right passcode (spaces trimmed) opens the name step with the owner\'s names; "That\'s me" remembers Ann in localStorage; the list shows the closing date, only "Add my profile", and her match from the first draw');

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
await bo.evaluate(() => { location.hash = '#/p/p1'; });
await bo.getByRole('heading', { name: 'Ann', exact: true }).waitFor();
await bo.evaluate(() => { location.hash = '#/edit/p1'; });
await bo.waitForFunction(() => location.hash === '#/p/p2');
await bo.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
assert.equal(await bo.locator('#view-edit').isHidden(), true);
step('as Bo, a typed #/edit/<Ann> opens Bo\'s own profile instead');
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
// Ann's and Bo's rows now show their profiles, but only names count as a change, so the first draw stays current.
assert.equal(await owner.locator('#org-draw-status').textContent(), 'Draw done for 3 people.');
assert.equal(await owner.locator('#org-save').textContent(), 'Save list and re-draw');
await owner.getByLabel('Organizer code').fill(ROOM_PASSCODE);
await owner.getByRole('button', { name: 'Re-draw', exact: true }).click();
await owner.locator('#draw-error').getByText('That organizer code did not work. Use the organizer\'s code chosen when this room was started.').waitFor();
assert.match(dialogs.at(-1), /replaces everyone's match/);
assert.deepEqual((await roomMeta(room)).draw, firstDraw);
await owner.getByLabel('Add a person').fill('Di');
await owner.getByRole('button', { name: 'Add', exact: true }).click();
await owner.getByLabel('Organizer code').fill(ROOM_ORG);
await owner.getByRole('button', { name: 'Save list and re-draw' }).click();
await owner.locator('#org-status').getByText('Saved.', { exact: true }).waitFor();
await owner.locator('#draw-status').getByText(DRAW_DONE, { exact: true }).waitFor();
assert.equal(dialogs.at(-1), 'Changing the list re-draws everyone\'s match. Continue?');
await noOverflow(owner, 'the room organizer screen');
await shot(owner, '09-organizer');
let draw;
({ participants, draw } = await roomMeta(room));
assert.equal(participants.rev, 2);
assert.deepEqual(Object.values(participants.people).sort(), ['Ann', 'Bo', 'Cy', 'Di']);
assert.deepEqual(participants.profiles, { [idOf.Ann]: 'p1', [idOf.Bo]: 'p2' });
assert.equal(draw.participantsRev, 2);
assert.deepEqual(Object.keys(draw.assignments).sort(), Object.keys(participants.people).sort());
assert.ok(Object.entries(draw.assignments).every(([giver, receiver]) => giver !== receiver));
step('the room organizer screen lists the owner\'s names with the first draw current; a wrong code gets the room message; adding Di and saving with the owner\'s code warns, saves and re-draws');

await ann.getByRole('link', { name: 'Back to everyone' }).click();
await ann.reload();
await ann.getByRole('heading', { name: 'Hi, Ann', exact: true }).waitFor();
const receiver = participants.people[draw.assignments[idOf.Ann]];
await ann.locator('#me-reveal').getByText(`Your Secret Snowflake is ${receiver}`).waitFor();
await shot(ann, '10-reveal');
step(`Ann sees exactly her stored match (${receiver})`);

// --- One profile per person, and hand links ------------------------------------------------------------------
const shot32 = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/link-32-rooms-${name}.png`, fullPage: true });
// Room profile ids come from the room's counter, so a profile is tied to its person by its participant tag.
const cyContext = await browser.newContext(mobile);
const cy = await openPage(cyContext, link);
await enterRoom(cy);
await pickName(cy, 'Cy');
await cy.getByRole('link', { name: 'Add my profile' }).click();
await cy.getByRole('heading', { name: 'Add profile' }).waitFor();
assert.equal(await cy.getByLabel('Name', { exact: true }).inputValue(), 'Cy');
await cy.getByLabel('Name', { exact: true }).fill('Cyrus');
await cy.getByRole('button', { name: 'Save profile' }).click();
await cy.getByRole('heading', { name: 'Cyrus', exact: true }).waitFor();
assert.equal(await cy.evaluate(() => location.hash), '#/p/p3');
assert.equal((await roomProfile('p3')).participant, idOf.Cy);
await cy.evaluate(() => { location.hash = '#/new/me'; });
await cy.getByRole('heading', { name: 'Edit Cyrus', exact: true }).waitFor();
await cy.getByRole('button', { name: 'Save profile' }).click();
await cy.getByRole('heading', { name: 'Cyrus', exact: true }).waitFor();
const roomN = () => asAdmin((db) => db.collection('rooms').doc(room.group).get().then((d) => d.data().n));
assert.equal(await roomN(), 3, 'still 3 profiles: adding again opened Cyrus');
await cy.getByRole('link', { name: 'Back to everyone' }).click();
await cy.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
assert.equal(await cy.locator('#me-edit').getAttribute('href'), '#/edit/p3');
await shot32(cy, 'own-profile');
const pidOf = (name) => Object.keys(participants.people).find((id) => participants.people[id] === name);
const giverOf = (pid) => participants.people[Object.keys(draw.assignments).find((g) => draw.assignments[g] === pid)];
async function revealAs(name) {
  const context = await browser.newContext(mobile);
  const page = await openPage(context, link);
  await enterRoom(page);
  await pickName(page, name);
  const reveal = page.locator('#me-reveal');
  const result = [await reveal.textContent(), (await reveal.locator('a').count()) ? await reveal.locator('a').getAttribute('href') : null];
  return { result, page, close: () => context.close() };
}
let seen = await revealAs(giverOf(idOf.Cy));
assert.deepEqual(seen.result, ['Your Secret Snowflake is Cy', '#/p/p3']);
await seen.close();
step('Cy saves "Cyrus" through "Add my profile" (tagged with Cy\'s id): adding again opens the same profile (counter still 3), and Cy\'s giver links to it although the names differ');

// A profile nobody is tagged with, as made before the list existed (p4, so the counter moves to 4).
await asAdmin(async (db) => {
  const roomRef = db.collection('rooms').doc(room.group);
  await roomRef.collection('profiles').doc('p4').set({
    name: 'Snow Elf', allergies: '', color1: '#c56b3d', color2: '#ceab79', photos: [], updatedAt: new Date(), expireAt: roomDoc.expireAt,
  });
  await roomRef.update({ n: 4 });
});
await owner.evaluate(() => { location.hash = '#/'; });
await owner.evaluate(() => { location.hash = '#/organizer'; });
const roomPick = async (name) => {
  const i = await owner.$$eval('#org-people input', (inputs, n) => inputs.findIndex((x) => x.value === n), name);
  return owner.locator('#org-people select').nth(i);
};
// "Snow Elf" is nobody's yet, so it is offered as a new row; removing it leaves the list unchanged.
const dropSnowElfRow = async () => {
  await owner.waitForFunction(() => document.querySelectorAll('#org-people select').length === 5);
  const i = await owner.$$eval('#org-people input', (inputs) => inputs.findIndex((x) => x.value === 'Snow Elf'));
  await owner.locator('#org-people li').nth(i).getByRole('button', { name: /^Remove person/ }).click();
};
await dropSnowElfRow();
assert.equal(await (await roomPick('Cy')).locator('option').first().textContent(), 'Auto: Cyrus');
// Ann's, Bo's and Cy's profiles carry their tags, so Di is offered only the untagged one.
assert.deepEqual(await (await roomPick('Di')).locator('option').allTextContents(), ['Auto: no profile yet', 'Snow Elf', 'None (show no profile)']);
await (await roomPick('Di')).selectOption({ label: 'Snow Elf' });
await (await roomPick('Cy')).selectOption('none');
await owner.getByLabel('Organizer code').fill(ROOM_ORG);
const metaBefore32 = await roomMeta(room);
await owner.getByRole('button', { name: 'Save profile links' }).click();
await owner.locator('#org-status').getByText(/^Profile links saved\. Nobody's match changed; the profile shown changed for (Cy, Di|Di, Cy)\.$/).waitFor();
const roomLinks = () => asAdmin((db) => db.collection('rooms').doc(room.group).collection('meta').doc('links').get().then((d) => d.data()));
const savedLinks = await roomLinks();
assert.deepEqual(savedLinks.links, { [pidOf('Di')]: 'p4', [idOf.Cy]: 'none' });
assert.equal(savedLinks.expireAt.toMillis(), expireMs);
assert.deepEqual(await roomMeta(room), metaBefore32, 'the list and the draw are untouched');
await noOverflow(owner, 'the room organizer screen with profile links');
await shot32(owner, 'organizer');
seen = await revealAs(giverOf(pidOf('Di')));
assert.deepEqual(seen.result, ['Your Secret Snowflake is Di', '#/p/p4']);
await seen.close();
seen = await revealAs(giverOf(idOf.Cy));
assert.deepEqual(seen.result, ['Your Secret Snowflake is Cy. They haven\'t made a profile yet.', null]);
await shot32(seen.page, 'none');
await seen.close();
step('the room organizer is offered only untagged profiles for Di, hand-links Di to "Snow Elf" and sets Cy to None (meta/links with the room\'s expireAt, list and draw untouched): Di\'s giver links to it, Cy\'s giver sees no profile, and both keep their match');

// A hand link to someone else's profile can still exist (saved before this check, or written directly). It is
// ignored: Di gets "Add my profile", and the organizer sees Di as "Auto" with a note until a links save drops it.
await asAdmin((db) => db.collection('rooms').doc(room.group).collection('meta').doc('links').update({ links: { [pidOf('Di')]: 'p2', [idOf.Cy]: 'none' } }));
seen = await revealAs('Di');
assert.deepEqual([await seen.page.locator('#me-edit').textContent(), await seen.page.locator('#me-edit').getAttribute('href')], ['Add my profile', '#/new/me']);
await seen.close();
seen = await revealAs(giverOf(pidOf('Di')));
assert.deepEqual(seen.result, ['Your Secret Snowflake is Di. They haven\'t made a profile yet.', null]);
await seen.close();
await owner.evaluate(() => { location.hash = '#/'; });
await owner.evaluate(() => { location.hash = '#/organizer'; });
await dropSnowElfRow();
assert.equal(await (await roomPick('Di')).inputValue(), '');
assert.equal(await owner.locator('#org-people li').nth(await owner.$$eval('#org-people input', (inputs) => inputs.findIndex((x) => x.value === 'Di'))).locator('.hint').textContent(),
  'No profile yet. The old link to "Bo" is ignored: that profile is someone else\'s.');
assert.equal(await owner.locator('#org-links-save').isHidden(), false);
await (await roomPick('Cy')).selectOption('');
await owner.getByLabel('Organizer code').fill(ROOM_ORG);
await owner.getByRole('button', { name: 'Save profile links' }).click();
await owner.locator('#org-status').getByText('Profile links saved. Nobody\'s match changed; the profile shown changed for Cy.', { exact: true }).waitFor();
assert.deepEqual((await roomLinks()).links, {});
step('a stored hand link from Di to Bo\'s profile is ignored (Di gets "Add my profile", her giver sees no profile) and shows as Auto with a note; with Cy back to Auto, saving drops it and saves empty links');

// "Save and swap" in a room: the same code path as the group, against the room rules.
const beforeSwap = await roomMeta(room);
const diRow = await owner.$$eval('#org-people input', (inputs) => inputs.findIndex((x) => x.value === 'Di'));
await owner.locator('#org-people li').nth(diRow).getByRole('button', { name: /^Remove person/ }).click();
await owner.getByLabel('Add a person').fill('Eve');
await owner.getByRole('button', { name: 'Add', exact: true }).click();
const randomDraws = () => owner.evaluate(() => globalThis.randomDraws ?? 0);
const drawsBeforeSwap = await randomDraws();
assert.ok(drawsBeforeSwap > 0, 'the counter saw the earlier room draws');
await owner.getByRole('button', { name: 'Save and swap in Eve for Di' }).click();
await owner.locator('#draw-status').getByText('Eve took Di\'s place. Nobody else\'s match changed.', { exact: true }).waitFor();
assert.equal(await randomDraws(), drawsBeforeSwap, 'the swap never draws at random');
assert.equal(dialogs.at(-1), 'Eve takes Di\'s place. Whoever had Di now has Eve, and Eve gets the person Di had. Nobody '
  + 'else\'s match changes.');
({ participants, draw } = await roomMeta(room));
const oldDi = Object.keys(beforeSwap.participants.people).find((id) => beforeSwap.participants.people[id] === 'Di');
const eve = Object.keys(participants.people).find((id) => participants.people[id] === 'Eve');
assert.equal(draw.participantsRev, participants.rev);
assert.equal(draw.expireAt.toMillis(), expireMs);
assert.deepEqual(draw.assignments, Object.fromEntries(Object.entries(beforeSwap.draw.assignments)
  .map(([g, r]) => [g === oldDi ? eve : g, r === oldDi ? eve : r])));
assert.equal(await owner.locator('#org-draw-status').textContent(), 'Draw done for 4 people.');
step('in a room, "Save and swap in Eve for Di" saves the list and writes the draw with Eve in Di\'s place (room expireAt), every other match unchanged');

// "Snow Elf" (p4) and a stray p5 with a photo are nobody's on the list: the room organizer can delete them, the listed
// people's profiles not, including Eve's untagged "Eve" (p6), hers only by a name match. p5 and p6 are seeded without
// moving the counter, and p6 is removed again after this step, so the later steps see the same room.
const strayPhoto = slots('p5', 0)[0];
await asAdmin(async (db, st) => {
  await st.ref(strayPhoto).put(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' });
  await db.collection('rooms').doc(room.group).collection('profiles').doc('p5').set({
    name: 'Stray', allergies: '', color1: '#c56b3d', color2: '#ceab79', photos: [strayPhoto], updatedAt: new Date(), expireAt: roomDoc.expireAt,
  });
  await db.collection('rooms').doc(room.group).collection('profiles').doc('p6').set({
    name: 'Eve', allergies: '', color1: '#c56b3d', color2: '#ceab79', photos: [], updatedAt: new Date(), expireAt: roomDoc.expireAt,
  });
});
await owner.evaluate(() => { location.hash = '#/'; });
await owner.evaluate(() => { location.hash = '#/organizer'; });
await owner.waitForFunction(() => document.querySelectorAll('#org-people input').length === 6);
assert.deepEqual((await owner.locator('#org-unowned li span').allTextContents()).sort(), ['Snow Elf', 'Stray']);
await owner.getByLabel('Organizer code').fill(ROOM_ORG);
const metaBeforeStray = await roomMeta(room);
await owner.locator('#org-unowned').getByRole('button', { name: 'Delete Stray', exact: true }).click();
await owner.locator('#org-status').getByText('Deleted Stray\'s profile.', { exact: true }).waitFor();
assert.equal(dialogs.at(-1), 'Delete Stray\'s profile and its photos? Nobody on the list has this profile. This can\'t be undone.');
assert.equal(await roomProfile('p5'), null);
assert.equal(await asAdmin((_, st) => st.ref(strayPhoto).getMetadata().then(() => 'kept', (e) => e.code)), 'storage/object-not-found');
assert.deepEqual(await owner.locator('#org-unowned li span').allTextContents(), ['Snow Elf']);
assert.equal(await owner.locator('#org-people input').count(), 5, 'its row goes with it');
assert.equal(await owner.locator('#org-draw-status').textContent(), 'Draw done for 4 people. Not on the list yet, from '
  + 'their profiles: Snow Elf. Remove them, or save to add them.');
assert.deepEqual(await roomMeta(room), metaBeforeStray, 'the list and the draw are untouched');
assert.ok(await roomProfile('p6'), 'Eve\'s name-matched profile is kept');
await asAdmin((db) => db.collection('rooms').doc(room.group).collection('profiles').doc('p6').delete());
step('in a room, the organizer screen offers Delete only for "Snow Elf" and a stray profile, which nobody on the list has (not for Eve\'s name-matched "Eve"); Delete removes the stray one with its photo and its row, and the list and draw are unchanged');

// --- Delete --------------------------------------------------------------------------------------------------
await bo.getByRole('link', { name: 'Edit my profile' }).click();
await bo.getByRole('heading', { name: 'Edit Bo' }).waitFor();
await bo.getByRole('button', { name: 'Delete profile' }).click();
await bo.getByRole('heading', { name: 'Everyone' }).waitFor();
await bo.waitForFunction(() => document.querySelectorAll('.card').length === 3);
assert.equal(await roomProfile('p2'), null);
assert.deepEqual(await asAdmin((_, st) => st.ref(slots('p2', 0)[0]).getMetadata().then(() => 'kept', (e) => e.code)), 'storage/object-not-found');
await bo.waitForFunction(() => document.getElementById('me-edit').textContent === 'Add my profile');
step('deleting a room profile removes the card, the doc and its photo file');

await asAdmin((db) => db.collection('rooms').doc(room.group).update({ n: 20 }));
await bo.getByRole('link', { name: 'Add my profile' }).click();
await bo.getByRole('button', { name: 'Save profile' }).click();
await bo.locator('#edit-error').getByText('This room already has 20 profiles, the most a room can hold (deleted ones still count).').waitFor();
await shot(bo, '11-room-full');
await asAdmin((db) => db.collection('rooms').doc(room.group).update({ n: 4 }));
step('a room at 20 profiles says so instead of a rules error');

// Rooms rules without the meta docs deny those reads; the room and its profiles decide the passcode, so the room must
// still open (the rooms side of the T-31 hotfix, js/app.js roomStore).
const roomsWithoutMeta = (src) => {
  const re = /\n *match \/meta\/(participants|draw|links) \{[^}]*\}/g;
  assert.equal(src.match(re)?.length, 3, 'all three room meta rules found');
  return src.replace(re, '');
};
await loadRules(() => startRoomsEnv({ legacyPhotos: legacy.photos, editFirestoreRules: roomsWithoutMeta }));
try {
  assert.equal(await ann.evaluate(async (k) => (await import('./js/backend.js')).readRoomParticipants(k).then(() => 'read', (e) => e.code),
    { group: room.group }), 'permission-denied', 'these rules deny the room\'s participants doc');
  await ann.goto(link);
  await ann.getByRole('button', { name: 'Leave' }).click();
  await enterRoom(ann);
  await ann.getByRole('heading', { name: 'Everyone' }).waitFor();
  await ann.waitForFunction(() => document.querySelectorAll('.card').length === 3);
  assert.equal(await ann.locator('#view-who').isHidden(), true);
  assert.equal(await ann.locator('#me-panel').isHidden(), true);
  await shot32(ann, 'no-meta-rules');
  await ann.getByRole('button', { name: 'Leave' }).click();
  await enterRoom(ann, `${ROOM_PASSCODE}-wrong`);
  await ann.locator('#gate-error').getByText('That passcode did not work for this room.').waitFor();
  await enterRoom(ann);
  await ann.getByRole('heading', { name: 'Everyone' }).waitFor();
} finally {
  await loadRules(roomsRules);
}
step('with rooms rules that have no participant, draw or links rules, the right room passcode still opens the room (no name step); a wrong one is still refused');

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

// The list write and then the draw write fail once each (simulated lost connection); "Run the draw" retries what is
// missing, with the same people.
await owner.evaluate(() => { globalThis.failWrites = { writeRoomParticipants: 1, writeRoomDraw: 1 }; });
await submitCreate();
await owner.getByRole('heading', { name: 'Your room is ready' }).waitFor();
const retryRoom = roomKeysFor(new URL(await owner.locator('#s-link').inputValue()).searchParams.get('r'),
  await owner.locator('#s-passcode').inputValue());
const createdWarning = owner.locator('#created-warning');
const runDraw = owner.getByRole('button', { name: 'Run the draw' });
assert.equal(await createdWarning.textContent(), 'The room was started, but the list of names was not saved and the draw did '
  + 'not run. Tap "Run the draw" to try again.');
assert.equal(await runDraw.isVisible(), true);
assert.deepEqual(await roomMeta(retryRoom), { participants: null, draw: null });
await noOverflow(owner, 'the room-ready screen with a failed draw');
await shot(owner, '16-created-list-failed');
await runDraw.click();
await owner.locator('#created-draw-status').getByText('Still not done. Check your connection and try again.').waitFor();
assert.equal(await createdWarning.textContent(), 'The room was started and the names were saved, but the draw did not run, '
  + 'so nobody sees a match yet. Tap "Run the draw" to try again.');
const retried = await roomMeta(retryRoom);
assert.deepEqual(Object.values(retried.participants.people).sort(), ['Ann', 'Bo']);
assert.equal(retried.draw, null);
await shot(owner, '17-created-draw-failed');
await runDraw.click();
await owner.locator('#created-draw-status').getByText(ROOM_DRAWN).waitFor();
assert.equal(await createdWarning.isHidden(), true);
assert.equal(await runDraw.isHidden(), true);
const done = await roomMeta(retryRoom);
assert.deepEqual(done.participants, retried.participants, 'the retry did not write the list again');
assert.equal(done.draw.participantsRev, done.participants.rev);
assert.deepEqual(Object.keys(done.draw.assignments).sort(), Object.keys(done.participants.people).sort());
await shot(owner, '18-created-retried');
step('if saving the names or the first draw fails, the room-ready screen says which and offers "Run the draw", which saves what is missing (the list once, then the draw)');

// The ready screen keeps the #/create address, so a hash change (not a reload of the same URL) goes back to the form.
await owner.evaluate(() => { location.hash = '#/'; });
await owner.evaluate(() => { location.hash = '#/create'; });
await owner.getByRole('heading', { name: 'Start a new room' }).waitFor();
await owner.locator('#c-people').fill('Ann\nBo');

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
