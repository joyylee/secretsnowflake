// Organizer screen, name dropdown, reveal, stale draw, re-draw and a two-tab race, against `npm run dev`.
// Re-runnable: it reloads the rules with the dev organizer code and clears the emulator data first.
// E2E_WIDTH / E2E_HEIGHT change the phone viewport.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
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
const seedProfile = (group, id, name, updatedAt) => group.collection('profiles').doc(id)
  .set({ name, allergies: '', color1: '#c56b3d', color2: '#ceab79', photos: [], updatedAt });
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

const orgContext = await browser.newContext(mobile);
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
assert.equal(await drawStatus(org), 'Save the list, then start the draw.');
assert.equal(await org.locator('#org-draw').textContent(), 'Start draw');
step('organizer screen prefills one row per profile name, leaves out the second "Ann" profile, renders names as text');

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
await org.getByRole('button', { name: 'Save participants' }).click();
await orgError(org).getByText(/^Person \d has no name\. Type one or remove the row\.$/).waitFor();
await boRow.fill('Bo');
const cyRow = (await row(org, 'Cy')).locator('input');
await cyRow.fill(' ANN ');
await org.getByRole('button', { name: 'Save participants' }).click();
await orgError(org).getByText('"ANN" is on the list twice. Remove one or make the names different.').waitFor();
await cyRow.fill('Cy');
await org.getByRole('button', { name: 'Save participants' }).click();
await orgError(org).getByText('Enter the organizer code.').waitFor();
await org.getByLabel('Organizer code').fill('not-the-organizer-code');
await org.getByRole('button', { name: 'Save participants' }).click();
await orgError(org).getByText('That organizer code did not work.').waitFor();
assert.equal(await orgError(org).textContent(), 'That organizer code did not work. If you are sure it is right, the published '
  + 'Firestore rules do not accept it: check the organizer hash and re-publish them (SETUP.md steps 7 and 8).');
assert.equal((await meta(org)).participants, null);
step('Save refuses a blank name, a case-insensitive duplicate, a missing code and a wrong code; nothing is stored');

await org.getByLabel('Organizer code').fill(`  ${DEV_ORGANIZER_CODE}  `);
await org.getByRole('button', { name: 'Save participants' }).click();
await orgStatus(org).getByText('Saved.', { exact: true }).waitFor();
let { participants, draw } = await meta(org);
assert.equal(participants.rev, 1);
assert.deepEqual(Object.values(participants.people).sort(), [HOSTILE, 'Ann', 'Bo', 'Cy', 'Di'].sort());
assert.deepEqual(Object.values(participants.profiles).sort(), ['annProf2', 'boProf', 'cyProf', 'hostProf']);
assert.equal(draw, null);
assert.equal(await drawStatus(org), 'Draw not started yet.');
step('right code (spaces trimmed) saves 5 people, one profile each; of the two "Ann" profiles the newest (annProf2) is linked');

