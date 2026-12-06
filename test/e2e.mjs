// Drives the site served by `npm run dev` (emulators + static server must already be running).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startEnv, keysFor, sha256Hex } from './rules-env.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5500/';
const PASSCODE = process.env.DEV_PASSCODE || 'let-it-snow';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const requests = [];
page.on('request', (r) => requests.push(r.url()));
page.on('pageerror', (e) => console.log('pageerror:', e.message));
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const step = (msg) => console.log(`ok - ${msg}`);
const storedKeys = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('snowflake.keys')));
const CRIMSON = 'rgb(139, 22, 43)';
const starsIn = (selector) => page.$$eval(`${selector} svg.star path`, (paths) => paths.map((p) => ({ fill: p.getAttribute('fill'), stroke: getComputedStyle(p).stroke })));
const backendCalls = () => requests.filter((u) => /:(8080|9199)\/|gstatic\.com\/firebasejs/.test(u));

async function makeImage(width, height, type) {
  const helper = await context.newPage();
  const dataUrl = await helper.evaluate(([w, h, t]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#c8102e'); grad.addColorStop(1, '#0b6e4f');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.font = `${Math.round(h / 4)}px sans-serif`; g.fillText('❄', w / 3, h / 1.6);
    return c.toDataURL(t);
  }, [width, height, type]);
  await helper.close();
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

await page.goto(`${BASE}?emulator`);
await page.getByLabel('Group passcode').waitFor();
await page.waitForTimeout(500);
assert.deepEqual(backendCalls(), [], 'no Firebase traffic before the gate');
step('gate shown, no Firebase SDK or emulator requests before passing it');
await shot('01-gate');

await page.getByLabel('Group passcode').fill('wrong-passcode');
await page.getByRole('button', { name: 'Enter' }).click();
await page.getByText('That passcode did not work').waitFor();
assert.equal(await storedKeys(), null);
step('wrong passcode shows a friendly message and stores nothing');
await shot('02-gate-wrong');

await page.getByLabel('Group passcode').fill(PASSCODE);
await page.getByRole('button', { name: 'Enter' }).click();
await page.getByRole('heading', { name: 'Everyone' }).waitFor();
const keys = await storedKeys();
assert.match(keys.group, /^[0-9a-f]{64}$/);
assert.match(keys.photos, /^[0-9a-f]{64}$/);
assert.notEqual(keys.group, keys.photos);
step('right passcode opens the list and keeps the two derived keys in sessionStorage');

await page.getByRole('link', { name: 'Add profile' }).click();
assert.equal(await page.getByLabel('Color 1 hex').inputValue(), '#8b162b');
assert.equal(await page.getByLabel('Color 2 hex').inputValue(), '#bad2e8');
step('new profile form defaults to the palette colors crimson #8b162b and arctic #bad2e8');
await page.getByLabel('Name').fill('Holly');
await page.getByLabel('Allergies').fill('Tree nuts, wool');
await page.getByLabel('Anything else?').fill('Size M.\nNo scented candles, please.');
await page.getByLabel('Color 1 hex').fill('#1A7F5A');
assert.equal(await page.getByLabel('Color 1 picker').inputValue(), '#1a7f5a');
await page.getByLabel('Color 2 picker').fill('#ffcc00');
assert.equal(await page.getByLabel('Color 2 hex').inputValue(), '#ffcc00');
await page.getByLabel('Color 2 hex').fill('#zzz');
assert.equal(await page.getByLabel('Color 2 hex').getAttribute('aria-invalid'), 'true');
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByText('Color 2 is not a valid hex color').waitFor();
assert.equal(await page.getByLabel('Color 2 hex').inputValue(), '#zzz');
assert.equal(await page.getByRole('heading', { name: 'Add profile' }).count(), 1);
await shot('07-bad-hex');
await page.getByLabel('Color 2 hex').fill('#ffcc00');
assert.equal(await page.getByLabel('Color 2 hex').getAttribute('aria-invalid'), 'false');
step('hex text and color picker stay in sync both ways; bad hex + Save is refused with a message, not reverted');

const big = await makeImage(3000, 2000, 'image/png');
const small = await makeImage(800, 600, 'image/jpeg');
await page.locator('#f-photos').setInputFiles([
  { name: 'big.png', mimeType: 'image/png', buffer: big },
  { name: 'small.jpg', mimeType: 'image/jpeg', buffer: small },
  { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') },
]);
await page.getByText('Could not read: notes.txt.').waitFor();
assert.equal(await page.locator('#edit-photos img').count(), 2);
step('multi-photo pick: 2 images prepared, non-image rejected with a message');
await shot('04-edit-form');

await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
await page.locator('#gallery img[src]').nth(1).waitFor();
const dims = await page.$$eval('#gallery img', (imgs) => Promise.all(imgs.map(async (img) => {
  await img.decode();
  const res = await fetch(img.src);
  return { w: img.naturalWidth, h: img.naturalHeight, type: res.headers.get('content-type') };
})));
console.log('uploaded photos:', JSON.stringify(dims));
const srcs = await page.$$eval('#gallery img', (imgs) => imgs.map((img) => decodeURIComponent(img.src)));
assert.ok(srcs.every((src) => src.includes(`photos/${keys.photos}/`) && !src.includes(keys.group)), 'photo links carry S, never G');
step('photo links contain the photos key S and not the Firestore key G');
assert.deepEqual(dims[0], { w: 1600, h: 1067, type: 'image/jpeg' });
assert.deepEqual(dims[1], { w: 800, h: 600, type: 'image/jpeg' });
step('photos uploaded as JPEG; 3000x2000 resized to 1600x1067, 800x600 kept');
assert.equal(await page.locator('#profile-notes').textContent(), 'Size M.\nNo scented candles, please.');
assert.equal(await page.locator('#profile-notes').isVisible(), true);
assert.deepEqual(await starsIn('#profile-colors'), [{ fill: '#1a7f5a', stroke: CRIMSON }, { fill: '#ffcc00', stroke: CRIMSON }]);
step('profile shows the "Anything else?" note and both colors as crimson-outlined stars');
await shot('05-profile');

await page.getByRole('button', { name: 'Enlarge photo 1 of Holly' }).click();
await page.locator('#lightbox-img[src]').waitFor();
assert.equal(await page.locator('#lightbox-img').getAttribute('alt'), 'Photo 1 of 2 of Holly');
await page.getByRole('button', { name: 'Next' }).click();
assert.equal(await page.locator('#lightbox-img').getAttribute('alt'), 'Photo 2 of 2 of Holly');
await shot('06-lightbox');
await page.getByRole('button', { name: 'Close' }).click();
step('tap-to-enlarge lightbox opens, pages and closes');

await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
await page.getByRole('button', { name: 'Remove photo 1' }).click();
await page.getByLabel('Allergies').fill('Tree nuts');
assert.equal(await page.getByLabel('Anything else?').inputValue(), 'Size M.\nNo scented candles, please.');
const longNote = `Wishlist: ${'warm socks, dark chocolate, a good mystery novel, '.repeat(9)}`.trim();
await page.getByLabel('Anything else?').fill(longNote);
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#gallery img').length === 1);
assert.equal(await page.locator('#profile-allergies').textContent(), 'Tree nuts');
step('edit saves; removing a photo leaves one');

await page.getByRole('link', { name: 'Back to everyone' }).click();
await page.locator('.card').first().waitFor();
await page.waitForTimeout(500);
await shot('03-list');
assert.equal(await page.locator('.card').count(), 1);
step('list shows the profile card');
assert.equal(await page.locator('.card-notes').textContent(), longNote);
assert.ok(await page.locator('.card-notes').evaluate((n) => n.scrollHeight > n.clientHeight + 1), 'long note is clamped on the card');
assert.deepEqual(await starsIn('.card .dots'), [{ fill: '#1a7f5a', stroke: CRIMSON }, { fill: '#ffcc00', stroke: CRIMSON }]);
step('card shows the long note truncated and the two colors as outlined stars');

await page.locator('.card').first().click();
await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
await page.getByLabel('Anything else?').fill('   ');
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
await page.waitForFunction(() => document.getElementById('profile-notes').hidden);
const saved = await page.evaluate(async (g) => {
  const api = await import('./js/backend.js');
  const id = decodeURIComponent(location.hash.split('/')[2]);
  return api.getProfile(g, id);
}, keys.group);
assert.equal('notes' in saved, false, 'an empty note is not written');
await page.getByRole('link', { name: 'Back to everyone' }).click();
// The list keeps the previous cards until the reload resolves, so wait for the re-render.
await page.waitForFunction(() => document.querySelectorAll('.card').length === 1 && !document.querySelector('.card-notes'));
step('clearing the note removes the notes key; profile and card render without it');

await page.reload();
await page.getByRole('heading', { name: 'Everyone' }).waitFor();
step('reload keeps you in without asking again');

// Simulates Storage rules pasted with the wrong hash: Storage denies, Firestore still works.
const storageRoute = /127\.0\.0\.1:9199\//;
await page.route(storageRoute, (r) => r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":403,"message":"Permission denied."}}' }));
await page.reload();
await page.locator('.card').first().click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
await page.getByText('Photos are blocked').waitFor();
assert.equal(await page.getByLabel('Group passcode').isVisible(), false);
await shot('08-photos-blocked');
await page.unroute(storageRoute);
step('Storage denial shows a rules-mismatch notice and keeps the user signed in');

// Real emulator rules, not a mock: Firestore rules carry a different photos hash than Storage rules.
await (await startEnv({ ...keysFor(PASSCODE), firestorePhotos: sha256Hex('photos:some-other-passcode') })).cleanup();
await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
await page.getByLabel('Allergies').fill('Tree nuts, kept on refusal');
await page.locator('#f-photos').setInputFiles([{ name: 'small.jpg', mimeType: 'image/jpeg', buffer: small }]);
await page.locator('#edit-photos li').nth(1).waitFor();
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByText('Saving was refused').waitFor();
assert.equal(await page.getByLabel('Group passcode').isVisible(), false);
assert.equal(await page.getByLabel('Allergies').inputValue(), 'Tree nuts, kept on refusal');
assert.equal(await page.locator('#edit-photos img').count(), 2);
assert.notEqual(await storedKeys(), null);
await shot('09-save-refused');
await (await startEnv(keysFor(PASSCODE))).cleanup();
step('Firestore-side photos-hash mismatch shows "Saving was refused", keeps the user in and keeps the form');

await page.getByRole('button', { name: 'Leave' }).click();
await page.getByLabel('Group passcode').waitFor();
assert.equal(await storedKeys(), null);
step('leave clears the session and returns to the gate');

const width360 = await browser.newPage({ viewport: { width: 360, height: 740 } });
await width360.goto(`${BASE}?emulator`);
const overflow = await width360.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
assert.equal(overflow, false, 'no horizontal scroll at 360px');
step('no horizontal overflow at 360 px');

const insecure = await browser.newPage();
await insecure.addInitScript(() => { delete Crypto.prototype.subtle; });
await insecure.goto(`${BASE}?emulator`);
await insecure.getByLabel('Group passcode').fill(PASSCODE);
await insecure.getByRole('button', { name: 'Enter' }).click();
await insecure.getByText('This page must be opened over https').waitFor();
step('missing crypto.subtle (plain http) shows a clear message');

await browser.close();
console.log('e2e: all steps passed');
