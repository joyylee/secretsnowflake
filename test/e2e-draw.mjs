// Organizer screen (saving the list runs the draw), name dropdown, reveal, a failed draw and its retry, re-draw, a
// two-tab race, one profile per person, hand links, a typed-only list and rules published before the draw existed,
// against `npm run dev`.
// Re-runnable: it reloads the rules with the dev organizer code and clears the emulator data first.
// E2E_WIDTH / E2E_HEIGHT change the phone viewport.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { countedRandomDraws, failableWrites } from './e2e-helpers.mjs';
import { startEnv, keysFor, organizerKey, DEV_ORGANIZER_CODE } from './rules-env.mjs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5500/';
const PASSCODE = process.env.DEV_PASSCODE || 'let-it-snow';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const HOSTILE = '<img src=x onerror=alert(1)>';
const step = (msg) => console.log(`ok - ${msg}`);

const G = keysFor(PASSCODE).group;
async function asAdmin(fn, { clear = false } = {}) {
  const env = await startEnv({ ...keysFor(PASSCODE), organizer: organizerKey(DEV_ORGANIZER_CODE) });
  try {
    if (clear) await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (c) => fn(c.firestore().collection('groups').doc(G)));
  } finally {
    await env.cleanup();
  }
}
const seedProfile = (group, id, name, updatedAt, extra = {}) => group.collection('profiles').doc(id)
  .set({ name, allergies: '', color1: '#c56b3d', color2: '#ceab79', photos: [], updatedAt, ...extra });
// Two "Ann" profiles: the list sorts the older one first, so only a newest-first pick links annProf2.
const PROFILES = {
  annProf1: ['Ann', '2026-01-01'], annProf2: ['Ann ', '2026-02-01'], boProf: ['Bo', '2026-01-01'],
  cyProf: ['Cy', '2026-01-01'], hostProf: [HOSTILE, '2026-01-01'],
};
await asAdmin(async (group) => {
  for (const [id, [name, day]] of Object.entries(PROFILES)) await seedProfile(group, id, name, new Date(day));
}, { clear: true });

const browser = await chromium.launch();
const pageErrors = [];
const VIEWPORT = { width: Number(process.env.E2E_WIDTH || 375), height: Number(process.env.E2E_HEIGHT || 812) };
const mobile = { viewport: VIEWPORT, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

async function openTab(context) {
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.dialogs = [];
  page.answer = false;
  page.on('dialog', (d) => { page.dialogs.push(d.message()); return page.answer ? d.accept() : d.dismiss(); });
  await page.goto(`${BASE}?emulator`);
  return page;
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/draw-b2-${name}.png`, fullPage: true });
const shot32 = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/link-32-${name}.png`, fullPage: true });
const enterPasscode = async (page) => {
  await page.getByLabel('Group passcode').fill(PASSCODE);
  await page.getByRole('button', { name: 'Enter' }).click();
};
const meta = (page) => page.evaluate(async (g) => {
  const api = await import('./js/backend.js');
  return { participants: await api.readParticipants(g), draw: await api.readDraw(g) };
}, G);
const rowNames = (page) => page.$$eval('#org-people input', (inputs) => inputs.map((i) => i.value));
// Row inputs get their value as a property, not an attribute, so they are found by value in the page.
async function row(page, name) {
  const i = await page.$$eval('#org-people input', (inputs, n) => inputs.findIndex((x) => x.value === n), name);
  assert.ok(i >= 0, `no row named ${name}`);
  return page.locator('#org-people li').nth(i);
}
const orgStatus = (page) => page.locator('#org-status');
const orgError = (page) => page.locator('#org-error');
const drawMsg = (page) => page.locator('#draw-status');
const drawError = (page) => page.locator('#draw-error');
const drawStatus = (page) => page.locator('#org-draw-status').textContent();
const injected = (page) => page.evaluate(() => document.querySelectorAll('img[onerror], img[src="x"]').length);
const overflows = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
const DRAW_DONE = 'Draw done. Everyone can now see who they give to.';
const LIST_CHANGE = 'Changing the list re-draws everyone\'s match. Continue?';
// The organizer buttons stay disabled until both writes of a save are done.
const idle = (page) => page.waitForFunction(() => !document.getElementById('org-save').disabled);

const orgContext = await browser.newContext(mobile);
await failableWrites(orgContext, ['writeDraw']);
await countedRandomDraws(orgContext);
const org = await openTab(orgContext);
await enterPasscode(org);
await org.getByRole('heading', { name: 'Everyone' }).waitFor();
await org.waitForFunction(() => document.querySelectorAll('.card').length === 5);
assert.equal(await org.locator('#me-panel').isHidden(), true);
assert.equal(await org.locator('#view-who').isHidden(), true);
step('no participant list yet: the passcode opens the list directly, with no name step and no match panel');

await org.getByRole('link', { name: 'Organizer' }).click();
await org.getByRole('heading', { name: 'Organizer' }).waitFor();
await org.waitForFunction(() => document.querySelectorAll('#org-people input').length === 4);
assert.deepEqual((await rowNames(org)).sort(), [HOSTILE, 'Ann', 'Bo', 'Cy'].sort());
assert.deepEqual(await org.$$eval('#org-people .hint', (h) => h.map((n) => n.textContent)), Array(4).fill('Has a profile'));
assert.equal(await injected(org), 0);
assert.equal(await drawStatus(org), 'No list saved yet. "Save list and draw" saves the names and runs the draw.');
assert.equal(await orgStatus(org).textContent(),
  'These names come from the profiles. Change or remove any of them and add everyone missing, then save.');
assert.equal(await org.locator('#org-save').textContent(), 'Save list and draw');
assert.equal(await org.locator('#org-draw').isHidden(), true);
step('organizer screen prefills one row per profile name (editable), leaves out the second "Ann" profile, renders names as text; one "Save list and draw" button');

await org.getByLabel('Add a person').fill('  Di  ');
await org.getByRole('button', { name: 'Add', exact: true }).click();
assert.equal((await rowNames(org)).at(-1), 'Di');
assert.equal(await org.locator('#org-people li').last().locator('.hint').textContent(), 'No profile yet');
await org.getByRole('button', { name: 'Add', exact: true }).click();
await orgError(org).getByText('Type a name to add.').waitFor();
assert.equal(await org.locator('#org-people li').count(), 5);
step('Add trims the name, marks it "No profile yet", and refuses a blank name');

const boRow = (await row(org, 'Bo')).locator('input');
await boRow.fill('   ');
await org.getByRole('button', { name: 'Save list and draw' }).click();
await orgError(org).getByText(/^Person \d has no name\. Type one or remove the row\.$/).waitFor();
await boRow.fill('Bo');
const cyRow = (await row(org, 'Cy')).locator('input');
await cyRow.fill(' ANN ');
await org.getByRole('button', { name: 'Save list and draw' }).click();
await orgError(org).getByText('"ANN" is on the list twice. Remove one or make the names different.').waitFor();
await cyRow.fill('Cy');
await org.getByRole('button', { name: 'Save list and draw' }).click();
await orgError(org).getByText('Enter the organizer code.').waitFor();
await org.getByLabel('Organizer code').fill('not-the-organizer-code');
await org.getByRole('button', { name: 'Save list and draw' }).click();
await orgError(org).getByText('That organizer code did not work.').waitFor();
assert.equal(await orgError(org).textContent(), 'That organizer code did not work. If you are sure it is right, the published '
  + 'Firestore rules do not accept it: check the organizer hash and re-publish them (SETUP.md steps 7 and 8).');
assert.deepEqual(await meta(org), { participants: null, draw: null });
assert.equal(await drawMsg(org).textContent(), '');
step('Save refuses a blank name, a case-insensitive duplicate, a missing code and a wrong code; nothing is stored and no draw runs');

await org.getByLabel('Organizer code').fill(`  ${DEV_ORGANIZER_CODE}  `);
await org.getByRole('button', { name: 'Save list and draw' }).click();
await orgStatus(org).getByText('Saved.', { exact: true }).waitFor();
await drawMsg(org).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(org);
let { participants, draw } = await meta(org);
assert.equal(participants.rev, 1);
assert.deepEqual(Object.values(participants.people).sort(), [HOSTILE, 'Ann', 'Bo', 'Cy', 'Di'].sort());
assert.deepEqual(Object.values(participants.profiles).sort(), ['annProf2', 'boProf', 'cyProf', 'hostProf']);
assert.equal(await org.$eval('#draw-status', (n) => n.compareDocumentPosition(document.getElementById('org-save')) & Node.DOCUMENT_POSITION_PRECEDING), 2);
assert.deepEqual(org.dialogs, []);
assert.equal(draw.rev, 1);
assert.equal(draw.participantsRev, 1);
assert.deepEqual(Object.keys(draw.assignments).sort(), Object.keys(participants.people).sort());
assert.deepEqual(Object.values(draw.assignments).sort(), Object.keys(participants.people).sort());
assert.ok(Object.entries(draw.assignments).every(([g, r]) => g !== r));
assert.equal(await drawStatus(org), 'Draw done for 5 people.');
assert.equal(await org.locator('#org-save').textContent(), 'Save list and re-draw');
assert.equal(await org.locator('#org-draw').textContent(), 'Re-draw');
assert.equal(await overflows(org), false);
assert.equal((await org.locator('#view-organizer').textContent()).includes(draw.drawId), false);
await shot(org, 'organizer');
step('the first "Save list and draw" (code spaces trimmed, no warning) saves 5 people, one profile each (the newest "Ann", annProf2), then draws a derangement for list rev 1; the draw message has its own line below the button');

