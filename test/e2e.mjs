// Drives the site served by `npm run dev` (emulators + static server must already be running).
// Re-runnable: it clears the emulator's Firestore data first. E2E_WIDTH / E2E_HEIGHT change the phone viewport.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startEnv, keysFor, sha256Hex } from './rules-env.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5500/';
const PASSCODE = process.env.DEV_PASSCODE || 'let-it-snow';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const VIEWPORT = { width: Number(process.env.E2E_WIDTH || 375), height: Number(process.env.E2E_HEIGHT || 812) };
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const requests = [];
page.on('request', (r) => requests.push(r.url()));
page.on('pageerror', (e) => console.log('pageerror:', e.message));
const dialogs = [];
let answerDialogs = false;
page.on('dialog', (d) => { dialogs.push(d.message()); return answerDialogs ? d.accept() : d.dismiss(); });
const nextDialog = async (count) => {
  for (let i = 0; i < 100 && dialogs.length <= count; i++) await page.waitForTimeout(50);
  assert.equal(dialogs.length, count + 1, 'one dialog shown');
  return dialogs[count];
};
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const step = (msg) => console.log(`ok - ${msg}`);
const storedKeys = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('snowflake.keys')));
const INK = 'rgb(58, 35, 32)';
const starsIn = (selector) => page.$$eval(`${selector} svg.star path`, (paths) => paths.map((p) => ({ fill: p.getAttribute('fill'), stroke: getComputedStyle(p).stroke })));
const cardIcons = () => page.$$eval('.card', (cards) => cards.map((c) => {
  const icon = c.querySelector('.card-name > svg.pixel-icon');
  return {
    href: c.getAttribute('href'),
    name: c.querySelector('.card-name').textContent,
    count: c.querySelectorAll('svg[data-sprite]').length,
    sprite: icon?.getAttribute('data-sprite'),
    hidden: icon?.getAttribute('aria-hidden'),
    width: icon?.getBoundingClientRect().width,
    fills: [...new Set([...(icon?.querySelectorAll('rect') ?? [])].map((r) => r.getAttribute('fill')))].sort(),
  };
}));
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

// Must match the emulator storageBucket in js/backend.js; rules-unit-testing defaults to gs://<projectId>.
const BUCKET = 'gs://demo-secretsnowflake.appspot.com';
const asAdmin = async (fn, { clear = false } = {}) => {
  const env = await startEnv(keysFor(PASSCODE));
  let result;
  try {
    if (clear) await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (c) => { result = await fn(c); });
  } finally { await env.cleanup(); }
  return result;
};
// Profiles or a participant list left by an earlier run (or by e2e-draw.mjs) would change every count below.
await asAdmin(async () => {}, { clear: true });
// Loads other Firestore rules for the duration of fn, then the normal ones again even if fn fails.
const withRules = async (env, fn) => {
  await (await startEnv({ ...keysFor(PASSCODE), ...env })).cleanup();
  try { await fn(); } finally { await (await startEnv(keysFor(PASSCODE))).cleanup(); }
};
const session = page.locator('#session');
const sessionText = async () => (await session.innerText()).replace(/\s+/g, ' ').trim();

await page.goto(`${BASE}?emulator`);
await page.getByLabel('Group passcode').waitFor();
await page.waitForTimeout(500);
assert.equal(await session.isHidden(), true);
assert.deepEqual(backendCalls(), [], 'no Firebase traffic before the gate');
step('gate shown, no Firebase SDK or emulator requests before passing it');
assert.ok(await page.getByText('made with love by egg.tarty <3 2026', { exact: true }).isVisible(), 'footer credit visible on gate');
step('footer credit visible on the gate');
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
assert.equal(await session.isVisible(), true);
assert.equal(await sessionText(), 'Signed in to the group · Leave');
step('right passcode opens the list, keeps the two derived keys in sessionStorage and shows "Signed in to the group · Leave"');