await org.getByRole('button', { name: 'Start draw' }).click();
await drawMsg(org).getByText('Draw done. Everyone can now see who they give to.').waitFor();
assert.equal(await orgStatus(org).textContent(), '');
assert.equal(await org.$eval('#draw-status', (n) => n.compareDocumentPosition(document.getElementById('org-save')) & Node.DOCUMENT_POSITION_PRECEDING), 2);
({ participants, draw } = await meta(org));
assert.deepEqual(org.dialogs, []);
assert.equal(draw.rev, 1);
assert.equal(draw.participantsRev, 1);
assert.deepEqual(Object.keys(draw.assignments).sort(), Object.keys(participants.people).sort());
assert.deepEqual(Object.values(draw.assignments).sort(), Object.keys(participants.people).sort());
assert.ok(Object.entries(draw.assignments).every(([g, r]) => g !== r));
assert.equal(await drawStatus(org), 'Draw done for 5 people.');
assert.equal(await org.locator('#org-draw').textContent(), 'Re-draw');
assert.equal(await overflows(org), false);
assert.equal((await org.locator('#view-organizer').textContent()).includes(draw.drawId), false);
await shot(org, 'organizer');
step('Start draw (no warning the first time) stores a derangement of the 5 people for list rev 1; its message has its own line below Save');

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
    assert.equal(await reveal(page).textContent(), `You are the Secret Snowflake for ${receiverName}`);
    assert.equal(await reveal(page).locator('a').getAttribute('href'), `#/p/${profileId}`);
  } else {
    assert.equal(await reveal(page).textContent(), `You are the Secret Snowflake for ${receiverName} (no profile yet)`);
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
step(`choosing "${first}" shows "You are the Secret Snowflake for X" linked to X's profile, and "Edit my profile" opens theirs; a reload keeps the name`);

for (const name of Object.values(participants.people).filter((n) => n !== first)) {
  await member.getByRole('button', { name: 'Leave' }).click();
  await enterPasscode(member);
  await chooseName(member, name);
  await expectReveal(member, name, participants, draw);
  assert.equal(await injected(member), 0);
}
step('every participant sees exactly their stored match; Di (no profile) gets "Add my profile", and whoever drew Di sees "(no profile yet)"');

// Di had no profile when the list was saved and members cannot change the list, so her new profile is found by name.
await member.getByRole('button', { name: 'Leave' }).click();
await enterPasscode(member);
await chooseName(member, 'Di');
await member.getByRole('heading', { name: 'Hi, Di', exact: true }).waitFor();
await member.getByRole('link', { name: 'Add my profile' }).click();
await member.getByRole('heading', { name: 'Add profile' }).waitFor();
assert.equal(await member.getByLabel('Name', { exact: true }).inputValue(), 'Di');
await member.getByRole('button', { name: 'Save profile' }).click();
await member.getByRole('heading', { name: 'Di', exact: true }).waitFor();
const diProfile = decodeURIComponent((await member.evaluate(() => location.hash)).split('/')[2]);
await member.getByRole('link', { name: 'Back to everyone' }).click();
await member.waitForFunction(() => document.getElementById('me-edit').textContent === 'Edit my profile');
assert.equal(await member.locator('#me-edit').getAttribute('href'), `#/edit/${diProfile}`);
await asAdmin((group) => seedProfile(group, 'diOld', 'di', new Date('2020-01-01')));
const diGiver = participants.people[Object.keys(draw.assignments).find((g) => draw.assignments[g] === idOf(participants, 'Di'))];
await member.getByRole('button', { name: 'Leave' }).click();
await enterPasscode(member);
await chooseName(member, diGiver);
await member.getByRole('heading', { name: `Hi, ${diGiver}`, exact: true }).waitFor();
assert.equal(await reveal(member).textContent(), 'You are the Secret Snowflake for Di');
assert.equal(await reveal(member).locator('a').getAttribute('href'), `#/p/${diProfile}`);
await shot(member, 'late-profile');
const diProfiles = await member.evaluate(async (g) => {
  const api = await import('./js/backend.js');
  return (await api.listProfiles(g)).filter((p) => p.name.trim().toLowerCase() === 'di').map((p) => p.id).sort();
}, G);
assert.deepEqual(diProfiles, [diProfile, 'diOld'].sort());
step('a profile Di adds after the draw (name prefilled) links by name: she gets "Edit my profile", her giver\'s reveal links to it, and an older "di" profile loses to the newest');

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

await org.getByLabel('Add a person').fill('Eve');
await org.getByRole('button', { name: 'Add', exact: true }).click();
assert.equal(await drawStatus(org), 'Draw done for 5 people. You have unsaved changes: saving them hides everyone\'s match until you draw again.');
await org.getByRole('button', { name: 'Re-draw' }).click();
await drawError(org).getByText('Save the participant list first.').waitFor();
await org.getByRole('button', { name: 'Save participants' }).click();
await orgStatus(org).getByText('Saved.', { exact: true }).waitFor();
assert.equal(await drawError(org).isHidden(), true);
assert.equal(await drawStatus(org), 'The list changed after the last draw, so nobody sees a match. Draw again.');
({ participants, draw } = await meta(org));
assert.equal(participants.rev, 2);
assert.equal(participants.profiles[idOf(participants, 'Di')], diProfile);
assert.equal(draw.participantsRev, 1);
await member.reload();
await member.getByRole('heading', { name: /^Hi, / }).waitFor();
assert.equal(await reveal(member).textContent(), 'Draw not started yet.');
await shot(member, 'stale');
step('after the list changes (Eve added, rev 2) the old draw is stale: the member sees "Draw not started yet"');

const memberName = (await member.locator('#me-title').textContent()).slice(4);
await (await row(org, memberName)).getByRole('button', { name: /^Remove person/ }).click();
await org.getByRole('button', { name: 'Save participants' }).click();
await orgStatus(org).getByText('Saved.', { exact: true }).waitFor();
await member.reload();
await member.getByRole('heading', { name: 'Who are you?' }).waitFor();
assert.equal(await member.$$eval('#who option', (o, n) => o.some((x) => x.textContent === n), memberName), false);
await chooseName(member, 'Eve');
await member.getByRole('heading', { name: 'Hi, Eve', exact: true }).waitFor();
assert.equal(await reveal(member).textContent(), 'Draw not started yet.');
step(`removing ${memberName} from the list sends that member back to the name step on reload`);

await org.getByLabel('Organizer code').fill('');
await org.getByRole('button', { name: 'Re-draw' }).click();
await drawError(org).getByText('Enter the organizer code.').waitFor();
assert.equal(await orgError(org).isHidden(), true);
assert.equal(org.dialogs.length, 0);
await org.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
org.answer = false;
await org.getByRole('button', { name: 'Re-draw' }).click();
assert.equal(org.dialogs.length, 1);
assert.match(org.dialogs[0], /replaces everyone's match/);
assert.equal((await meta(org)).draw.rev, 1);
org.answer = true;
await org.getByRole('button', { name: 'Re-draw' }).click();
await drawMsg(org).getByText('Draw done. Everyone can now see who they give to.').waitFor();
assert.equal(org.dialogs.length, 2);
({ participants, draw } = await meta(org));
assert.equal(draw.rev, 2);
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
await tabB.goto(`${BASE}?emulator#/organizer`);
await enterPasscode(tabB);
await tabB.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
await tabB.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabA.goto(`${BASE}?emulator#/organizer`);
await tabA.waitForFunction(() => document.querySelectorAll('#org-people input').length > 0);
await tabA.getByLabel('Organizer code').fill(DEV_ORGANIZER_CODE);
await tabB.getByLabel('Add a person').fill('Fay');
await tabB.getByRole('button', { name: 'Add', exact: true }).click();
await tabB.getByRole('button', { name: 'Save participants' }).click();
await orgStatus(tabB).getByText('Saved.', { exact: true }).waitFor();
await tabA.getByLabel('Add a person').fill('Gus');
await tabA.getByRole('button', { name: 'Add', exact: true }).click();
await tabA.getByRole('button', { name: 'Save participants' }).click();
await orgStatus(tabA).getByText('Saved. Someone else saved the list in the meantime (another tab or device); this save replaced theirs.').waitFor();
({ participants } = await meta(tabA));
assert.ok(Object.values(participants.people).includes('Gus'));
assert.ok(!Object.values(participants.people).includes('Fay'));
step('a stale tab saving after another tab is not refused: it replaces the other save and says so');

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
  await Promise.all([tabA, tabB].map((t) => t.getByRole('button', { name: 'Save participants' }).click()));
  const messages = await Promise.all([tabA, tabB].map(settledMessage));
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

const DRAW_NOTE = 'Ann is in the draw; their Secret Snowflake will see "no profile yet" until they add a new one.';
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
assert.equal(await askDelete(member, 'Ann', false), `Delete Ann's profile and photos? This cannot be undone.\n\n${DRAW_NOTE}`);
assert.equal(await member.getByRole('heading', { name: 'Edit Ann', exact: true }).count(), 1);
assert.equal(await askDelete(member, 'Zed', false), 'Delete Zed\'s profile and photos? This cannot be undone.');
step('deleting a drawn person\'s profile warns that their Secret Snowflake will see "no profile yet"; a profile nobody drew gets no warning');

const before21 = await meta(member);
assert.equal(await askDelete(member, 'Ann', true), `Delete Ann's profile and photos? This cannot be undone.\n\n${DRAW_NOTE}`);
await member.getByRole('heading', { name: 'Hi, Bea', exact: true }).waitFor();
await member.waitForFunction(() => ![...document.querySelectorAll('.card-name')].some((n) => n.textContent === 'Ann'));
assert.deepEqual(await meta(member), before21);
await signIn(member, 'Cy');
assert.equal(await reveal(member).textContent(), 'You are the Secret Snowflake for Ann (no profile yet)');
await shot21(member, 'reveal-no-profile');
await signIn(member, 'Ann');
assert.deepEqual(await myProfileLink(member), ['Add my profile', '#/new/me']);
await shot21(member, 'my-profile-cleared');
await member.getByRole('link', { name: 'Organizer' }).click();
await member.waitForFunction(() => document.querySelectorAll('#org-people input').length === 4);
assert.equal(await (await row(member, 'Ann')).locator('.hint').textContent(), 'No profile yet');
step('after the delete the list and draw docs are unchanged; Cy sees "Ann (no profile yet)", Ann gets "Add my profile", and the organizer screen shows Ann without a profile');

assert.deepEqual(pageErrors, []);
await browser.close();
console.log('e2e-draw: all steps passed');