const idOf = (p, name) => Object.entries(p.people).find(([, n]) => n === name)[0];
const memberContext = await browser.newContext(mobile);
const member = await openTab(memberContext);
await enterPasscode(member);
await member.getByRole('heading', { name: 'Who are you?' }).waitFor();
const options = await member.$$eval('#who option', (o) => o.map((n) => n.textContent));
assert.equal(options[0], 'Choose your name');
assert.deepEqual(options.slice(1), Object.values(participants.people).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
assert.ok(options.includes(HOSTILE));
assert.equal(await injected(member), 0);
assert.equal(await overflows(member), false);
await shot(member, 'who');
await member.getByRole('button', { name: 'Continue' }).click();
await member.getByText('Please choose your name.').waitFor();
step('with a saved list, the passcode leads to a name dropdown of the participants (text only); a choice is required');

const reveal = (page) => page.locator('#me-reveal');
async function expectReveal(page, name, p, d) {
  const receiver = d.assignments[idOf(p, name)];
  const receiverName = p.people[receiver];
  const profileId = p.profiles[receiver];
  await page.getByRole('heading', { name: `Hi, ${name}`, exact: true }).waitFor();
  if (profileId) {
    assert.equal(await reveal(page).textContent(), `Your Secret Snowflake is ${receiverName}`);
    assert.equal(await reveal(page).locator('a').getAttribute('href'), `#/p/${profileId}`);
  } else {
    assert.equal(await reveal(page).textContent(), `Your Secret Snowflake is ${receiverName}. They haven't made a profile yet.`);
    assert.equal(await reveal(page).locator('a').count(), 0);
  }
  const mine = p.profiles[idOf(p, name)];
  const edit = page.locator('#me-edit');
  assert.equal(await edit.textContent(), mine ? 'Edit my profile' : 'Add my profile');
  assert.equal(await edit.getAttribute('href'), mine ? `#/edit/${mine}` : '#/new/me');
  return { receiverName, profileId };
}
const chooseName = async (page, name) => {
  await page.getByLabel('Your name').selectOption({ label: name });
  await page.getByRole('button', { name: 'Continue' }).click();
};

// The draw is random, so pick someone who has a profile and drew someone with a profile (one always exists:
// only Di has no profile).
const first = Object.values(participants.people).find((n) => {
  const giver = idOf(participants, n);
  return participants.profiles[giver] && participants.profiles[draw.assignments[giver]];
});
await chooseName(member, first);
const firstMatch = await expectReveal(member, first, participants, draw);
await member.waitForFunction(() => document.querySelectorAll('.card').length === 5);
await shot(member, 'reveal');
await reveal(member).locator('a').click();
await member.getByRole('heading', { name: firstMatch.receiverName, exact: true }).waitFor();
await member.getByRole('link', { name: 'Back to everyone' }).click();
await member.getByRole('link', { name: 'Edit my profile' }).click();
await member.getByRole('heading', { name: `Edit ${first.trim()}`, exact: true }).waitFor();
await member.reload();
await member.getByRole('heading', { name: `Edit ${first.trim()}`, exact: true }).waitFor();
await member.goto(`${BASE}?emulator#/`);
await expectReveal(member, first, participants, draw);
step(`choosing "${first}" shows "Your Secret Snowflake is X" linked to X's profile, and "Edit my profile" opens theirs; a reload keeps the name`);

for (const name of Object.values(participants.people).filter((n) => n !== first)) {
  await member.getByRole('button', { name: 'Leave' }).click();
  await enterPasscode(member);
  await chooseName(member, name);
  await expectReveal(member, name, participants, draw);
  assert.equal(await injected(member), 0);
}
step('every participant sees exactly their stored match; Di (no profile) gets "Add my profile", and whoever drew Di sees "They haven\'t made a profile yet."');

// Di had no profile when the list was saved and members cannot change the list, so her new profile is found by name.
await member.getByRole('button', { name: 'Leave' }).click();
await enterPasscode(member);
await chooseName(member, 'Di');
await member.getByRole('heading', { name: 'Hi, Di', exact: true }).waitFor();
await member.waitForFunction(() => document.getElementById('me-edit').textContent === 'Add my profile');
assert.equal(await member.locator('#list-add').isVisible(), true);
assert.equal(await member.locator('#list-add').getAttribute('href'), '#/new/me');
await member.getByRole('link', { name: 'Add my profile' }).click();
await member.getByRole('heading', { name: 'Add profile' }).waitFor();
assert.equal(await member.getByLabel('Name', { exact: true }).inputValue(), 'Di');
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Di', exact: true }).waitFor();
const diProfile = decodeURIComponent((await member.evaluate(() => location.hash)).split('/')[2]);
assert.equal(diProfile, `p${idOf(participants, 'Di')}`, 'her profile id comes from her participant id');
await member.getByRole('link', { name: 'Back to everyone' }).click();
await member.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
assert.equal(await member.locator('#me-edit').getAttribute('href'), `#/edit/${diProfile}`);
assert.equal(await member.locator('#list-add').isHidden(), true);
await member.evaluate(() => { location.hash = '#/new/me'; });
await member.getByRole('heading', { name: 'Edit Di', exact: true }).waitFor();
await member.getByLabel('Allergies').fill('Walnuts');
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Di', exact: true }).waitFor();
assert.equal(await member.evaluate(() => location.hash), `#/p/${diProfile}`);
await shot32(member, 'own-profile');
assert.equal(await member.getByRole('link', { name: 'Edit this profile' }).isVisible(), true);
const boProfile = participants.profiles[idOf(participants, 'Bo')];
await member.evaluate((id) => { location.hash = `#/p/${id}`; }, boProfile);
await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
assert.equal(await member.locator('#profile-edit').isHidden(), true);
await member.evaluate((id) => { location.hash = `#/edit/${id}`; }, boProfile);
await member.waitForFunction((id) => location.hash === `#/p/${id}`, diProfile);
await member.getByRole('heading', { name: 'Di', exact: true }).waitFor();
assert.equal(await member.getByRole('link', { name: 'Edit this profile' }).isVisible(), true);
assert.equal(await member.locator('#edit-delete').isHidden(), true);
await member.goBack();
await member.waitForFunction((id) => location.hash === `#/p/${id}`, boProfile);
await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
for (const gone of ['#/p/goneProf', '#/edit/goneProf']) {
  await member.evaluate((h) => { location.hash = h; }, gone);
  await member.getByRole('heading', { name: 'Everyone' }).waitFor();
  assert.equal(await member.evaluate(() => location.hash), '#/');
  await member.goBack();
  await member.waitForFunction((id) => location.hash === `#/p/${id}`, boProfile);
  await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
}
step('as Di, Bo\'s profile has no "Edit this profile" and a typed #/edit/<Bo> opens Di\'s own profile instead (Back returns to Bo\'s); Di\'s own profile keeps it; a missing profile or its edit link goes to the list, and Back returns to Bo\'s');
await member.getByRole('link', { name: 'Back to everyone' }).click();
await asAdmin((group) => seedProfile(group, 'diOld', 'di', new Date('2020-01-01')));
const diGiver = participants.people[Object.keys(draw.assignments).find((g) => draw.assignments[g] === idOf(participants, 'Di'))];
await member.getByRole('button', { name: 'Leave' }).click();
await enterPasscode(member);
await chooseName(member, diGiver);
await member.getByRole('heading', { name: `Hi, ${diGiver}`, exact: true }).waitFor();
assert.equal(await reveal(member).textContent(), 'Your Secret Snowflake is Di');
assert.equal(await reveal(member).locator('a').getAttribute('href'), `#/p/${diProfile}`);
await shot(member, 'late-profile');
const diProfiles = await member.evaluate(async (g) => {
  const api = await import('./js/backend.js');
  return (await api.listProfiles(g)).filter((p) => p.name.trim().toLowerCase() === 'di').map(({ id, participant, allergies }) => ({ id, participant: participant ?? null, allergies }));
}, G);
assert.deepEqual(diProfiles.sort((a, b) => a.id.localeCompare(b.id)), [
  { id: diProfile, participant: idOf(participants, 'Di'), allergies: 'Walnuts' }, { id: 'diOld', participant: null, allergies: '' },
].sort((a, b) => a.id.localeCompare(b.id)));
step('Di adds her profile after the draw (name prefilled) under an id made from hers, tagged with it; "Add profile" goes to #/new/me and hides once she has one; adding again opens the same profile (still one); her giver\'s reveal links to it, and an older "di" profile loses');

await org.getByRole('link', { name: 'Back to everyone' }).click();
await org.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.equal(await org.locator('#org-code').inputValue(), '');
await org.getByRole('link', { name: 'Organizer' }).click();
// The organizer view still holds the old rows until the re-render, so wait for Di's row to change.
await org.waitForFunction(() => [...document.querySelectorAll('#org-people li')]
  .some((li) => li.querySelector('input').value === 'Di' && li.querySelector('.hint').textContent === 'Has a profile'));
assert.equal(await org.locator('#org-code').inputValue(), '');
await org.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
step('leaving the organizer screen clears the organizer code; back on it, Di\'s late profile shows as linked');

const metaBefore = await meta(org);
assert.equal(await drawStatus(org), 'Draw done for 5 people.');
await org.getByRole('button', { name: 'Save list and re-draw' }).click();
await orgStatus(org).getByText('The names have not changed, so nothing was saved. To draw again, tap "Re-draw".').waitFor();
assert.deepEqual(org.dialogs, []);
assert.deepEqual(await meta(org), metaBefore);
step('a profile linked since the save is not a change: no "unsaved changes", and Save with the same names saves nothing, draws nothing and asks nothing');

await org.getByLabel('Add a person').fill('Eve');
await org.getByRole('button', { name: 'Add', exact: true }).click();
assert.equal(await drawStatus(org), 'Draw done for 5 people. You have unsaved changes: saving them re-draws everyone\'s match.');
await org.getByRole('button', { name: 'Re-draw', exact: true }).click();
await drawError(org).getByText('Save the participant list first.').waitFor();
org.answer = false;
await org.getByRole('button', { name: 'Save list and re-draw' }).click();
assert.deepEqual(org.dialogs, [LIST_CHANGE]);
assert.deepEqual(await meta(org), metaBefore);
assert.equal((await rowNames(org)).at(-1), 'Eve');
assert.equal(await orgStatus(org).textContent(), '');
step('adding Eve shows "saving them re-draws everyone\'s match"; Save asks "Changing the list re-draws everyone\'s match. Continue?"; Cancel saves nothing and keeps the edit');

org.answer = true;
await org.getByRole('button', { name: 'Save list and re-draw' }).click();
await orgStatus(org).getByText('Saved.', { exact: true }).waitFor();
await drawMsg(org).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(org);
assert.deepEqual(org.dialogs, [LIST_CHANGE, LIST_CHANGE]);
({ participants, draw } = await meta(org));
assert.equal(participants.rev, 2);
assert.equal(participants.profiles[idOf(participants, 'Di')], diProfile);
assert.equal(draw.rev, 2);
assert.equal(draw.participantsRev, 2);
assert.ok(Object.entries(draw.assignments).every(([g, r]) => g !== r));
assert.deepEqual(Object.keys(draw.assignments).sort(), Object.keys(participants.people).sort());
assert.equal(await drawStatus(org), 'Draw done for 6 people.');
await member.reload();
await expectReveal(member, diGiver, participants, draw);
step('OK saves the list (rev 2, Di\'s profile link recorded) and re-draws for rev 2: the member sees their new match at once');

const memberName = diGiver;
await (await row(org, memberName)).getByRole('button', { name: /^Remove person/ }).click();
await org.evaluate(() => { globalThis.failWrites = { writeDraw: 1 }; });
await org.getByRole('button', { name: 'Save list and re-draw' }).click();
await orgStatus(org).getByText('Saved.', { exact: true }).waitFor();
await drawError(org).getByText('The list is saved, but the draw did not run').waitFor();
await idle(org);
assert.equal(await drawError(org).textContent(), 'The list is saved, but the draw did not run, so nobody sees a match yet. '
  + 'Check your connection, then tap "Run the draw".');
assert.equal(await drawStatus(org), 'The list changed after the last draw, so nobody sees a match. Tap "Run the draw".');
assert.equal(await org.locator('#org-draw').textContent(), 'Run the draw');
assert.equal(await org.locator('#org-save').textContent(), 'Save list and draw');
({ participants, draw } = await meta(org));
assert.equal(participants.rev, 3);
assert.equal(draw.rev, 2);
assert.equal(draw.participantsRev, 2);
await shot(org, 'draw-failed');
await member.reload();
await member.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.equal(await member.$$eval('#who option', (o, n) => o.some((x) => x.textContent === n), memberName), false);
await chooseName(member, 'Eve');
await member.getByRole('heading', { name: 'Hi, Eve', exact: true }).waitFor();
assert.equal(await reveal(member).textContent(), 'Draw not started yet.');
await shot(member, 'stale');
step(`removing ${memberName} saves (rev 3) but the draw fails (simulated lost connection): a clear message and "Run the draw"; members see "Draw not started yet", and ${memberName} is back to the name step`);

const runDrawDialogs = org.dialogs.length;
await org.getByRole('button', { name: 'Run the draw' }).click();
await drawMsg(org).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(org);
assert.equal(org.dialogs.length, runDrawDialogs + 1);
assert.match(org.dialogs.at(-1), /replaces everyone's match/, 'a draw already exists, so it warns');
({ participants, draw } = await meta(org));
assert.equal(participants.rev, 3);
assert.equal(draw.rev, 3);
assert.equal(draw.participantsRev, 3);
assert.equal(await drawStatus(org), `Draw done for ${Object.keys(participants.people).length} people.`);
assert.equal(await org.locator('#org-draw').textContent(), 'Re-draw');
await member.reload();
await expectReveal(member, 'Eve', participants, draw);
step('"Run the draw" warns that it replaces everyone\'s match (a draw exists, though out of date), draws for rev 3, and Eve sees her match');

const dialogsBefore = org.dialogs.length;
await org.getByLabel('Organizer code').fill('');
await org.getByRole('button', { name: 'Re-draw', exact: true }).click();
await drawError(org).getByText('Enter the organizer code.').waitFor();
assert.equal(await orgError(org).isHidden(), true);
assert.equal(org.dialogs.length, dialogsBefore);
await org.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
org.answer = false;
await org.getByRole('button', { name: 'Re-draw', exact: true }).click();
assert.equal(org.dialogs.length, dialogsBefore + 1);
assert.match(org.dialogs.at(-1), /replaces everyone's match/);
assert.equal((await meta(org)).draw.rev, 3);
org.answer = true;
await org.getByRole('button', { name: 'Re-draw', exact: true }).click();
await drawMsg(org).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(org);
assert.equal(org.dialogs.length, dialogsBefore + 2);
({ participants, draw } = await meta(org));
assert.equal(draw.rev, 4);
assert.equal(draw.participantsRev, participants.rev);
assert.equal(await drawStatus(org), `Draw done for ${Object.keys(participants.people).length} people.`);
await shot(org, 'redraw');
await member.reload();
await expectReveal(member, 'Eve', participants, draw);
await shot(member, 'redraw-reveal');
step('Re-draw without the code asks for it on the draw line; with it, it warns that it replaces everyone\'s match; Cancel keeps the draw, OK replaces it and members see the new match');

// Two tabs of the same organizer. A merely stale tab still saves (the transaction re-reads the rev); of two writes at
// the same moment the second is refused with permission-denied, not retried (backend.js signedWrite).
const tabA = org;
// A new tab has its own sessionStorage, so it passes the gate itself.
const tabB = await openTab(orgContext);
tabB.answer = true;
await tabB.goto(`${BASE}?emulator#/organizer`);
await enterPasscode(tabB);
await tabB.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
await tabB.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.goto(`${BASE}?emulator#/organizer`);
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabB.getByLabel('Add a person').fill('Fay');
await tabB.getByRole('button', { name: 'Add', exact: true }).click();
await tabB.locator('#org-save').click();
await orgStatus(tabB).getByText('Saved.', { exact: true }).waitFor();
await idle(tabB);
await tabA.getByLabel('Add a person').fill('Gus');
await tabA.getByRole('button', { name: 'Add', exact: true }).click();
await tabA.locator('#org-save').click();
await orgStatus(tabA).getByText('Saved. Someone else saved the list in the meantime (another tab or device); this save replaced theirs.').waitFor();
await idle(tabA);
({ participants, draw } = await meta(tabA));
assert.ok(Object.values(participants.people).includes('Gus'));
assert.ok(!Object.values(participants.people).includes('Fay'));
assert.equal(draw.participantsRev, participants.rev);
step('a stale tab saving after another tab is not refused: it replaces the other save, says so, and its draw matches the list it saved');

const RACE_MSG = 'Not saved: someone else (another tab or device) saved at the same moment. Reload this page to see the latest, then try again.';
const REPLACED_MSG = 'Saved. Someone else saved the list in the meantime (another tab or device); this save replaced theirs.';
const settledMessage = async (page) => {
  await page.waitForFunction(() => !['', 'Saving…'].includes(document.getElementById('org-status').textContent)
    || !document.getElementById('org-error').hidden);
  return (await orgError(page).isHidden()) ? orgStatus(page).textContent() : orgError(page).textContent();
};
const uiTally = {};
for (let i = 0; i < 3; i++) {
  for (const [tab, name] of [[tabA, `Hal${i}`], [tabB, `Ivy${i}`]]) {
    await tab.goto(`${BASE}?emulator#/`);
    await tab.goto(`${BASE}?emulator#/organizer`);
    await tab.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
    await tab.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
    await tab.getByLabel('Add a person').fill(name);
    await tab.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await Promise.all([tabA, tabB].map((t) => t.locator('#org-save').click()));
  const messages = await Promise.all([tabA, tabB].map(settledMessage));
  await Promise.all([tabA, tabB].map(idle));
  console.log(`ui race ${i}: ${JSON.stringify(messages)}`);
  for (const m of messages) uiTally[m] = (uiTally[m] ?? 0) + 1;
  assert.ok(messages.includes('Saved.'), 'one of the two saves lands');
  assert.ok(messages.every((m) => ['Saved.', RACE_MSG, REPLACED_MSG].includes(m)), 'a racing save is never reported as a wrong code');
}
console.log(`ui race tally: ${JSON.stringify(uiTally)}`);
await shot(tabA, 'race');
step('two tabs pressing Save at the same moment: one saves; the other is told someone else saved (refused, or replaced theirs), never "wrong code"');

const write = (page, kind, name) => page.evaluate(async ([g, code, k, n]) => {
  const api = await import('./js/backend.js');
  const p = await api.readParticipants(g);
  const call = k === 'draw' ? api.writeDraw(g, code)
    : api.writeParticipants(g, code, { people: { ...p.people, [`race${n.length}`]: n }, profiles: p.profiles });
  return call.then((d) => ({ ok: true, rev: d.rev, name: n }), (e) => ({ ok: false, code: e.code }));
}, [G, DEV_ORGANIZER_CODE, kind, name]);
// Observed in the emulator: the write that commits second is usually refused with permission-denied, not retried,
// because the rules already see the winner's rev. Either way at most one write per rev lands and none is lost silently.
const ROUNDS = 10;
const tally = {};
for (const kind of ['participants', 'draw']) {
  for (let i = 0; i < ROUNDS; i++) {
    const before = (await meta(tabA))[kind].rev;
    const results = await Promise.all([write(tabA, kind, `A${i}`), write(tabB, kind, `Bb${i}`)]);
    const after = await meta(tabA);
    const ok = results.filter((r) => r.ok);
    console.log(`race ${kind} ${i}: before rev ${before}, results ${JSON.stringify(results)}, after rev ${after[kind].rev}`);
    tally[`${kind} ${ok.length} ok`] = (tally[`${kind} ${ok.length} ok`] ?? 0) + 1;
    assert.ok(ok.length >= 1, 'one of two racing writes always lands');
    assert.ok(results.every((r) => r.ok || r.code === 'permission-denied'));
    assert.deepEqual(ok.map((r) => r.rev).sort(), Array.from({ length: ok.length }, (_, j) => before + 1 + j));
    assert.equal(after[kind].rev, before + ok.length);
    if (kind === 'participants' && ok.length === 1) assert.ok(Object.values(after.participants.people).includes(ok[0].name));
    if (kind === 'draw') assert.equal(after.draw.participantsRev, after.participants.rev);
  }
}
console.log(`race tally: ${JSON.stringify(tally)}`);
step(`${ROUNDS} rounds each of simultaneous participants and draw writes from two tabs: one or both land in rev order, the rest are refused with permission-denied`);

await tabA.goto(`${BASE}?emulator#/organizer`);
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Leave' }).click();
await enterPasscode(tabA);
await tabA.getByRole('heading', { name: 'Who are you?' }).waitFor();
await tabA.getByRole('link', { name: 'Organizer' }).click();
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
assert.equal(await tabA.locator('#org-code').inputValue(), '');
step('Leave clears the organizer code too');

// Seeded directly (rules disabled) so the links are exact: Cy is linked to a profile named "Bea", and Bea has none.
await asAdmin(async (group) => {
  for (const [id, name] of [['annP', 'Ann'], ['cyAsBea', 'Bea'], ['zedP', 'Zed']]) await seedProfile(group, id, name, new Date('2026-03-01'));
  await group.collection('meta').doc('participants').set({
    people: { ann: 'Ann', bea: 'Bea', cy: 'Cy' }, profiles: { ann: 'annP', cy: 'cyAsBea' }, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { ann: 'bea', bea: 'cy', cy: 'ann' }, drawId: 'seededDraw21', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
}, { clear: true });
const shot21 = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/delete-21-${name}.png`, fullPage: true });
const signIn = async (page, name) => {
  await page.goto(`${BASE}?emulator#/`);
  await page.getByRole('button', { name: 'Leave' }).click();
  await enterPasscode(page);
  await chooseName(page, name);
  await page.getByRole('heading', { name: `Hi, ${name}`, exact: true }).waitFor();
  await page.waitForFunction(() => document.getElementById('me-edit').textContent !== '');
};
const myProfileLink = async (page) => [await page.locator('#me-edit').textContent(), await page.locator('#me-edit').getAttribute('href')];
await signIn(member, 'Bea');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
assert.equal(await reveal(member).locator('a').getAttribute('href'), '#/p/cyAsBea');
step('a profile named "Bea" that the list links to Cy is not used for Bea: she gets "Add my profile", and her match link to Cy opens it');

const DRAW_NOTE = 'Ann is in the draw; their Secret Snowflake will see "They haven\'t made a profile yet." until they add a new one.';
const askDelete = async (page, name, answer) => {
  await page.goto(`${BASE}?emulator#/`);
  await page.waitForFunction(() => !document.getElementById('view-list').hidden && document.querySelectorAll('.card').length > 0);
  await page.locator('.card', { hasText: name }).click();
  await page.getByRole('link', { name: 'Edit this profile' }).click();
  await page.getByRole('heading', { name: `Edit ${name}`, exact: true }).waitFor();
  const count = page.dialogs.length;
  page.answer = answer;
  await page.getByRole('button', { name: 'Delete profile' }).click();
  for (let i = 0; i < 100 && page.dialogs.length === count; i++) await page.waitForTimeout(50);
  assert.equal(page.dialogs.length, count + 1);
  return page.dialogs.at(-1);
};
await signIn(member, 'Bea');
await member.evaluate(() => { location.hash = '#/edit/zedP'; });
await member.waitForFunction(() => location.hash === '#/' && !document.getElementById('view-list').hidden);
assert.equal(await member.getByRole('heading', { name: 'Edit Zed', exact: true }).count(), 0);
await signIn(member, 'Ann');
assert.equal(await askDelete(member, 'Ann', false), `Delete Ann's profile and photos? This cannot be undone.\n\n${DRAW_NOTE}`);
assert.equal(await member.getByRole('heading', { name: 'Edit Ann', exact: true }).count(), 1);
step('deleting your own drawn profile warns that your Secret Snowflake will see "no profile yet"; Bea, who has no profile, typing #/edit/<Zed> lands on the list');

const before21 = await meta(member);
assert.equal(await askDelete(member, 'Ann', true), `Delete Ann's profile and photos? This cannot be undone.\n\n${DRAW_NOTE}`);
await member.getByRole('heading', { name: 'Hi, Ann', exact: true }).waitFor();
await member.waitForFunction(() => ![...document.querySelectorAll('.card-name')].some((n) => n.textContent === 'Ann'));
assert.deepEqual(await meta(member), before21);
await signIn(member, 'Cy');
assert.equal(await reveal(member).textContent(), 'Your Secret Snowflake is Ann. They haven\'t made a profile yet.');
await shot21(member, 'reveal-no-profile');
await signIn(member, 'Ann');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await shot21(member, 'my-profile-cleared');
await member.getByRole('link', { name: 'Organizer' }).click();
await member.waitForFunction(() => document.querySelectorAll('#org-people input').length === 4);
assert.equal(await (await row(member, 'Ann')).locator('.hint').textContent(), 'No profile yet');
step('after the delete the list and draw docs are unchanged; Cy sees "Ann. They haven\'t made a profile yet.", Ann gets "Add my profile", and the organizer screen shows Ann without a profile');

// Linking profiles that do not match a name: Kat names her profile "Katherine"; Lee's profile "Leland" carries his
// participant id; the organizer hand-links Lee to an odd profile and sets Mo to None. Seeded with rules disabled.
await asAdmin(async (group) => {
  await seedProfile(group, 'leeTagged', 'Leland', new Date('2026-05-01'), { participant: 'lee' });
  await seedProfile(group, 'oddProf', 'Mystery Elf', new Date('2026-05-01'));
  await seedProfile(group, 'moProf', 'Mo', new Date('2026-05-01'));
  await group.collection('meta').doc('participants').set({
    people: { kat: 'Kat', lee: 'Lee', mo: 'Mo' }, profiles: {}, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { kat: 'lee', lee: 'mo', mo: 'kat' }, drawId: 'seededDraw32', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
}, { clear: true });
const linksDoc = (page) => page.evaluate(async (g) => (await import('./js/backend.js')).readLinks(g), G);
const revealOf = async (page) => [await reveal(page).textContent(),
  (await reveal(page).locator('a').count()) ? await reveal(page).locator('a').getAttribute('href') : null];
await signIn(member, 'Kat');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Lee', '#/p/leeTagged']);
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await member.getByRole('link', { name: 'Add my profile' }).click();
await member.getByRole('heading', { name: 'Add profile' }).waitFor();
assert.equal(await member.getByLabel('Name', { exact: true }).inputValue(), 'Kat');
await member.getByLabel('Name', { exact: true }).fill('Katherine');
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Katherine', exact: true }).waitFor();
assert.equal(await member.evaluate(() => location.hash), '#/p/pkat');
await member.getByRole('link', { name: 'Back to everyone' }).click();
await member.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/pkat']);
await member.evaluate(() => { location.hash = '#/new'; });
await member.getByRole('heading', { name: 'Edit Katherine', exact: true }).waitFor();
await member.goto(`${BASE}?emulator#/`);
await member.getByRole('heading', { name: 'Hi, Kat', exact: true }).waitFor();
await signIn(member, 'Mo');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Kat', '#/p/pkat']);
await shot32(member, 'reveal-mismatch');
step('a profile that does not match the name still links: Kat\'s "Katherine" (saved through "Add my profile") reaches Mo\'s reveal, and Lee\'s "Leland", tagged with his id, reaches Kat\'s; a typed #/new with a name picked opens her profile instead of making a second');

const metaBefore32 = await meta(tabA);
await tabA.evaluate(() => { location.hash = '#/'; });
await tabA.evaluate(() => { location.hash = '#/organizer'; });
// "Mystery Elf" is nobody's yet, so it is offered as a new row (named, not an unsaved change); removing it leaves the
// list unchanged.
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length === 4);
assert.deepEqual(await rowNames(tabA), ['Kat', 'Lee', 'Mo', 'Mystery Elf']);
assert.equal(await drawStatus(tabA), 'Draw done for 3 people. Not on the list yet, from their profiles: Mystery Elf. Remove them, or save to add them.');
const pickOf = (name) => row(tabA, name).then((r) => r.locator('select'));
const autoLabel = async (name) => (await pickOf(name)).locator('option').first().textContent();
assert.deepEqual([await autoLabel('Kat'), await autoLabel('Lee'), await autoLabel('Mo')], ['Auto: Katherine', 'Auto: Leland', 'Auto: Mo']);
assert.equal(await (await pickOf('Lee')).getAttribute('aria-label'), 'Person 2 profile');
await (await row(tabA, 'Mystery Elf')).getByRole('button', { name: /^Remove person/ }).click();
// Katherine (Kat's own id) and Leland (tagged Lee) belong to someone on the list, so only their owner is offered them.
// Mo is only matched by name, so everyone is offered it.
const offeredTo = async (name) => (await pickOf(name)).locator('option').allTextContents();
assert.equal(await drawStatus(tabA), 'Draw done for 3 people.');
assert.deepEqual(await offeredTo('Kat'), ['Auto: Katherine', 'Katherine', 'Mo', 'Mystery Elf', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Lee'), ['Auto: Leland', 'Leland', 'Mo', 'Mystery Elf', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Mo'), ['Auto: Mo', 'Mo', 'Mystery Elf', 'None (show no profile)']);
assert.equal(await tabA.locator('#org-links-save').isHidden(), true);
await (await pickOf('Lee')).selectOption({ label: 'Mystery Elf' });
await (await pickOf('Mo')).selectOption({ label: 'None (show no profile)' });
assert.deepEqual(await tabA.$$eval('#org-people .hint', (h) => h.map((n) => n.textContent)), ['Has a profile', 'Has a profile', 'No profile (None)']);
assert.equal(await drawStatus(tabA), 'Draw done for 3 people.');
await tabA.getByLabel('Organizer code').fill('not-the-organizer-code');
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgError(tabA).getByText('That organizer code did not work.').waitFor();
assert.equal(await linksDoc(tabA), null);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
const dialogs32 = tabA.dialogs.length;
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText('Profile links saved. Nobody\'s match changed; the profile shown changed for Lee, Mo.', { exact: true }).waitFor();
await idle(tabA);
assert.equal(tabA.dialogs.length, dialogs32, 'no re-draw warning');
assert.deepEqual(await meta(tabA), metaBefore32, 'the list and the draw are untouched');
const saved32 = await linksDoc(tabA);
assert.deepEqual([saved32.links, saved32.rev], [{ lee: 'oddProf', mo: 'none' }, 1]);
assert.equal(await tabA.locator('#org-links-save').isHidden(), true);
assert.equal(await drawStatus(tabA), 'Draw done for 3 people.');
assert.equal(await overflows(tabA), false);
await shot32(tabA, 'organizer');
step('the organizer screen has a "Profile" dropdown per person (Auto shows what it links to; profiles owned by another person on the list are not offered, a name match is); a wrong code saves nothing; "Save profile links" stores Lee -> "Mystery Elf" and Mo -> None in meta/links without touching the list or the draw');

await signIn(member, 'Kat');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Lee', '#/p/oddProf']);
await signIn(member, 'Lee');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Mo. They haven\'t made a profile yet.', null]);
await shot32(member, 'none');
await signIn(member, 'Mo');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Kat', '#/p/pkat']);
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
step('with the hand links, everyone keeps their match (Kat -> Lee, Lee -> Mo, Mo -> Kat): Kat\'s link goes to "Mystery Elf", None hides Mo\'s profile from Lee (and from Mo), and Mo\'s reveal is unchanged');

await tabA.evaluate(() => { location.hash = '#/'; });
await tabA.evaluate(() => { location.hash = '#/organizer'; });
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length === 3);
assert.equal(await (await pickOf('Lee')).inputValue(), 'oddProf');
assert.equal(await (await pickOf('Mo')).inputValue(), 'none');
await (await pickOf('Lee')).selectOption('');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText('Profile links saved. Nobody\'s match changed; the profile shown changed for Lee.', { exact: true }).waitFor();
await idle(tabA);
const resaved32 = await linksDoc(tabA);
assert.deepEqual([resaved32.links, resaved32.rev], [{ mo: 'none' }, 2]);
assert.deepEqual(await meta(tabA), metaBefore32);
await signIn(member, 'Kat');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Lee', '#/p/leeTagged']);
step('the saved hand links come back on the organizer screen; setting Lee back to Auto (links rev 2) links Kat\'s match to "Leland" again');

// Profiles that "Auto" gives to someone without a tag: Bo's, linked by the list, is offered to Di (a list link may be
// a saved name match, so a hand link can take it); Cy's, made under Cy's own id, is not. Then a hand link from Di to Bo's (now tagged) profile, as saved before that check: it is
// ignored, and the organizer sees Di as "Auto" with a note and a "Save profile links" that drops it.
const seed33 = (boExtra, links) => asAdmin(async (group) => {
  await seedProfile(group, 'boProf', 'Bo', new Date('2026-01-01'), boExtra);
  await seedProfile(group, 'pcy', 'Snowy', new Date('2026-01-01'));
  await seedProfile(group, 'spareProf', 'Spare Elf', new Date('2026-01-01'));
  await group.collection('meta').doc('participants').set({
    people: { bo: 'Bo', di: 'Di', cy: 'Cy' }, profiles: { bo: 'boProf' }, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { bo: 'di', di: 'cy', cy: 'bo' }, drawId: 'seededDraw33', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
  if (links) await group.collection('meta').doc('links').set({ links, rev: 1, proof: 'seeded', updatedAt: new Date() });
}, { clear: true });
const reopenOrganizer = async (rows) => {
  await tabA.evaluate(() => { location.hash = '#/'; });
  await tabA.evaluate(() => { location.hash = '#/organizer'; });
  await tabA.waitForFunction((n) => document.querySelectorAll('#org-people input').length === n, rows);
};
await seed33({});
await reopenOrganizer(4);
await (await row(tabA, 'Spare Elf')).getByRole('button', { name: /^Remove person/ }).click();
assert.deepEqual(await offeredTo('Di'), ['Auto: no profile yet', 'Bo', 'Spare Elf', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Bo'), ['Auto: Bo', 'Bo', 'Spare Elf', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Cy'), ['Auto: Snowy', 'Bo', 'Snowy', 'Spare Elf', 'None (show no profile)']);
step('Bo\'s untagged profile (linked by the list) is offered to everyone; Cy\'s untagged own-id profile is not offered to Di');

await seed33({ participant: 'bo' }, { di: 'boProf' });
await signIn(member, 'Di');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await signIn(member, 'Bo');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Di. They haven\'t made a profile yet.', null]);
await reopenOrganizer(4);
await (await row(tabA, 'Spare Elf')).getByRole('button', { name: /^Remove person/ }).click();
const diPick = await pickOf('Di');
assert.deepEqual(await diPick.evaluate((s) => [s.value, s.selectedIndex]), ['', 0]);
assert.equal(await (await row(tabA, 'Di')).locator('.hint').textContent(),
  'No profile yet. The old link to "Bo" is ignored: that profile is someone else\'s.');
assert.equal(await drawStatus(tabA), 'Draw done for 3 people.');
assert.equal(await tabA.locator('#org-links-save').isHidden(), false);
await shot32(tabA, 'stale-link');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText('Profile links saved. Nobody\'s match changed.', { exact: true }).waitFor();
await idle(tabA);
assert.deepEqual((await linksDoc(tabA)).links, {});
assert.equal(await (await row(tabA, 'Di')).locator('.hint').textContent(), 'No profile yet');
assert.equal(await tabA.locator('#org-links-save').isHidden(), true);
step('a stored hand link from Di to Bo\'s profile is ignored: Di gets "Add my profile", Bo\'s reveal of Di shows no profile, and the organizer sees Di as "Auto" with a note; "Save profile links" shows and drops the link');

// A wrong name match: Samantha made the untagged profile "Sam" before the list had both Sam and Samantha. A hand link
// takes a profile that only a name match gives to someone, but never one under an own id (Cy's "Snowy") or a tag
// (Di's "Dee", and "Cy Old", tagged Cy although Cy's own profile comes first).
await asAdmin(async (group) => {
  await seedProfile(group, 'samProf', 'Sam', new Date('2026-01-01'));
  await seedProfile(group, 'pcy', 'Snowy', new Date('2026-01-01'));
  await seedProfile(group, 'cyOld', 'Cy Old', new Date('2025-01-01'), { participant: 'cy' });
  await seedProfile(group, 'diTag', 'Dee', new Date('2026-01-01'), { participant: 'di' });
  await group.collection('meta').doc('participants').set({
    people: { sam: 'Sam', samantha: 'Samantha', cy: 'Cy', di: 'Di' }, profiles: {}, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { sam: 'samantha', samantha: 'cy', cy: 'di', di: 'sam' }, drawId: 'seededDraw37', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
  await group.collection('meta').doc('links').set({ links: { samantha: 'pcy' }, rev: 1, proof: 'seeded', updatedAt: new Date() });
}, { clear: true });
await signIn(member, 'Samantha');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Cy', '#/p/pcy']);
await reopenOrganizer(4);
assert.equal(await (await row(tabA, 'Samantha')).locator('.hint').textContent(),
  'No profile yet. The old link to "Snowy" is ignored: that profile is someone else\'s.');
assert.deepEqual(await offeredTo('Samantha'), ['Auto: no profile yet', 'Sam', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Sam'), ['Auto: Sam', 'Sam', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Di'), ['Auto: Dee', 'Dee', 'Sam', 'None (show no profile)']);
assert.deepEqual(await offeredTo('Cy'), ['Auto: Snowy', 'Cy Old', 'Sam', 'Snowy', 'None (show no profile)']);
await (await pickOf('Samantha')).selectOption({ label: 'Sam' });
await (await pickOf('Sam')).selectOption({ label: 'Sam' });
const twiceHint = ' "Sam" is picked for Sam and Samantha, so only Sam gets it. Pick it for one person only.';
assert.equal(await (await row(tabA, 'Sam')).locator('.hint').textContent(), `Has a profile.${twiceHint}`);
assert.equal(await (await row(tabA, 'Samantha')).locator('.hint').textContent(), `No profile yet.${twiceHint}`);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgError(tabA).getByText('"Sam" is picked for both Sam and Samantha. A profile can belong to one person only.', { exact: true }).waitFor();
assert.deepEqual((await linksDoc(tabA)).links, { samantha: 'pcy' });
await (await pickOf('Sam')).selectOption('');
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText(/^Profile links saved\. Nobody's match changed; the profile shown changed for (Sam, Samantha|Samantha, Sam)\.$/).waitFor();
await idle(tabA);
assert.deepEqual((await linksDoc(tabA)).links, { samantha: 'samProf' });
assert.equal(await autoLabel('Sam'), 'Auto: no profile yet');
assert.equal(await (await row(tabA, 'Sam')).locator('.hint').textContent(), 'No profile yet');
step('a stored hand link to Cy\'s own-id profile is ignored, and own-id and tagged profiles are not offered to others; Samantha can be hand-linked to "Sam", a profile only a name match gives to Sam; picking it for both warns on both rows and is refused on save; after the save Sam\'s row shows "Auto: no profile yet"');

await signIn(member, 'Sam');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Samantha', '#/p/samProf']);
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await signIn(member, 'Di');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Sam. They haven\'t made a profile yet.', null]);
await signIn(member, 'Samantha');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/samProf']);
await signIn(member, 'Sam');
await member.getByRole('link', { name: 'Add my profile' }).click();
await member.getByRole('heading', { name: 'Add profile' }).waitFor();
assert.equal(await member.getByLabel('Name', { exact: true }).inputValue(), 'Sam');
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Sam', exact: true }).waitFor();
assert.equal(await member.evaluate(() => location.hash), '#/p/psam');
await member.getByRole('link', { name: 'Back to everyone' }).click();
await member.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Samantha', '#/p/samProf']);
await signIn(member, 'Di');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Sam', '#/p/psam']);
await reopenOrganizer(4);
assert.deepEqual(await (await pickOf('Samantha')).evaluate((s) => [s.value, s.selectedIndex]), ['samProf', 1]);
assert.equal(await (await row(tabA, 'Samantha')).locator('.hint').textContent(), 'Has a profile');
assert.equal(await tabA.locator('#org-links-save').isHidden(), true);
step('with that hand link Samantha\'s giver (Sam) sees "Sam" as hers and Samantha edits it as hers; Sam shows no profile to his giver until he adds his own; the stored link is not stale');

assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/diTag']);
await signIn(member, 'Cy');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/pcy']);
assert.equal(await askDelete(member, 'Snowy', true), 'Delete Snowy\'s profile and photos? This cannot be undone.\n\n'
  + 'Cy is in the draw; their Secret Snowflake will see another of their profiles instead.');
await member.getByRole('heading', { name: 'Everyone' }).waitFor();
await signIn(member, 'Cy');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/cyOld']);
await signIn(member, 'Di');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/diTag']);
await signIn(member, 'Samantha');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/samProf']);
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Cy', '#/p/cyOld']);
step('Cy deletes "Snowy" (the warning names Cy, who falls back to "Cy Old", tagged with Cy\'s id); nobody else\'s profile moves');

// The same wrong match through the organizer's own saves: saving the list links the untagged "Sam" to Sam (a name
// match, now a list link); Samantha joins later, the organizer hand-links "Sam" to her, and later list saves keep it hers.
await asAdmin((group) => seedProfile(group, 'samProf', 'Sam', new Date('2026-01-01')), { clear: true });
tabA.answer = true;
await reopenOrganizer(1);
assert.deepEqual(await rowNames(tabA), ['Sam']);
const addAndSave = async (name) => {
  await tabA.getByLabel('Add a person').fill(name);
  await tabA.getByLabel('Add a person').press('Enter');
  await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
  await tabA.getByRole('button', { name: /^Save list and (re-)?draw$/ }).click();
  await drawMsg(tabA).getByText(DRAW_DONE, { exact: true }).waitFor();
  await idle(tabA);
  return meta(tabA);
};
let ui37 = await addAndSave('Cy');
assert.deepEqual(ui37.participants.profiles, { [idOf(ui37.participants, 'Sam')]: 'samProf' });
ui37 = await addAndSave('Samantha');
assert.deepEqual(ui37.participants.profiles, { [idOf(ui37.participants, 'Sam')]: 'samProf' });
assert.deepEqual(await offeredTo('Samantha'), ['Auto: no profile yet', 'Sam', 'None (show no profile)']);
await (await pickOf('Samantha')).selectOption({ label: 'Sam' });
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText(/^Profile links saved\. Nobody's match changed; the profile shown changed for (Sam, Samantha|Samantha, Sam)\.$/).waitFor();
await idle(tabA);
assert.deepEqual([await autoLabel('Sam'), await (await row(tabA, 'Sam')).locator('.hint').textContent()], ['Auto: no profile yet', 'No profile yet']);
assert.equal(await (await row(tabA, 'Samantha')).locator('.hint').textContent(), 'Has a profile');
ui37 = await addAndSave('Eve');
const p37 = ui37.participants;
assert.deepEqual(p37.profiles, {}, 'the list save does not give "Sam" back to Sam');
assert.deepEqual([await autoLabel('Sam'), await (await pickOf('Samantha')).inputValue()], ['Auto: no profile yet', 'samProf']);
const giverOf37 = (name) => p37.people[Object.keys(ui37.draw.assignments).find((g) => ui37.draw.assignments[g] === idOf(p37, name))];
await signIn(member, giverOf37('Samantha'));
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Samantha', '#/p/samProf']);
await signIn(member, giverOf37('Sam'));
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Sam. They haven\'t made a profile yet.', null]);
await signIn(member, 'Sam');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await signIn(member, 'Samantha');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/samProf']);
await reopenOrganizer(4);
assert.deepEqual([await autoLabel('Sam'), await (await row(tabA, 'Sam')).locator('.hint').textContent()], ['Auto: no profile yet', 'No profile yet']);
assert.deepEqual([await (await pickOf('Samantha')).inputValue(), await (await row(tabA, 'Samantha')).locator('.hint').textContent()], ['samProf', 'Has a profile']);
assert.equal(await tabA.locator('#org-links-save').isHidden(), true);
step('through the organizer\'s saves: the list save links "Sam" to Sam; after Samantha joins, a hand link gives "Sam" to her, Sam\'s row turns to "Auto: no profile yet" at once, and adding Eve saves the list without giving it back; both givers\' reveals match the organizer view');

// Two stored hand links to one profile (written directly): the first person in list order gets it, the other falls
// through, and both rows warn.
const linksRev37 = (await linksDoc(tabA)).rev;
await asAdmin((group) => group.collection('meta').doc('links').set({
  links: { [idOf(p37, 'Samantha')]: 'samProf', [idOf(p37, 'Cy')]: 'samProf' }, rev: linksRev37 + 1, proof: 'seeded', updatedAt: new Date(),
}));
const order37 = (await meta(tabA)).participants;
const [keeps, loses] = Object.keys(order37.people).map((id) => order37.people[id]).filter((n) => ['Samantha', 'Cy'].includes(n));
await signIn(member, keeps);
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/samProf']);
await signIn(member, loses);
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await signIn(member, giverOf37(keeps));
assert.equal(await reveal(member).locator('a').getAttribute('href'), '#/p/samProf');
await signIn(member, giverOf37(loses));
assert.equal(await reveal(member).locator('a').count(), 0);
await reopenOrganizer(4);
const dupHint = ` "Sam" is picked for ${keeps} and ${loses}, so only ${keeps} gets it. Pick it for one person only.`;
assert.deepEqual([await (await row(tabA, keeps)).locator('.hint').textContent(), await (await row(tabA, loses)).locator('.hint').textContent()],
  [`Has a profile.${dupHint}`, `No profile yet.${dupHint}`]);
await shot32(tabA, 'stored-duplicate');
step('two stored hand links to "Sam": the first person in list order gets it, the other gets "Add my profile" and shows no profile to their giver, and both organizer rows warn');

// A list save that frees a profile: with Samantha and Cy removed, nobody hand-links "Sam" any more, so Sam gets it by
// name at once, and the next list save stores it as his list link.
await (await row(tabA, 'Samantha')).getByRole('button', { name: /^Remove person/ }).click();
await (await row(tabA, 'Cy')).getByRole('button', { name: /^Remove person/ }).click();
assert.deepEqual([await autoLabel('Sam'), await (await row(tabA, 'Sam')).locator('.hint').textContent()], ['Auto: no profile yet', 'No profile yet']);
let freed37 = await addAndSave('Fay');
assert.deepEqual(freed37.participants.profiles, {});
assert.deepEqual([await autoLabel('Sam'), await (await row(tabA, 'Sam')).locator('.hint').textContent()], ['Auto: Sam', 'Has a profile']);
freed37 = await addAndSave('Gus');
assert.deepEqual(freed37.participants.profiles, { [idOf(freed37.participants, 'Sam')]: 'samProf' });
await signIn(member, 'Sam');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/samProf']);
step('removing both people who hand-linked "Sam" and saving the list gives it to Sam by name: his row shows "Auto: Sam" at once, and the next list save stores it as his list link');

// A list link to a profile that someone else has since tagged is ignored: the organizer hand-links Bo's list-linked
// profile to Di, Di saves it (now tagged with her id), and Di keeps it with her link back on Auto; Bo does not get it.
await asAdmin(async (group) => {
  await seedProfile(group, 'boProf', 'Bo', new Date('2026-01-01'));
  await group.collection('meta').doc('participants').set({
    people: { bo: 'Bo', di: 'Di', cy: 'Cy' }, profiles: { bo: 'boProf' }, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { bo: 'di', di: 'cy', cy: 'bo' }, drawId: 'seededDraw37b', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
}, { clear: true });
await reopenOrganizer(3);
await (await pickOf('Di')).selectOption({ label: 'Bo' });
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText(/^Profile links saved\. Nobody's match changed; the profile shown changed for (Bo, Di|Di, Bo)\.$/).waitFor();
await idle(tabA);
await signIn(member, 'Di');
await member.getByRole('link', { name: 'Edit my profile' }).click();
await member.getByRole('heading', { name: 'Edit Bo', exact: true }).waitFor();
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
const boDoc = await member.evaluate(async (g) => (await import('./js/backend.js')).getProfile(g, 'boProf'), G);
assert.equal(boDoc.participant, 'di');
await reopenOrganizer(3);
await (await pickOf('Di')).selectOption('');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText('Profile links saved. Nobody\'s match changed.', { exact: true }).waitFor();
await idle(tabA);
assert.deepEqual([await autoLabel('Bo'), await (await row(tabA, 'Bo')).locator('.hint').textContent()], ['Auto: no profile yet', 'No profile yet']);
assert.deepEqual([await autoLabel('Di'), await (await row(tabA, 'Di')).locator('.hint').textContent()], ['Auto: Bo', 'Has a profile']);
await signIn(member, 'Bo');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Di', '#/p/boProf']);
await signIn(member, 'Di');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/boProf']);
await signIn(member, 'Cy');
assert.deepEqual(await revealOf(member), ['Your Secret Snowflake is Bo. They haven\'t made a profile yet.', null]);
step('Bo\'s list-linked profile, hand-linked to Di and saved by her (tagged Di), stays Di\'s with her link back on Auto; Bo\'s list link to it is ignored, so only Di has it, and the organizer rows match');

// The same while the organizer screen stays open: Di saves the profile in another tab, and the organizer's next links
// save reads the profiles again, so its notice and rows show what people get.
await asAdmin(async (group) => {
  await seedProfile(group, 'boProf', 'Bo', new Date('2026-01-01'));
  await group.collection('meta').doc('participants').set({
    people: { bo: 'Bo', di: 'Di', cy: 'Cy' }, profiles: { bo: 'boProf' }, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { bo: 'di', di: 'cy', cy: 'bo' }, drawId: 'seededDraw37c', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
  await group.collection('meta').doc('links').set({ links: { di: 'boProf' }, rev: 1, proof: 'seeded', updatedAt: new Date() });
}, { clear: true });
await reopenOrganizer(3);
assert.equal(await (await pickOf('Di')).inputValue(), 'boProf');
await signIn(member, 'Di');
await member.getByRole('link', { name: 'Edit my profile' }).click();
await member.getByRole('heading', { name: 'Edit Bo', exact: true }).waitFor();
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
await (await pickOf('Di')).selectOption('');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText(/^Profile links saved\./).waitFor();
await idle(tabA);
assert.equal(await orgStatus(tabA).textContent(), 'Profile links saved. Nobody\'s match changed.');
assert.deepEqual([await autoLabel('Bo'), await (await row(tabA, 'Bo')).locator('.hint').textContent()], ['Auto: no profile yet', 'No profile yet']);
assert.deepEqual([await autoLabel('Di'), await (await row(tabA, 'Di')).locator('.hint').textContent()], ['Auto: Bo', 'Has a profile']);
await signIn(member, 'Bo');
await member.getByRole('link', { name: 'Add my profile' }).click();
await member.getByRole('heading', { name: 'Add profile' }).waitFor();
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
assert.equal(await member.evaluate(() => location.hash), '#/p/pbo');
await (await pickOf('Cy')).selectOption('none');
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabA).getByText(/^Profile links saved\./).waitFor();
await idle(tabA);
assert.equal(await orgStatus(tabA).textContent(), 'Profile links saved. Nobody\'s match changed.', 'Bo adding his own is not a links change');
assert.match(await autoLabel('Bo'), /^Auto: Bo \(updated /);
const open37 = await addAndSave('Eve');
assert.deepEqual(open37.participants.profiles, { di: 'boProf', bo: 'pbo' });
assert.deepEqual([await (await row(tabA, 'Bo')).locator('.hint').textContent(), await (await row(tabA, 'Di')).locator('.hint').textContent()], ['Has a profile', 'Has a profile']);
step('with the organizer screen left open while Di saves Bo\'s list-linked profile (now tagged Di) and then Bo adds his own, each links save reads the profiles again: the notices say nobody\'s shown profile changed, the rows show what Bo and Di get, and the next list save links Bo to his own profile, not to Di\'s');

// A list save reads the profiles again too: Bo adds his own while the screen is open, and the next list save (with no
// links save before it) shows it on his row.
await asAdmin(async (group) => {
  await group.collection('meta').doc('participants').set({
    people: { bo: 'Bo', di: 'Di', cy: 'Cy' }, profiles: {}, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { bo: 'di', di: 'cy', cy: 'bo' }, drawId: 'seededDraw37d', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
}, { clear: true });
await reopenOrganizer(3);
assert.equal(await autoLabel('Bo'), 'Auto: no profile yet');
await signIn(member, 'Bo');
await member.getByRole('link', { name: 'Add my profile' }).click();
await member.getByRole('heading', { name: 'Add profile' }).waitFor();
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Bo', exact: true }).waitFor();
await addAndSave('Eve');
assert.deepEqual([await autoLabel('Bo'), await (await row(tabA, 'Bo')).locator('.hint').textContent()], ['Auto: Bo', 'Has a profile']);
step('a list save also reads the profiles again: Bo adds his own while the organizer screen is open, and after the next list save his row shows it');

// Two organizer tabs: tabB saves a new list while tabA is open, so tabA's rows are out of date and its links save is
// refused instead of reporting changes worked out from the old list.
await asAdmin(async (group) => {
  await seedProfile(group, 'samProf', 'Sam', new Date('2026-01-01'));
  await group.collection('meta').doc('participants').set({
    people: { sam: 'Sam', samantha: 'Samantha', cy: 'Cy' }, profiles: {}, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { sam: 'samantha', samantha: 'cy', cy: 'sam' }, drawId: 'seededDraw37e', participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
  await group.collection('meta').doc('links').set({ links: { samantha: 'samProf' }, rev: 1, proof: 'seeded', updatedAt: new Date() });
}, { clear: true });
await reopenOrganizer(3);
await tabB.evaluate(() => { location.hash = '#/'; });
await tabB.evaluate(() => { location.hash = '#/organizer'; });
await tabB.waitForFunction(() => document.querySelectorAll('#org-people input').length === 3);
await (await row(tabB, 'Samantha')).getByRole('button', { name: /^Remove person/ }).click();
await tabB.getByLabel('Add a person').fill('Eve');
await tabB.getByLabel('Add a person').press('Enter');
await tabB.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabB.locator('#org-save').click();
await drawMsg(tabB).getByText(DRAW_DONE, { exact: true }).waitFor();
await (await pickOf('Cy')).selectOption('none');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.getByRole('button', { name: 'Save profile links' }).click();
await orgError(tabA).getByText('The profile links were not saved: someone else (another tab or device) saved the list since '
  + 'this page loaded it. Reload this page to see the latest, then try again.', { exact: true }).waitFor();
await idle(tabA);
assert.deepEqual((await linksDoc(tabA)).links, { samantha: 'samProf' });
assert.equal(await tabA.locator('#org-links-save').isDisabled(), false);
step('with two organizer tabs, a links save on the tab whose list another tab has since saved is refused with "Reload this page", and the links stay as they were');

// No profiles at all: the organizer types every name, and the first save draws.
await asAdmin(async () => {}, { clear: true });
// tabA is already on #/organizer, so leave and come back to re-render it.
await tabA.evaluate(() => { location.hash = '#/'; });
await tabA.evaluate(() => { location.hash = '#/organizer'; });
await orgStatus(tabA).getByText('Type the name of everyone taking part under "Add a person", then save.').waitFor();
assert.equal(await tabA.locator('#org-people li').count(), 0);
assert.equal(await drawStatus(tabA), 'No list saved yet. "Save list and draw" saves the names and runs the draw.');
assert.equal(await tabA.locator('#org-draw').isHidden(), true);
for (const name of ['Kit', 'Lou', 'Max']) {
  await tabA.getByLabel('Add a person').fill(name);
  await tabA.getByLabel('Add a person').press('Enter');
}
await (await row(tabA, 'Lou')).locator('input').fill('Lu');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
const typedDialogs = tabA.dialogs.length;
await tabA.getByRole('button', { name: 'Save list and draw' }).click();
await drawMsg(tabA).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(tabA);
assert.equal(tabA.dialogs.length, typedDialogs);
({ participants, draw } = await meta(tabA));
assert.deepEqual(Object.values(participants.people).sort(), ['Kit', 'Lu', 'Max']);
assert.deepEqual(participants.profiles, {});
assert.equal(draw.participantsRev, participants.rev);
assert.ok(Object.entries(draw.assignments).every(([g, r]) => g !== r));
await shot(tabA, 'typed-only');
await signIn(member, 'Kit');
await expectReveal(member, 'Kit', participants, draw);
await shot(member, 'typed-only-reveal');
step('with no profiles the organizer types the names (Enter adds, a row can be edited), and "Save list and draw" saves and draws at once; Kit sees "They haven\'t made a profile yet." for their match');

// One person out and one in: "Save and swap" writes the current draw again with the new person in the old one's place.
await asAdmin(async () => {}, { clear: true });
const reopenTabA = async () => {
  await tabA.evaluate(() => { location.hash = '#/'; });
  await tabA.evaluate(() => { location.hash = '#/organizer'; });
};
await reopenTabA();
await orgStatus(tabA).getByText('Type the name of everyone taking part under "Add a person", then save.').waitFor();
const addName = async (name) => {
  await tabA.getByLabel('Add a person').fill(name);
  await tabA.getByLabel('Add a person').press('Enter');
};
const removeName = async (name) => (await row(tabA, name)).getByRole('button', { name: /^Remove person/ }).click();
const swapButton = tabA.locator('#org-swap');
const randomDraws = () => tabA.evaluate(() => globalThis.randomDraws ?? 0);
for (const name of ['Ann', 'Bo', 'Cy', 'Di']) await addName(name);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
const drawsBeforeFirst = await randomDraws();
await tabA.getByRole('button', { name: 'Save list and draw' }).click();
await drawMsg(tabA).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(tabA);
assert.ok(await randomDraws() > drawsBeforeFirst, 'the counter sees a normal draw');
const beforeSwap = await meta(tabA);
assert.equal(await swapButton.isHidden(), true);
await addName('Eve');
assert.equal(await swapButton.isHidden(), true, 'a pure addition is not a swap');
assert.equal(await drawStatus(tabA), 'Draw done for 4 people. You have unsaved changes: saving them re-draws everyone\'s match.');
await removeName('Cy');
assert.equal(await swapButton.isHidden(), false);
assert.equal(await swapButton.textContent(), 'Save and swap in Eve for Cy');
assert.equal(await drawStatus(tabA), 'Draw done for 4 people. You have unsaved changes: "Save and swap" keeps everyone '
  + 'else\'s match, "Save list and re-draw" re-draws everyone\'s.');
await (await row(tabA, 'Bo')).locator('input').fill('Bob');
assert.equal(await swapButton.isHidden(), true, 'a swap with a rename is not offered');
await (await row(tabA, 'Bob')).locator('input').fill('Bo');
assert.equal(await swapButton.isHidden(), false);
await removeName('Di');
await addName('Fay');
assert.equal(await swapButton.isHidden(), true, 'two out and two in is not a swap');
assert.equal(await tabA.locator('#org-save').textContent(), 'Save list and re-draw');
await shot(tabA, 'swap-two-for-two');
await reopenTabA();
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length === 4);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await removeName('Cy');
await addName('Eve');
const SWAP_QUESTION = 'Eve takes Cy\'s place. Whoever had Cy now has Eve, and Eve gets the person Cy had. Nobody else\'s '
  + 'match changes.';
tabA.answer = false;
const swapDialogs = tabA.dialogs.length;
await swapButton.click();
assert.deepEqual(tabA.dialogs.slice(swapDialogs), [SWAP_QUESTION]);
assert.deepEqual(await meta(tabA), beforeSwap, 'Cancel saves nothing');
step('"Save and swap in <New> for <Old>" shows only for one person out and one in with a current draw (not for a pure addition, a swap with a rename, or two for two); it asks in plain words, and Cancel saves nothing');

tabA.answer = true;
const drawsBeforeSwap = await randomDraws();
await swapButton.click();
await drawMsg(tabA).getByText('Eve took Cy\'s place. Nobody else\'s match changed.', { exact: true }).waitFor();
await idle(tabA);
assert.equal(await randomDraws(), drawsBeforeSwap, 'the swap never draws at random');
assert.deepEqual(tabA.dialogs.slice(swapDialogs), [SWAP_QUESTION, SWAP_QUESTION]);
({ participants, draw } = await meta(tabA));
const was = beforeSwap.participants;
const cyId = idOf(was, 'Cy');
const eveId = idOf(participants, 'Eve');
const cyGiver = Object.keys(beforeSwap.draw.assignments).find((g) => beforeSwap.draw.assignments[g] === cyId);
assert.deepEqual(Object.values(participants.people).sort(), ['Ann', 'Bo', 'Di', 'Eve']);
assert.equal(participants.rev, was.rev + 1);
assert.equal(draw.rev, beforeSwap.draw.rev + 1);
assert.equal(draw.participantsRev, participants.rev);
assert.equal(draw.assignments[cyGiver], eveId);
assert.equal(draw.assignments[eveId], beforeSwap.draw.assignments[cyId]);
assert.equal(Object.hasOwn(draw.assignments, cyId), false);
assert.equal(Object.values(draw.assignments).includes(cyId), false);
assert.equal(Object.keys(draw.assignments).filter((g) => draw.assignments[g] !== beforeSwap.draw.assignments[g]).length, 2,
  'exactly two pairs changed');
for (const g of Object.keys(was.people).filter((id) => ![cyId, cyGiver].includes(id))) {
  assert.equal(draw.assignments[g], beforeSwap.draw.assignments[g], `${was.people[g]}'s match is unchanged`);
}
assert.equal(await drawStatus(tabA), 'Draw done for 4 people.');
assert.equal(await swapButton.isHidden(), true);
await shot(tabA, 'swap-done');
await signIn(member, was.people[cyGiver]);
assert.equal(await reveal(member).textContent(), 'Your Secret Snowflake is Eve. They haven\'t made a profile yet.');
await signIn(member, 'Eve');
await expectReveal(member, 'Eve', participants, draw);
assert.equal(await reveal(member).textContent(),
  `Your Secret Snowflake is ${was.people[beforeSwap.draw.assignments[cyId]]}. They haven't made a profile yet.`);
for (const name of Object.values(participants.people).filter((n) => ![was.people[cyGiver], 'Eve'].includes(n))) {
  await signIn(member, name);
  await expectReveal(member, name, participants, draw);
}
step('OK saves the list and writes the draw again for the new rev without a random draw: Cy\'s giver now has Eve, Eve has the person Cy had, Cy is gone, exactly two pairs changed, the other matches are unchanged, and the draw is current for everyone');

const swapOf = (assignments, oldId, newId) => Object.fromEntries(Object.entries(assignments)
  .map(([g, r]) => [g === oldId ? newId : g, r === oldId ? newId : r]));
const beforeFinish = { participants, draw };
await removeName('Di');
await addName('Gus');
await tabA.evaluate(() => { globalThis.failWrites = { writeDraw: 1 }; });
await swapButton.click();
await drawError(tabA).getByText('The list is saved, but the swap did not finish').waitFor();
await idle(tabA);
assert.equal(await drawError(tabA).textContent(), 'The list is saved, but the swap did not finish, so nobody sees a match '
  + 'yet. Check your connection, then tap "Finish the swap".');
assert.equal((await meta(tabA)).draw.rev, beforeFinish.draw.rev, 'the draw was not written');
await tabA.reload();
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length === 4);
assert.equal(await drawStatus(tabA), 'The list changed after the last draw, so nobody sees a match. "Finish the swap" '
  + 'keeps everyone else\'s match; "Run the draw" draws everyone again.');
assert.equal(await swapButton.textContent(), 'Finish the swap: Gus in the removed person\'s place');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
const drawsBeforeFinish = await randomDraws();
const finishDialogs = tabA.dialogs.length;
await swapButton.click();
await drawMsg(tabA).getByText('Gus took the removed person\'s place. Nobody else\'s match changed.', { exact: true }).waitFor();
await idle(tabA);
assert.equal(await randomDraws(), drawsBeforeFinish, 'finishing the swap does not draw at random');
assert.deepEqual(tabA.dialogs.slice(finishDialogs), ['Gus takes the place of the person removed from the list. Whoever '
  + 'had them now has Gus, and Gus gets the person they had. Nobody else\'s match changes.']);
({ participants, draw } = await meta(tabA));
const diId = idOf(beforeFinish.participants, 'Di');
const gusId = idOf(participants, 'Gus');
assert.equal(draw.participantsRev, participants.rev);
assert.deepEqual(draw.assignments, swapOf(beforeFinish.draw.assignments, diId, gusId), 'only the two pairs touching Di changed');
assert.equal(await drawStatus(tabA), 'Draw done for 4 people.');
assert.equal(await swapButton.isHidden(), true);
step('if the draw write of a swap fails after the list saved, then after a reload "Finish the swap: Gus in the removed person\'s place" asks, and writes the swap from the stored draw: only the two pairs touching Di change, with no random draw');

// Two organizer tabs. A swap is tied to the list and draw this tab loaded, so it never brings back an older draw.
const openOrganizer = async (page, people) => {
  await page.evaluate(() => { location.hash = '#/'; });
  await page.evaluate(() => { location.hash = '#/organizer'; });
  await page.waitForFunction((n) => document.querySelectorAll('#org-people input').length === n, people);
  await page.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
};
const holdDraw = (page) => page.evaluate(() => {
  globalThis.held = null;
  globalThis.holdWrites = { writeDraw: new Promise((resolve) => { globalThis.release = resolve; }) };
});
const NOT_SWAPPED_DRAW = 'Not swapped: someone else changed the draw. Reload to see the current matches.';
const NOT_SWAPPED_LIST = 'Not swapped: someone else (another tab or device) changed the list. Reload to see the current '
  + 'list and matches.';
const RELOAD_STATUS = 'Someone else (another tab or device) changed the list or the draw. Reload this page to see the latest.';
const expectSeen = async (seen) => {
  assert.deepEqual(await meta(tabA), seen, 'the stored list and draw are what members saw');
  for (const name of ['Ann', 'Bo']) {
    if (!Object.values(seen.participants.people).includes(name)) continue;
    await signIn(member, name);
    await expectReveal(member, name, seen.participants, seen.draw);
  }
};
await openOrganizer(tabA, 4);
await openOrganizer(tabB, 4);
await tabB.getByRole('button', { name: 'Re-draw', exact: true }).click();
await drawMsg(tabB).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(tabB);
let seen = await meta(tabB);
await removeName('Ann');
await addName('Hal');
assert.equal(await swapButton.textContent(), 'Save and swap in Hal for Ann', 'this tab still has the older draw');
await swapButton.click();
await orgError(tabA).getByText(NOT_SWAPPED_DRAW, { exact: true }).waitFor();
await idle(tabA);
assert.equal(await drawStatus(tabA), RELOAD_STATUS);
assert.equal(await swapButton.isHidden(), true);
await expectSeen(seen);
step('a tab that loaded the draw before another tab re-drew: its swap is refused with "Not swapped: someone else changed the draw", nothing is written, and members keep the newer draw');

await openOrganizer(tabA, 4);
await removeName('Ann');
await addName('Hal');
await holdDraw(tabA);
await swapButton.click();
await tabA.waitForFunction(() => globalThis.held === 'writeDraw');
await openOrganizer(tabB, 4);
await tabB.locator('#org-draw').click();
await drawMsg(tabB).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(tabB);
seen = await meta(tabB);
assert.ok(Object.values(seen.participants.people).includes('Hal'), 'tab A\'s list save landed');
await tabA.evaluate(() => globalThis.release());
await drawError(tabA).getByText(NOT_SWAPPED_DRAW, { exact: true }).waitFor();
await idle(tabA);
assert.equal(await drawStatus(tabA), RELOAD_STATUS);
assert.equal(await swapButton.isHidden(), true);
await expectSeen(seen);
step('another tab running the draw between a swap\'s list save and its draw write: the swap\'s draw write is refused with "Not swapped: someone else changed the draw", and the other tab\'s draw stays');

await openOrganizer(tabA, 4);
await removeName('Bo');
await addName('Ivy');
await holdDraw(tabA);
await swapButton.click();
await tabA.waitForFunction(() => globalThis.held === 'writeDraw');
await openOrganizer(tabB, 4);
await tabB.getByLabel('Add a person').fill('Zed');
await tabB.getByLabel('Add a person').press('Enter');
await tabB.locator('#org-save').click();
await drawMsg(tabB).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(tabB);
seen = await meta(tabB);
await tabA.evaluate(() => globalThis.release());
await drawError(tabA).getByText(NOT_SWAPPED_LIST, { exact: true }).waitFor();
await idle(tabA);
assert.equal(await drawStatus(tabA), RELOAD_STATUS, 'it does not claim that nobody sees a match');
assert.equal(await swapButton.isHidden(), true, 'no swap button that can never succeed');
await expectSeen(seen);
step('another tab saving a different list between a swap\'s two writes: "Not swapped: someone else changed the list. Reload", no swap button offered, and the other tab\'s list and draw stay');

await openOrganizer(tabA, 5);
await tabA.evaluate(() => { globalThis.failWrites = { writeDraw: 1 }; });
await addName('Jo');
await tabA.locator('#org-save').click();
await drawError(tabA).getByText('The list is saved, but the draw did not run').waitFor();
await idle(tabA);
await removeName('Jo');
await addName('Kim');
assert.equal(await swapButton.isHidden(), true, 'no swap on an out-of-date draw');
step('with the draw out of date, removing one person and adding one offers no swap');

// Profiles nobody on the list has: an old duplicate (annOld), a removed person's tagged profile with photos (cyGone),
// a removed person's own-id profile (pdee) and a stray one (testP). The listed people's profiles get no Delete, whatever
// gives it to them: a tag (Ann, Bo), only a name match (Eli), only the list's link (Fay), or their own id with their hand
// link on None (Gil, who still opens it as his). Jo has no profile yet.
const BUCKET = 'gs://demo-secretsnowflake.appspot.com';
const cyPhotos = [0, 1].map((i) => `photos/${keysFor(PASSCODE).photos}/cyGone/old${i}.jpg`);
async function asAdminStorage(fn) {
  const env = await startEnv({ ...keysFor(PASSCODE), organizer: organizerKey(DEV_ORGANIZER_CODE) });
  let result;
  try {
    await env.withSecurityRulesDisabled(async (c) => { result = await fn(c.storage(BUCKET)); });
  } finally {
    await env.cleanup();
  }
  return result;
}
const photosStored = () => asAdminStorage((st) => Promise.all(cyPhotos.map((p) => st.ref(p).getMetadata().then(() => true,
  (e) => (e.code === 'storage/object-not-found' ? false : Promise.reject(e))))));
await asAdmin(async (group) => {
  await seedProfile(group, 'annP', 'Ann', new Date('2026-03-01'), { participant: 'ann' });
  await seedProfile(group, 'annOld', 'Ann', new Date('2026-01-01'));
  await seedProfile(group, 'boP', 'Bo', new Date('2026-01-01'), { participant: 'bo' });
  await seedProfile(group, 'cyGone', 'Cy', new Date('2026-01-01'), { participant: 'cy', photos: cyPhotos });
  await seedProfile(group, 'pdee', 'Dee', new Date('2026-01-01'));
  await seedProfile(group, 'testP', 'Test', new Date('2026-01-01'));
  await seedProfile(group, 'eliP', 'Eli', new Date('2026-01-01'));
  await seedProfile(group, 'fayX', 'Faith', new Date('2026-01-01'));
  await seedProfile(group, 'pgil', 'Gil', new Date('2026-01-01'));
  await group.collection('meta').doc('participants').set({
    people: { ann: 'Ann', bo: 'Bo', eli: 'Eli', fay: 'Fay', gil: 'Gil', jo: 'Jo' }, profiles: { fay: 'fayX' }, rev: 1,
    proof: 'seeded', updatedAt: new Date(),
  });
  await group.collection('meta').doc('draw').set({
    assignments: { ann: 'bo', bo: 'eli', eli: 'fay', fay: 'gil', gil: 'jo', jo: 'ann' }, drawId: 'seededDraw52',
    participantsRev: 1, rev: 1, proof: 'seeded', createdAt: new Date(),
  });
  await group.collection('meta').doc('links').set({ links: { gil: 'none' }, rev: 1, proof: 'seeded', updatedAt: new Date() });
}, { clear: true });
await asAdminStorage(async (st) => {
  for (const p of cyPhotos) await st.ref(p).put(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' });
});
assert.deepEqual(await photosStored(), [true, true]);
const unowned = tabA.locator('#org-unowned');
const unownedLabels = async (page = tabA) => (await page.locator('#org-unowned li span').allTextContents()).sort();
const deleteOf = (label, page = tabA) => page.locator('#org-unowned').getByRole('button', { name: `Delete ${label}`, exact: true });
const profileIds = () => tabA.evaluate(async (g) => (await (await import('./js/backend.js')).listProfiles(g)).map((p) => p.id).sort(), G);
const annOldLabel = await tabA.evaluate(() => `Ann (updated ${new Date('2026-01-01').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })})`);
const LISTED = ['Ann', 'Bo', 'Eli', 'Fay', 'Gil', 'Jo'];
const NOT_ON_LIST = (names) => `Draw done for 6 people. Not on the list yet, from their profiles: ${names}. Remove them, or save to add them.`;
await openOrganizer(tabA, 9);
assert.deepEqual((await rowNames(tabA)).sort(), [...LISTED, 'Cy', 'Dee', 'Test'].sort());
assert.equal(await unowned.locator('h3').textContent(), 'Profiles nobody on the list has');
assert.deepEqual(await unownedLabels(), [annOldLabel, 'Cy', 'Dee', 'Test'].sort(), 'every profile nobody on the list has, '
  + 'and none that a listed person has by tag, name match, list link or own id with None');
assert.equal(await unowned.getByRole('button').count(), 4);
assert.equal(await drawStatus(tabA), NOT_ON_LIST('Cy, Dee, Test'));
assert.equal(await overflows(tabA), false);
const metaBefore52 = await meta(tabA);
step('organizer screen: "Profiles nobody on the list has" lists the old "Ann" duplicate, a removed person\'s tagged and own-id profiles and a stray one, each with Delete; none for a profile a listed person has by tag (Ann, Bo), only by name (Eli), only by the list link (Fay) or by own id with their link on None (Gil)');

await tabA.getByLabel('Organizer code').fill('');
const dialogs52 = tabA.dialogs.length;
await deleteOf('Test').click();
await orgError(tabA).getByText('Enter the organizer code.', { exact: true }).waitFor();
assert.equal(tabA.dialogs.length, dialogs52, 'no question without the code');
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
tabA.answer = false;
await deleteOf('Test').click();
for (let i = 0; tabA.dialogs.length === dialogs52 && i < 50; i += 1) await tabA.waitForTimeout(100);
assert.deepEqual(tabA.dialogs.slice(dialogs52), ['Delete Test\'s profile and its photos? Nobody on the list has this '
  + 'profile. This can\'t be undone.']);
assert.ok((await profileIds()).includes('testP'), 'cancel deletes nothing');
assert.deepEqual(await unownedLabels(), [annOldLabel, 'Cy', 'Dee', 'Test'].sort());
step('Delete asks for the organizer code first, then asks in plain words; Cancel deletes nothing');

tabA.answer = true;
await deleteOf('Test').click();
await orgStatus(tabA).getByText('Deleted Test\'s profile.', { exact: true }).waitFor();
await idle(tabA);
assert.equal((await profileIds()).includes('testP'), false);
assert.deepEqual((await rowNames(tabA)).sort(), [...LISTED, 'Cy', 'Dee'].sort(), 'the row added for it goes with it');
assert.equal(await drawStatus(tabA), NOT_ON_LIST('Cy, Dee'), 'no "unsaved changes"');
await deleteOf('Cy').click();
await orgStatus(tabA).getByText('Deleted Cy\'s profile.', { exact: true }).waitFor();
await idle(tabA);
assert.equal((await profileIds()).includes('cyGone'), false);
assert.deepEqual(await photosStored(), [false, false], 'its photos are deleted too');
await deleteOf(annOldLabel).click();
await orgStatus(tabA).getByText('Deleted Ann\'s profile.', { exact: true }).waitFor();
await idle(tabA);
assert.deepEqual(await profileIds(), ['annP', 'boP', 'eliP', 'fayX', 'pdee', 'pgil']);
assert.deepEqual(await unownedLabels(), ['Dee']);
assert.deepEqual((await rowNames(tabA)).sort(), [...LISTED, 'Dee'].sort());
assert.equal(await drawStatus(tabA), NOT_ON_LIST('Dee'));
assert.deepEqual(await meta(tabA), metaBefore52, 'the list and the draw are untouched');
await signIn(member, 'Ann');
assert.equal(await reveal(member).textContent(), 'Your Secret Snowflake is Bo');
assert.equal(await reveal(member).locator('a').getAttribute('href'), '#/p/boP');
assert.deepEqual(await myProfileLink(member), ['Edit my profile', '#/edit/annP']);
step('OK deletes the stray profile, the removed person\'s profile (doc and photos) and the old duplicate; their rows go, the screen shows no unsaved changes, the list and draw are unchanged, and Ann keeps her own profile and her match');

// Tab B hand-links "Dee" to Bo after tab A loaded: tab A's Delete reads again and refuses.
await openOrganizer(tabB, 7);
await (await row(tabB, 'Bo')).locator('select').selectOption('pdee');
await tabB.getByRole('button', { name: 'Save profile links' }).click();
await orgStatus(tabB).getByText(/^Profile links saved\./).waitFor();
await idle(tabB);
// Bo now opens "Dee" as his, so his tagged "Bo" is the one nobody has (as for editing, js/app.js myProfile).
assert.deepEqual(await unownedLabels(tabB), ['Bo'], 'tab B shows no Delete for the profile Bo has');
tabB.answer = false;
const dialogsB = tabB.dialogs.length;
await deleteOf('Bo', tabB).click();
for (let i = 0; tabB.dialogs.length === dialogsB && i < 50; i += 1) await tabB.waitForTimeout(100);
assert.deepEqual(tabB.dialogs.slice(dialogsB), ['Bo is Bo\'s other profile. Bo is using \'Dee\'. Delete it and its '
  + 'photos? This can\'t be undone.'], 'the question names whose other profile it is');
assert.ok((await profileIds()).includes('boP'));
await deleteOf('Dee').click();
await orgError(tabA).getByText('Not deleted: Bo on the list has Dee\'s profile now (someone changed it since this page '
  + 'loaded). Reload this page to see the latest.', { exact: true }).waitFor();
await idle(tabA);
assert.ok((await profileIds()).includes('pdee'), 'nothing was deleted');
assert.equal(await unowned.isHidden(), true, 'the refused Delete is gone');
assert.deepEqual(await meta(tabA), metaBefore52);
step('two tabs: after tab B hand-links "Dee" to Bo, tab A\'s Delete (loaded before) reads again and refuses with "Not deleted: Bo on the list has Dee\'s profile now", deleting nothing');

// The re-check reads the profiles and the list again too, not only the links: a stray profile renamed to a listed name
// since tab A loaded (Joey -> Jo, as a guest's tab opened before the list could), and one that tab B's list save gives to
// Hal, a person it adds.
await asAdmin(async (group) => {
  await seedProfile(group, 'joeyP', 'Joey', new Date('2026-01-01'));
  await seedProfile(group, 'halP', 'Hal', new Date('2026-01-01'));
});
await openOrganizer(tabA, 8);
assert.deepEqual(await unownedLabels(), ['Bo', 'Hal', 'Joey']);
await asAdmin((group) => group.collection('profiles').doc('joeyP').update({ name: 'Jo', updatedAt: new Date('2026-05-01') }));
await deleteOf('Joey').click();
await orgError(tabA).getByText('Not deleted: Jo on the list has Joey\'s profile now (someone changed it since this page '
  + 'loaded). Reload this page to see the latest.', { exact: true }).waitFor();
await idle(tabA);
assert.ok((await profileIds()).includes('joeyP'), 'the renamed profile is not deleted');
await openOrganizer(tabB, 7);
assert.deepEqual((await rowNames(tabB)).sort(), [...LISTED, 'Hal'].sort());
tabB.answer = true;
await tabB.locator('#org-save').click();
await drawMsg(tabB).getByText(DRAW_DONE, { exact: true }).waitFor();
await idle(tabB);
assert.equal((await meta(tabB)).participants.profiles[idOf((await meta(tabB)).participants, 'Hal')], 'halP');
await deleteOf('Hal').click();
await orgError(tabA).getByText('Not deleted: Hal on the list has Hal\'s profile now (someone changed it since this page '
  + 'loaded). Reload this page to see the latest.', { exact: true }).waitFor();
await idle(tabA);
assert.ok((await profileIds()).includes('halP'), 'the profile tab B\'s list gave to Hal is not deleted');
assert.deepEqual(await unownedLabels(), ['Bo']);
step('the re-check reads the profiles and the list again: a stray "Joey" renamed to "Jo" since tab A loaded, and "Hal" after tab B saves a list that adds Hal, are both refused with "Not deleted: <person> on the list has ..." and kept');

// Rules published before the participant tag refuse it; the site saves the profile without the tag, under the same id.
await asAdmin(async (group) => {
  await group.collection('meta').doc('participants').set({
    people: { ola: 'Ola', pip: 'Pip' }, profiles: {}, rev: 1, proof: 'seeded', updatedAt: new Date(),
  });
}, { clear: true });
const withoutTag = (src) => {
  const out = src.replace("required.concat(['notes', 'participant'])", "required.concat(['notes'])");
  assert.notEqual(out, src, 'participant found in validProfile');
  return out;
};
await (await startEnv({ ...keysFor(PASSCODE), organizer: organizerKey(DEV_ORGANIZER_CODE), editFirestoreRules: withoutTag })).cleanup();
try {
  await signIn(member, 'Ola');
  await member.getByRole('link', { name: 'Add my profile' }).click();
  await member.getByRole('heading', { name: 'Add profile' }).waitFor();
  await member.getByRole('button', { name: 'Save profile' }).click();
  await member.getByRole('heading', { name: 'Ola', exact: true }).waitFor();
  assert.equal(await member.evaluate(() => location.hash), '#/p/pola');
  const olaDoc = await member.evaluate(async (g) => (await import('./js/backend.js')).getProfile(g, 'pola'), G);
  assert.equal('participant' in olaDoc, false);
  await member.getByRole('link', { name: 'Back to everyone' }).click();
  await member.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
} finally {
  await (await startEnv({ ...keysFor(PASSCODE), organizer: organizerKey(DEV_ORGANIZER_CODE) })).cleanup();
}
step('with rules that predate the participant tag, "Add my profile" still saves (without the tag) under the person\'s own id, and it is still found as theirs');

// Rules published before the draw existed have no meta rules, so reading the list is denied. The profiles read decides
// the passcode, so the list must still load (this locked everyone out on the live site).
await asAdmin((group) => seedProfile(group, 'oldRulesProf', 'Nia', new Date('2026-04-01')), { clear: true });
const withoutMeta = (src) => {
  const re = /\n *match \/groups\/\{g\}\/meta\/(participants|draw|links) \{[^}]*\}/g;
  assert.equal(src.match(re)?.length, 3, 'all three meta rules found');
  return src.replace(re, '');
};
await (await startEnv({ ...keysFor(PASSCODE), organizer: organizerKey(DEV_ORGANIZER_CODE), editFirestoreRules: withoutMeta })).cleanup();
const deniedMeta = await member.evaluate(async (g) => {
  const api = await import('./js/backend.js');
  return api.readParticipants(g).then(() => 'read', (e) => e.code);
}, G);
assert.equal(deniedMeta, 'permission-denied', 'the old rules deny the participants doc');
await member.goto(`${BASE}?emulator#/`);
await member.getByRole('button', { name: 'Leave' }).click();
await enterPasscode(member);
await member.getByRole('heading', { name: 'Everyone' }).waitFor();
// The list keeps the previous cards until its reload resolves, so wait for this one by name.
await member.waitForFunction(() => [...document.querySelectorAll('.card-name')].map((n) => n.textContent).join() === 'Nia');
assert.equal(await member.locator('#gate').isHidden(), true);
assert.equal(await member.locator('#me-panel').isHidden(), true);
await shot(member, 'old-rules-list');
await member.evaluate(() => { location.hash = '#/organizer'; });
await member.waitForFunction(() => document.querySelectorAll('#org-people select').length === 1);
await member.locator('#org-people select').selectOption('none');
await member.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await member.getByRole('button', { name: 'Save profile links' }).click();
await orgError(member).getByText('Not saved: the published Firestore rules are older than the profile links. Re-publish them '
  + '(SETUP.md, "After updating the site"), then try again.', { exact: true }).waitFor();
await member.goto(`${BASE}?emulator#/`);
await member.getByRole('button', { name: 'Leave' }).click();
await member.getByLabel('Group passcode').fill(`${PASSCODE}-wrong`);
await member.getByRole('button', { name: 'Enter' }).click();
await member.locator('#gate-error').getByText('That passcode did not work.').waitFor();
await (await startEnv({ ...keysFor(PASSCODE), organizer: organizerKey(DEV_ORGANIZER_CODE) })).cleanup();
step('with rules that have no participant, draw or links rules (published before the draw), the right passcode still opens the list, with no name step, "Save profile links" says the rules are out of date (not a wrong code); a wrong passcode is still refused');

assert.deepEqual(pageErrors, []);
await browser.close();
console.log('e2e-draw: all steps passed');