await page.getByRole('link', { name: 'Add profile' }).click();
assert.equal(await page.getByLabel('Color 1 hex').inputValue(), '#c56b3d');
assert.equal(await page.getByLabel('Color 2 hex').inputValue(), '#ceab79');
step('new profile form defaults to the palette colors #c56b3d and #ceab79');
const formOrder = await page.$$eval('#edit-form > label, #edit-form > fieldset > legend',
  (nodes) => nodes.map((n) => n.firstChild.textContent.trim()));
assert.deepEqual(formOrder, ['Name', 'Two favorite colors', 'Allergies? Dietary restrictions?', 'Anything else?', 'Photos']);
assert.equal(await page.locator('label[for="f-notes"] .hint').textContent(), '(favorite shows, movies, favorite snacks, dislikes)');
assert.equal(await page.locator('label[for="f-notes"] .hint').isVisible(), true);
assert.equal(await page.getByLabel('Anything else?').getAttribute('placeholder'), 'e.g. favorite shows, movies, favorite snacks, dislikes');
assert.equal(await page.locator('#edit-intro').isVisible(), true);
step('form order is name, colors, allergies, notes, photos; the notes hint is visible and in the placeholder; the intro shows');
await page.getByLabel('Name', { exact: true }).fill('Holly');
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
assert.deepEqual(await starsIn('#profile-colors'), [{ fill: '#1a7f5a', stroke: INK }, { fill: '#ffcc00', stroke: INK }]);
step('profile shows the "Anything else?" note and both colors as ink-outlined stars');
assert.deepEqual(await page.$$eval('#view-profile dt', (dts) => dts.map((d) => d.textContent)),
  ['Favorite colors', 'Allergies & dietary restrictions', 'Anything else?']);
step('profile lists colors, then allergies & dietary restrictions, then the note, then photos');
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
assert.equal(await page.locator('#edit-intro').isHidden(), true);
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
assert.equal(await page.locator('.card').count(), 1, `one card expected: ${JSON.stringify(await cardIcons())}`);
step('list shows the profile card');
assert.equal(await page.locator('.card-notes').textContent(), `Info: ${longNote}`);
assert.equal(await page.locator('.card-notes > b').textContent(), 'Info:');
assert.ok(await page.locator('.card-notes').evaluate((n) => n.scrollHeight > n.clientHeight + 1), 'long note is clamped on the card');
assert.deepEqual(await starsIn('.card .dots'), [{ fill: '#1a7f5a', stroke: INK }, { fill: '#ffcc00', stroke: INK }]);
assert.equal(await page.locator('.card .dots .visually-hidden').textContent(), 'Favorite colors #1a7f5a and #ffcc00');
assert.match(await page.locator('.card').first().evaluate((c) => c.textContent), /Holly\s*Favorite colors #1a7f5a and #ffcc00\s*Allergies/);
step('card shows the long note after a bold "Info:" label, truncated, and the two colors as outlined stars with a text alternative');
assert.deepEqual(await page.locator('.card').first().evaluate((c) => [...c.children].map((n) => n.className)),
  ['card-name', 'dots', 'card-sub', 'card-notes', 'avatar']);
assert.equal(await page.locator('.card-sub').textContent(), 'Allergies & dietary restrictions: Tree nuts');
step('card order is name, colors, allergies & dietary restrictions, note, photo');
const [hollyIcon] = await cardIcons();
assert.equal(hollyIcon.count, 1);
assert.match(hollyIcon.sprite, /^[a-z]+$/);
assert.equal(hollyIcon.hidden, 'true');
assert.equal(hollyIcon.name, 'Holly');
assert.ok(hollyIcon.width >= 24, `icon is ${hollyIcon.width}px wide`);
assert.deepEqual(hollyIcon.fills, ['#1a7f5a', '#3a2320']);
step('card shows a decorative pixel sprite in color 1 with an ink outline next to the name');

await page.locator('.card').first().click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
assert.deepEqual(await page.$$eval('#profile-name svg[data-sprite]', (s) => s.map((n) => [n.getAttribute('data-sprite'), n.getAttribute('aria-hidden')])),
  [[hollyIcon.sprite, 'true']]);
step('profile view shows the same sprite as the card');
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

// A profile saved under the old 12-photo rules: it must still display, and its owner can trim it to 3.
const OVER = 'noel5';
const overPaths = Array.from({ length: 5 }, (_, i) => `photos/${keys.photos}/${OVER}/old${i}.jpg`);
const photosGone = (paths) => asAdmin(async (c) => Promise.all(paths.map((p) => c.storage(BUCKET).ref(p).getMetadata().then(() => false, (e) => e.code === 'storage/object-not-found'))));
await asAdmin(async (c) => {
  for (const p of overPaths) await c.storage(BUCKET).ref(p).put(new Uint8Array(small), { contentType: 'image/jpeg' });
  await c.firestore().collection('groups').doc(keys.group).collection('profiles').doc(OVER)
    .set({ name: 'Noel', allergies: '', color1: '#8b162b', color2: '#bad2e8', photos: overPaths, updatedAt: new Date() });
});
const savedPhotos = (id) => page.evaluate(async ([g, pid]) => {
  const api = await import('./js/backend.js');
  return (await api.getProfile(g, pid)).photos;
}, [keys.group, id]);
const addPhotosButton = page.locator('label[for="f-photos"]');
await page.evaluate((id) => { location.hash = `#/p/${id}`; }, OVER);
await page.getByRole('heading', { name: 'Noel' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#gallery img[src]').length === 5);
step('a legacy profile with 5 photos still shows all 5');

await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Noel' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#edit-photos img').length === 5);
assert.equal(await page.locator('#view-edit legend .hint').textContent(), '(up to 3)');
assert.equal(await addPhotosButton.isHidden(), true);
assert.equal(await page.locator('#f-photos').isDisabled(), true);
assert.equal(await page.locator('#photo-limit').textContent(), 'This profile has 5 photos, more than the 3 now allowed. Remove 2 to save it.');
await page.getByRole('button', { name: 'Save profile' }).click();
await page.locator('#edit-error').getByText('Not saved: up to 3 photos per profile. Remove 2 first.').waitFor();
assert.equal(await page.getByRole('heading', { name: 'Edit Noel' }).count(), 1);
assert.deepEqual(await savedPhotos(OVER), overPaths);
await shot('10-photo-limit-over');
step('editing it: add button hidden, Save with 5 photos is refused with "Up to 3 photos" and the reason');

await page.getByRole('button', { name: 'Remove photo 1' }).click();
await page.getByRole('button', { name: 'Remove photo 1' }).click();
assert.equal(await page.locator('#edit-photos img').count(), 3);
assert.equal(await addPhotosButton.isHidden(), true);
assert.equal(await page.locator('#photo-limit').textContent(), 'Up to 3 photos. Remove one to add another.');
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByRole('heading', { name: 'Noel' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#gallery img').length === 3);
assert.deepEqual(await savedPhotos(OVER), overPaths.slice(2));
assert.deepEqual(await photosGone(overPaths.slice(0, 2)), [true, true]);
step('removing 2 photos lets it save with 3; the removed files are deleted');

await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Noel' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#edit-photos img').length === 3);
await page.getByRole('button', { name: 'Remove photo 3' }).click();
assert.equal(await addPhotosButton.isVisible(), true);
assert.equal(await page.locator('#photo-limit').isHidden(), true);
await page.locator('#f-photos').setInputFiles(['a', 'b', 'c'].map((n) => ({ name: `${n}.jpg`, mimeType: 'image/jpeg', buffer: small })));
await page.locator('#edit-error').getByText('Up to 3 photos per profile: 2 extra photos were skipped.').waitFor();
assert.equal(await page.locator('#edit-photos img').count(), 3);
assert.equal(await addPhotosButton.isHidden(), true);
await shot('11-photo-limit-full');
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByRole('heading', { name: 'Noel' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#gallery img').length === 3);
assert.equal((await savedPhotos(OVER)).length, 3);
step('picking 3 photos into 1 free slot keeps 1, says "Up to 3 photos" and hides the add button');

await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Noel' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#edit-photos img').length === 3);
await page.getByRole('button', { name: 'Remove photo 1' }).click();
await page.getByRole('button', { name: 'Remove photo 1' }).click();
await page.locator('#f-photos').setInputFiles([{ name: 'd.jpg', mimeType: 'image/jpeg', buffer: small }]);
await page.locator('#f-photos').setInputFiles(['e', 'f'].map((n) => ({ name: `${n}.jpg`, mimeType: 'image/jpeg', buffer: small })));
await page.waitForTimeout(1500);
assert.equal(await page.locator('#edit-photos img').count(), 3);
assert.equal(await addPhotosButton.isHidden(), true);
await page.getByRole('link', { name: 'Cancel' }).click();
await page.getByRole('heading', { name: 'Noel' }).waitFor();
step('two quick picks into 2 free slots still stop at 3 photos');

const fourthPhoto = await page.evaluate(async ([g, s, id]) => {
  const api = await import('./js/backend.js');
  const photos = Array.from({ length: 4 }, (_, i) => `photos/${s}/${id}/x${i}.jpg`);
  return api.saveProfile(g, id, { name: 'Noel', allergies: '', notes: '', color1: '#8b162b', color2: '#bad2e8', photos })
    .then(() => 'saved', (e) => e.code);
}, [keys.group, keys.photos, OVER]);
assert.equal(fourthPhoto, 'permission-denied');
step('the emulator rules refuse a direct save with 4 photos');
await page.getByRole('link', { name: 'Back to everyone' }).click();
await page.waitForFunction(() => document.querySelectorAll('.card').length === 2);
const iconsBefore = await cardIcons();

await page.reload();
await page.getByRole('heading', { name: 'Everyone' }).waitFor();
assert.equal(await sessionText(), 'Signed in to the group · Leave');
await shot('13-session');
step('reload keeps you in without asking again, and says so: "Signed in to the group · Leave"');
await page.waitForFunction(() => document.querySelectorAll('.card').length === 2);
const iconsAfter = await cardIcons();
const byHref = (list) => list.map(({ href, sprite, count }) => ({ href, sprite, count })).sort((a, b) => a.href.localeCompare(b.href));
assert.deepEqual(byHref(iconsAfter), byHref(iconsBefore));
assert.ok(iconsAfter.every((i) => i.count === 1 && i.sprite), 'each card has one svg[data-sprite]');
await shot('12-icons-list');
step('each card keeps the same sprite after reload');

// Simulates Storage rules pasted with the wrong hash: Storage denies, Firestore still works.
const storageRoute = /127\.0\.0\.1:9199\//;
await page.route(storageRoute, (r) => r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":403,"message":"Permission denied."}}' }));
await page.reload();
await page.locator('.card').first().click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
await page.getByText('Photos are blocked').waitFor();
assert.equal(await page.getByLabel('Group passcode').isVisible(), false);
await shot('08-photos-blocked');
step('Storage denial shows a rules-mismatch notice and keeps the user signed in');

// app.js setMessage: the newest diagnosis replaces an older page notice.
await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
await page.locator('#notice').getByText('Photos are blocked').waitFor();
await page.getByLabel('Name', { exact: true }).fill('');
await page.getByRole('button', { name: 'Save profile' }).click();
await page.locator('#edit-error').getByText('Please enter a name.').waitFor();
assert.equal(await page.locator('#notice').isHidden(), true, 'a form error clears the page notice');
await page.getByRole('link', { name: 'Cancel' }).click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
// The profile's photo fails again here; wait for that before Storage is allowed again, so it cannot land later.
await page.locator('#notice').getByText('Photos are blocked').waitFor();
await page.unroute(storageRoute);
step('a form error on the edit screen replaces the "Photos are blocked" page notice');

// Real emulator rules, not a mock: Firestore rules carry a different photos hash than Storage rules.
await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
assert.equal(await page.locator('#notice').isHidden(), true, 'the "Photos are blocked" notice is cleared on the next view');
await withRules({ firestorePhotos: sha256Hex('photos:some-other-passcode') }, async () => {
  await page.getByLabel('Allergies').fill('Tree nuts, kept on refusal');
  await page.locator('#f-photos').setInputFiles([{ name: 'small.jpg', mimeType: 'image/jpeg', buffer: small }]);
  await page.locator('#edit-photos li').nth(1).waitFor();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await page.getByText('Saving was refused').waitFor();
});
assert.equal(await page.locator('#edit-error').textContent(), 'Saving was refused: the passcode works, but the Firestore rules '
  + 'rejected this profile. If you filled in "Anything else?", try saving without it and ask your organizer to re-publish the '
  + 'Firestore rules (SETUP.md, "After updating the site"). If it has photos, ask your organizer to check that the photos hash '
  + 'is the same in both rules files (SETUP.md step 8).');
assert.equal(await page.locator('#notice').isHidden(), true, 'only one diagnosis shows');
assert.equal(await page.getByLabel('Group passcode').isVisible(), false);
assert.equal(await page.getByLabel('Allergies').inputValue(), 'Tree nuts, kept on refusal');
assert.equal(await page.locator('#edit-photos img').count(), 2);
assert.notEqual(await storedKeys(), null);
await shot('09-save-refused');
step('Firestore-side photos-hash mismatch shows only "Saving was refused" (naming notes and the photos hash), keeps the user in and keeps the form');

// The passcode changed in the rules after this browser signed in: its G is now wrong, and that must reach the gate,
// not hide behind "Saving was refused".
await withRules({ group: sha256Hex('a-rotated-passcode') }, async () => {
  await page.getByRole('button', { name: 'Save profile' }).click();
  await page.getByLabel('Group passcode').waitFor();
});
assert.equal(await page.locator('#gate-error').textContent(), 'That passcode did not work. Check it with your organizer and try again.');
assert.equal(await page.getByText('Saving was refused').count(), 0);
assert.equal(await storedKeys(), null);
assert.equal(await session.isHidden(), true);
await shot('14-rotated-passcode');
await page.getByLabel('Group passcode').fill(PASSCODE);
await page.getByRole('button', { name: 'Enter' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
step('a passcode rotated in the rules after sign-in sends Save to the gate with "That passcode did not work", not "Saving was refused"');

const HOSTILE_NAME = '<img src=x onerror=alert(1)>';
const HOSTILE_NOTES = '<b>bold?</b><img src=x onerror=alert(2)>';
const injectedImgs = () => page.evaluate(() => document.querySelectorAll('img[onerror], img[src="x"]').length);
await page.getByRole('link', { name: 'Cancel' }).click();
await page.getByRole('heading', { name: 'Holly' }).waitFor();
await page.getByRole('link', { name: 'Back to everyone' }).click();
await page.getByRole('link', { name: 'Add profile' }).click();
await page.getByLabel('Name', { exact: true }).fill(HOSTILE_NAME);
await page.getByLabel('Anything else?').fill(HOSTILE_NOTES);
await page.getByRole('button', { name: 'Save profile' }).click();
await page.getByRole('heading', { name: HOSTILE_NAME }).waitFor();
assert.equal(await page.locator('#profile-name').textContent(), HOSTILE_NAME);
assert.equal(await page.locator('#profile-notes').textContent(), HOSTILE_NOTES);
assert.equal(await injectedImgs(), 0);
await page.getByRole('link', { name: 'Back to everyone' }).click();
await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
const cardText = (name) => page.$$eval('.card', (cards, n) => cards
  .filter((c) => c.querySelector('.card-name').textContent === n)
  .map((c) => ({ notes: c.querySelector('.card-notes')?.textContent ?? null, label: c.querySelector('.card-notes > b')?.textContent ?? null })), name);
assert.deepEqual(await cardText(HOSTILE_NAME), [{ notes: `Info: ${HOSTILE_NOTES}`, label: 'Info:' }]);
assert.equal(await page.locator('.card', { hasText: 'Noel' }).textContent().then((t) => t.includes('Info:')), false);
assert.equal(await injectedImgs(), 0);
assert.deepEqual(dialogs, []);
await shot('style27-list-375');
step('a hostile name and note render as literal text on the card and profile; "Info:" only on the card with a note');

await page.getByRole('button', { name: 'Leave' }).click();
await page.getByLabel('Group passcode').waitFor();
assert.equal(await storedKeys(), null);
step('leave clears the session and returns to the gate');

const width360 = await browser.newPage({ viewport: { width: 360, height: 740 } });
const overflows360 = () => width360.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
await width360.goto(`${BASE}?emulator`);
await width360.getByLabel('Group passcode').waitFor();
assert.equal(await overflows360(), false, 'no horizontal scroll on the gate at 360px');
await width360.getByLabel('Group passcode').fill(PASSCODE);
await width360.getByRole('button', { name: 'Enter' }).click();
await width360.waitForFunction(() => document.querySelectorAll('.card').length === 3);
assert.equal(await overflows360(), false, 'no horizontal scroll on the card list at 360px');
if (SHOTS) await width360.screenshot({ path: `${SHOTS}/style27-list-360.png`, fullPage: true });
await width360.locator('.card', { hasText: HOSTILE_NAME }).click();
await width360.getByRole('heading', { name: HOSTILE_NAME }).waitFor();
assert.equal(await overflows360(), false, 'no horizontal scroll on the profile view at 360px');
if (SHOTS) await width360.screenshot({ path: `${SHOTS}/style27-profile-360.png`, fullPage: true });
step('no horizontal overflow at 360 px on the gate, card list and profile view');

const insecure = await browser.newPage();
await insecure.addInitScript(() => { delete Crypto.prototype.subtle; });
await insecure.goto(`${BASE}?emulator`);
await insecure.getByLabel('Group passcode').fill(PASSCODE);
await insecure.getByRole('button', { name: 'Enter' }).click();
await insecure.getByText('This page must be opened over https').waitFor();
step('missing crypto.subtle (plain http) shows a clear message');

const shot21 = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/delete-21-${name}.png`, fullPage: true });
const deleteQuestion = (name) => `Delete ${name}'s profile and photos? This cannot be undone.`;
const profileIdOf = (name) => page.evaluate(async ([g, n]) => {
  const api = await import('./js/backend.js');
  return (await api.listProfiles(g)).find((p) => p.name === n)?.id;
}, [keys.group, name]);
await page.getByLabel('Group passcode').fill(PASSCODE);
await page.getByRole('button', { name: 'Enter' }).click();
await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
const hollyId = await profileIdOf('Holly');
const hollyPhotos = await savedPhotos(hollyId);
assert.equal(hollyPhotos.length, 1);
await page.getByRole('link', { name: 'Add profile' }).click();
assert.equal(await page.getByRole('button', { name: 'Delete profile' }).isHidden(), true);
await page.getByRole('link', { name: 'Cancel' }).click();
await page.locator('.card', { hasText: 'Holly' }).click();
await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Holly' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('#edit-photos img[src]').length === 1);
await shot21('edit');
answerDialogs = false;
await page.getByRole('button', { name: 'Delete profile' }).click();
assert.equal(await nextDialog(0), deleteQuestion('Holly'));
await page.waitForTimeout(300);
assert.equal(await page.getByRole('heading', { name: 'Edit Holly' }).count(), 1);
assert.deepEqual(await savedPhotos(hollyId), hollyPhotos);
assert.deepEqual(await photosGone(hollyPhotos), [false]);
step('Delete profile shows only when editing a saved profile; its confirm names the person, and Cancel keeps the profile and photos');

answerDialogs = true;
await page.getByRole('button', { name: 'Delete profile' }).click();
assert.equal(await nextDialog(1), deleteQuestion('Holly'));
await page.getByRole('heading', { name: 'Everyone' }).waitFor();
await page.waitForFunction(() => document.querySelectorAll('.card').length === 2);
assert.equal(await page.locator('.card', { hasText: 'Holly' }).count(), 0);
assert.equal(await profileIdOf('Holly'), undefined);
assert.deepEqual(await photosGone(hollyPhotos), [true]);
await shot21('list-after');
step('OK deletes it: back on the list without the Holly card, the profile doc and its photo file are gone');

const withoutDelete = (src) => {
  const old = src.replace(/\n *allow delete: if groupOk\(g\);/, '');
  assert.notEqual(old, src, 'the profile delete rule was found');
  return old;
};
await page.locator('.card', { hasText: 'Noel' }).click();
await page.getByRole('link', { name: 'Edit this profile' }).click();
await page.getByRole('heading', { name: 'Edit Noel' }).waitFor();
const noelPhotos = await savedPhotos(OVER);
assert.equal(noelPhotos.length, 3);
await withRules({ editFirestoreRules: withoutDelete }, async () => {
  await page.getByRole('button', { name: 'Delete profile' }).click();
  assert.equal(await nextDialog(2), deleteQuestion('Noel'));
  await page.locator('#edit-error').getByText('Not deleted:').waitFor();
});
assert.equal(await page.locator('#edit-error').textContent(), 'Not deleted: the passcode works, but the Firestore rules on the server '
  + 'do not allow deleting yet. Ask your organizer to re-publish the Firestore rules (SETUP.md, "After updating the site"). '
  + 'Nothing was changed.');
assert.equal(await page.getByLabel('Group passcode').isVisible(), false);
assert.equal(await page.getByRole('heading', { name: 'Edit Noel' }).count(), 1);
assert.deepEqual(await savedPhotos(OVER), noelPhotos);
assert.deepEqual(await photosGone(noelPhotos), [false, false, false]);
await page.waitForFunction(() => document.querySelectorAll('#edit-photos img[src]').length === 3);
await shot21('refused');
step('rules published before deletes existed refuse it with "Not deleted", a re-publish hint and "Nothing was changed."; the user stays in, and the profile and its 3 photos are untouched');

// Photos go after the doc on a best-effort basis (backend.js deleteProfile), so a photo that cannot be deleted
// must not turn a finished delete into "Deleting failed".
const refuseStorageDeletes = (r) => (r.request().method() === 'DELETE'
  ? r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":403,"message":"Permission denied."}}' })
  : r.continue());
await page.route(storageRoute, refuseStorageDeletes);
try {
  await page.getByRole('button', { name: 'Delete profile' }).click();
  assert.equal(await nextDialog(3), deleteQuestion('Noel'));
  await page.getByRole('heading', { name: 'Everyone' }).waitFor();
} finally {
  await page.unroute(storageRoute, refuseStorageDeletes);
}
await page.waitForFunction(() => !document.getElementById('view-list').hidden && document.querySelectorAll('.card').length === 1);
assert.equal(await page.locator('.card', { hasText: 'Noel' }).count(), 0);
assert.equal(await profileIdOf('Noel'), undefined);
assert.deepEqual(await photosGone(noelPhotos), [false, false, false]);
// A failed delete would end on the list too (the doc is gone, so the edit view redirects), but with its error left in
// the hidden form or the notice; give that a moment to appear.
await page.waitForTimeout(500);
assert.equal(await page.locator('#edit-error').textContent(), '');
assert.equal(await page.locator('#notice').isHidden(), true);
step('when the photo files cannot be deleted, the profile delete still succeeds and returns to the list; the files are left unreferenced');

await browser.close();
console.log('e2e: all steps passed');
