import { hasWebCrypto, keysFor, savedKeys, saveKeys, forgetKeys } from './passcode.js';
import { bindColorPair, normalizeHex } from './color.js';
import { resizeToJpeg } from './image.js';
import { pixelIcon } from './icons.js';
import {
  isRoomId, newRoomId, roomKeysFor, roomPhotoPath, ROOM_DAYS, ROOM_NAME_MAX, PROFILES_PER_ROOM,
  passcodeProblem, organizerCodeProblem, attendeeNames, ORGANIZER_WORDS,
} from './rooms.js';
import { suggestWords } from './words.js';
import { swapAssignments } from './draw.js';
import { PROFILE_ID, sameName, newestFirst, profileNamed, profileSources as sourcesOf } from './profiles.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const WRONG_PASSCODE = 'That passcode did not work. Check it with your organizer and try again.';
const PHOTOS_BLOCKED = 'Photos are blocked: the passcode works, but the Storage rules do not accept it. '
  + 'Ask your organizer to check the photos hash in the Storage rules (SETUP.md step 8).';
const SAVE_REFUSED = 'Saving was refused: the passcode works, but the Firestore rules rejected this profile. '
  + 'If you filled in "Anything else?", try saving without it and ask your organizer to re-publish the Firestore rules '
  + '(SETUP.md, "After updating the site"). If it has photos, ask your organizer to check that the photos hash is the '
  + 'same in both rules files (SETUP.md step 8).';
const INSECURE_PAGE = 'This page must be opened over https (or http://127.0.0.1 when testing). '
  + 'Your browser blocks the passcode check on plain http.';
// The rules refuse a write for a wrong code and also when the published rules are out of date or carry another hash.
const WRONG_ORGANIZER_CODE = 'That organizer code did not work. If you are sure it is right, the published Firestore rules '
  + 'do not accept it: check the organizer hash and re-publish them (SETUP.md steps 7 and 8).';
const ORGANIZER_RACE = 'Not saved: someone else (another tab or device) saved at the same moment. '
  + 'Reload this page to see the latest, then try again.';
const DELETE_REFUSED = 'Not deleted: the passcode works, but the Firestore rules on the server do not allow deleting yet. '
  + 'Ask your organizer to re-publish the Firestore rules (SETUP.md, "After updating the site"). Nothing was changed.';
const ROOM_WRONG_PASSCODE = 'That passcode did not work for this room. Check the passcode, and that you opened the '
  + 'whole link, with whoever shared them.';
const ROOM_BROKEN_LINK = 'This room link is incomplete. Ask whoever shared it to send the whole link again.';
const ROOM_PHOTOS_BLOCKED = 'Photos are blocked: the server refused this room\'s photos. Reload the page; if it keeps '
  + 'happening, tell whoever runs this site (SETUP.md "Rooms", step 3).';
const ROOM_SAVE_REFUSED = 'Saving was refused by the server. Reload the page and try again.';
const ROOM_DELETE_REFUSED = 'Not deleted: the server refused it. Reload the page and try again. Nothing was changed.';
const LINKS_RULES_OLD = 'Not saved: the published Firestore rules are older than the profile links. Re-publish them '
  + '(SETUP.md, "After updating the site"), then try again.';
const ROOM_LINKS_RULES_OLD = 'Not saved: the room rules on the server are older than the profile links. Tell whoever runs '
  + 'this site to re-publish firestore-rooms.rules (SETUP.md "Rooms", step 2).';
const ROOM_WRONG_ORGANIZER_CODE = 'That organizer code did not work. Use the organizer\'s code chosen when this room was started.';
const ROOM_FULL = `This room already has ${PROFILES_PER_ROOM} profiles, the most a room can hold (deleted ones still count).`;
const ROOMS_CAP = 'Lots of rooms were started today. Try again tomorrow.';
const ROOMS_OFF = 'Could not start a room: the server refused it. If you run this site, follow "Rooms" in SETUP.md first.';
const REDRAW_WARNING = 'Re-draw? This replaces everyone\'s match, including matches people have already seen.';
const LIST_CHANGE_WARNING = 'Changing the list re-draws everyone\'s match. Continue?';
const DRAW_DONE = 'Draw done. Everyone can now see who they give to.';
const DRAW_NOT_RUN = 'The list is saved, but the draw did not run, so nobody sees a match yet.';
const SWAP_NOT_RUN = 'The list is saved, but the swap did not finish, so nobody sees a match yet.';
// After a reload only the new person's name is known: the draw stores ids, and the list no longer has the old one.
const swapQuestion = ({ oldName, newName }) => (oldName
  ? `${newName} takes ${oldName}'s place. Whoever had ${oldName} now has ${newName}, and ${newName} gets the person `
    + `${oldName} had. Nobody else's match changes.`
  : `${newName} takes the place of the person removed from the list. Whoever had them now has ${newName}, and `
    + `${newName} gets the person they had. Nobody else's match changes.`);
const swapDone = ({ oldName, newName }) => `${newName} took ${oldName ? `${oldName}'s` : 'the removed person\'s'} `
  + 'place. Nobody else\'s match changed.';
const STALE_SWAP = {
  'swap/draw-changed': 'Not swapped: someone else changed the draw. Reload to see the current matches.',
  'swap/list-changed': 'Not swapped: someone else (another tab or device) changed the list. Reload to see the current '
    + 'list and matches.',
};
const NEEDS_RELOAD = 'Someone else (another tab or device) changed the list or the draw. Reload this page to see the '
  + 'latest.';
const ROOM_LIST_MISSING = 'The room was started, but the list of names was not saved and the draw did not run. '
  + 'Tap "Run the draw" to try again.';
const ROOM_DRAW_MISSING = 'The room was started and the names were saved, but the draw did not run, so nobody sees a '
  + 'match yet. Tap "Run the draw" to try again.';
const views = ['view-who', 'view-list', 'view-profile', 'view-edit', 'view-organizer', 'view-create', 'view-created'];
// "This is me": a participant id, chosen on the honor system (anyone can pick any name).
const ME_KEY = 'snowflake.me';

const params = new URLSearchParams(location.search);
// ?r= opens a room; without it this is the group, as before. The name is only a label carried in the link.
const inRoom = params.has('r');
const roomId = params.get('r');
const roomName = (params.get('name') ?? '').trim().slice(0, ROOM_NAME_MAX);
const keySlot = inRoom ? roomId : undefined;
const brokenLink = inRoom && !isRoomId(roomId);
const text = inRoom
  ? { wrongPasscode: ROOM_WRONG_PASSCODE, photosBlocked: ROOM_PHOTOS_BLOCKED, saveRefused: ROOM_SAVE_REFUSED,
    deleteRefused: ROOM_DELETE_REFUSED, wrongOrganizer: ROOM_WRONG_ORGANIZER_CODE, linksRulesOld: ROOM_LINKS_RULES_OLD }
  : { wrongPasscode: WRONG_PASSCODE, photosBlocked: PHOTOS_BLOCKED, saveRefused: SAVE_REFUSED,
    deleteRefused: DELETE_REFUSED, wrongOrganizer: WRONG_ORGANIZER_CODE, linksRulesOld: LINKS_RULES_OLD };
// A room remembers who you are on this browser until Leave (UI convenience only, README "Security model");
// the group remembers it for the tab only.
const [meStorage, meKey] = inRoom ? [localStorage, `${ME_KEY}.${roomId}`] : [sessionStorage, ME_KEY];
const formatDate = (ts) => ts.toDate().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const roomClosed = (ts) => `This room closed on ${formatDate(ts)}. Rooms close ${ROOM_DAYS} days after they start.`;
// Matches --ink in css/styles.css.
const ICON_OUTLINE = '#3a2320';

let keys = null;
let api = null;
let store = null;
// The participants doc, or null while the organizer has not saved a list (then nobody picks a name).
let roster = null;
// The organizer's hand links (participant id -> profile id or 'none'), from meta/links; {} while there are none.
let handLinks = {};
let me = meStorage.getItem(meKey);
const needsName = () => Boolean(roster) && !Object.hasOwn(roster.people, me ?? '');

function showGate(message) {
  keys = null;
  store = null;
  roster = null;
  me = null;
  if (!inRoom) sessionStorage.removeItem(ME_KEY);
  $('org-code').value = '';
  showNotice('');
  $('gate').hidden = false;
  $('session').hidden = true;
  views.forEach((v) => { $(v).hidden = true; });
  $('gate-error').hidden = !message;
  $('gate-error').textContent = message || '';
  $('passcode').value = '';
  $('passcode').focus();
}

function showView(id) {
  $('gate').hidden = true;
  $('session').hidden = !keys;
  views.forEach((v) => { $(v).hidden = v !== id; });
}

function showNotice(message) {
  $('notice').hidden = !message;
  $('notice').textContent = message || '';
}

function handleError(err, fallback) {
  if (api?.isFirestoreDenied(err)) {
    forgetKeys(keySlot);
    showGate(text.wrongPasscode);
    return null;
  }
  // Firestore already accepted the passcode, so a Storage denial means the two rules files disagree.
  if (api?.isStorageDenied(err)) return text.photosBlocked;
  console.error(err);
  return fallback;
}

const showPhotoError = (err) => {
  const msg = handleError(err);
  if (msg) showNotice(msg);
};

// Rules published before the draw existed deny the participants and draw docs. The profiles read alone decides
// whether the passcode works, so a denied read of those two means "no list yet", not a wrong passcode.
const unlessDenied = (read) => read.catch((err) => {
  if (api.isFirestoreDenied(err)) return null;
  throw err;
});

// Rules published before the hand links deny reading them, while the passcode still opens the profiles.
const linksDenied = (read) => read.then(() => false, (err) => api.isFirestoreDenied(err));

// The calls the views make, so they work the same for the group and for a room.
const groupStore = (k) => ({
  listProfiles: () => api.listProfiles(k.group),
  getProfile: (id) => api.getProfile(k.group, id),
  readParticipants: () => unlessDenied(api.readParticipants(k.group)),
  readDraw: () => unlessDenied(api.readDraw(k.group)),
  readLinks: () => unlessDenied(api.readLinks(k.group)),
  linksRulesMissing: () => linksDenied(api.readLinks(k.group)),
  writeParticipants: (code, list, swapBase) => api.writeParticipants(k.group, code, list, swapBase),
  writeDraw: (code, swap) => api.writeDraw(k.group, code, swap),
  writeLinks: (code, links) => api.writeLinks(k.group, code, links),
  deleteProfile: (id) => api.deleteProfile(k.group, id),
  newProfileId: () => api.newProfileId(k.group),
  // One profile per person: whoever picked their name saves it under an id made from theirs, so a second "Add"
  // lands on the same doc.
  ownProfileId: (pid) => (PROFILE_ID.test(`p${pid}`) ? `p${pid}` : null),
  photoPaths: (id, count) => Array.from({ length: count }, () => api.newPhotoPath(k.photos, id)),
  saveProfile: (id, fields) => api.saveProfile(k.group, id, fields),
});

const roomSlotOf = (path) => path.match(/\/([0-2])\.jpg$/)?.[1];

const roomStore = (room) => ({
  listProfiles: () => api.listRoomProfiles(room),
  getProfile: (id) => api.getRoomProfile(room, id),
  readParticipants: () => unlessDenied(api.readRoomParticipants(room)),
  readDraw: () => unlessDenied(api.readRoomDraw(room)),
  readLinks: () => unlessDenied(api.readRoomLinks(room)),
  linksRulesMissing: () => linksDenied(api.readRoomLinks(room)),
  writeParticipants: (code, list, swapBase) => api.writeRoomParticipants(room, code, list, swapBase),
  writeDraw: (code, swap) => api.writeRoomDraw(room, code, swap),
  writeLinks: (code, links) => api.writeRoomLinks(room, code, links),
  deleteProfile: (id) => api.deleteRoomProfile(room, id),
  // Room profile ids come from the room's counter, so a new profile gets its id from createProfile.
  newProfileId: () => null,
  ownProfileId: () => null,
  async createProfile(fields) {
    // One profile per person: a profile this person tagged in the meantime (another tab) is updated instead.
    if (fields.participant) {
      const mine = (await api.listRoomProfiles(room)).filter((p) => p.participant === fields.participant).sort(newestFirst)[0];
      if (mine) return mine.id;
    }
    const fresh = await api.getRoom(room);
    if (fresh && fresh.n >= PROFILES_PER_ROOM) throw Object.assign(new Error('room full'), { code: 'rooms/full' });
    return api.createRoomProfile(room, fields);
  },
  // Fixed slots 0-2 (storage.rules): empty ones first, the slots of photos removed in this edit last.
  photoPaths(id, count, kept, removed) {
    const used = new Set(kept.map(roomSlotOf));
    const freed = new Set(removed.map(roomSlotOf));
    return ['0', '1', '2'].filter((slot) => !used.has(slot)).sort((a, b) => freed.has(a) - freed.has(b))
      .slice(0, count).map((slot) => roomPhotoPath(room.photos, id, slot));
  },
  saveProfile: (id, fields) => api.saveRoomProfile(room, id, fields),
});

async function loadAll() {
  const all = await Promise.all([store.listProfiles(), store.readParticipants(), store.readDraw(), store.readLinks()]);
  handLinks = all[3]?.links ?? {};
  return all;
}

async function enter(k) {
  api ??= await import('./backend.js');
  let opened = k;
  let s;
  let participants;
  try {
    if (inRoom) {
      opened = await api.getRoom(k);
      if (!opened || opened.expired) {
        forgetKeys(keySlot);
        showGate(opened ? roomClosed(opened.expireAt) : text.wrongPasscode);
        return;
      }
    }
    s = inRoom ? roomStore(opened) : groupStore(k);
    [, participants] = await Promise.all([s.listProfiles(), s.readParticipants()]);
  } catch (err) {
    const msg = handleError(err, 'Could not reach the server. Check your connection and try again.');
    if (msg) showGate(msg);
    return;
  }
  roster = participants;
  keys = opened;
  store = s;
  me = meStorage.getItem(meKey);
  saveKeys(inRoom ? { r: k.r, group: k.group, photos: k.photos } : k);
  route();
}

$('gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const passcode = $('passcode').value.trim();
  if (brokenLink) {
    showGate(ROOM_BROKEN_LINK);
    return;
  }
  if (!passcode) {
    showGate('Please enter the passcode.');
    return;
  }
  if (!hasWebCrypto()) {
    showGate(INSECURE_PAGE);
    return;
  }
  const button = e.submitter;
  if (button) button.disabled = true;
  try {
    await enter(await (inRoom ? roomKeysFor(roomId, passcode) : keysFor(passcode)));
  } finally {
    if (button) button.disabled = false;
  }
});

$('leave').addEventListener('click', () => {
  forgetKeys(keySlot);
  if (inRoom) meStorage.removeItem(meKey);
  history.replaceState(null, '', location.pathname + location.search);
  showGate('');
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const SPARKLE = 'M12 0c.9 7.6 3.6 10.6 12 12-8.4 1.4-11.1 4.4-12 12-.9-7.6-3.6-10.6-12-12 8.4-1.4 11.1-4.4 12-12z';

function star(hex, className) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `star ${className}`);
  svg.setAttribute('viewBox', '-3 -3 30 30');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', SPARKLE);
  path.setAttribute('fill', hex);
  svg.append(path);
  return svg;
}

function swatch(hex) {
  return el('span', { className: 'swatch-item' },
    star(hex, 'swatch'),
    el('span', { className: 'swatch-label', textContent: hex }));
}

function photoImg(path, alt, className) {
  const img = el('img', { alt, className, loading: 'lazy', decoding: 'async' });
  api.photoUrl(path).then((url) => { img.src = url; }).catch(showPhotoError);
  return img;
}

const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
// The current list and hand links by default (js/profiles.js has the rules).
const profileSources = (profiles, list = roster, links = handLinks) => sourcesOf(profiles, list, links, store.ownProfileId);
const profileResolver = (profiles) => profileSources(profiles).resolve;
// The profile a listed person opens as theirs: with "None" (no hand-linked profile shown) still their automatic one.
const profileOf = (sources, pid) => sources.resolve(pid) ?? sources.auto(pid);

function renderWho() {
  showView('view-who');
  const people = Object.entries(roster.people).sort(([, a], [, b]) => byName(a, b));
  $('who').replaceChildren(
    el('option', { value: '', textContent: 'Choose your name' }),
    ...people.map(([id, name]) => el('option', { value: id, textContent: name })),
  );
  $('who-error').hidden = true;
}

$('who-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!$('who').value) {
    $('who-error').textContent = 'Please choose your name.';
    $('who-error').hidden = false;
    return;
  }
  me = $('who').value;
  meStorage.setItem(meKey, me);
  route();
});

// A draw counts only for the list it was made from; after the list changes nobody sees a match until a re-draw.
const currentDraw = (draw) => (roster && draw?.participantsRev === roster.rev ? draw : null);

// Returns my profile id, if I have one.
function renderMe(draw, profiles) {
  $('me-panel').hidden = !roster;
  if (!roster) return undefined;
  const profileOf = profileResolver(profiles);
  $('me-title').textContent = `Hi, ${roster.people[me]}`;
  const receiver = currentDraw(draw)?.assignments[me];
  const profileId = receiver && profileOf(receiver);
  if (!receiver) $('me-reveal').textContent = 'Draw not started yet.';
  else if (profileId) {
    $('me-reveal').replaceChildren('Your Secret Snowflake is ',
      el('a', { href: `#/p/${encodeURIComponent(profileId)}`, textContent: roster.people[receiver] }));
  } else {
    $('me-reveal').replaceChildren('Your Secret Snowflake is ',
      el('b', { textContent: roster.people[receiver] }), '. They haven\'t made a profile yet.');
  }
  const mine = profileOf(me);
  $('me-edit').href = mine ? `#/edit/${encodeURIComponent(mine)}` : '#/new/me';
  $('me-edit').textContent = mine ? 'Edit my profile' : 'Add my profile';
  return mine;
}

async function renderList() {
  showView('view-list');
  const status = $('list-status');
  const cards = $('cards');
  status.textContent = 'Loading…';
  let profiles;
  let draw;
  try {
    [profiles, roster, draw] = await loadAll();
  } catch (err) {
    const msg = handleError(err, 'Could not load profiles. Reload the page to try again.');
    if (msg) status.textContent = msg;
    return;
  }
  if (needsName()) { renderWho(); return; }
  const mine = renderMe(draw, profiles);
  $('room-info').textContent = inRoom ? `${roomName ? `${roomName}. ` : ''}This room closes on ${formatDate(keys.expireAt)}.` : '';
  // Once a name is picked, "Add profile" makes that person's one profile, and goes away when they have it.
  $('list-add').hidden = Boolean(roster) && (inRoom || Boolean(mine));
  $('list-add').href = roster ? '#/new/me' : '#/new';
  cards.replaceChildren(...profiles.map((p) => {
    const avatar = p.photos?.length
      ? photoImg(p.photos[0], '', 'avatar')
      : el('span', { className: 'avatar avatar-empty', style: `--c1:${p.color1};--c2:${p.color2}` });
    const colors = el('span', { className: 'dots' }, star(p.color1, 'dot'), star(p.color2, 'dot'),
      el('span', { className: 'visually-hidden', textContent: `Favorite colors ${p.color1} and ${p.color2}` }));
    return el('li', {},
      el('a', { className: 'card', href: `#/p/${encodeURIComponent(p.id)}` },
        el('span', { className: 'card-name' }, pixelIcon(p.id, p.color1, { outline: ICON_OUTLINE }), p.name),
        colors,
        el('span', { className: 'card-sub' },
          el('span', { className: 'card-label', textContent: 'Allergies & dietary restrictions: ' }),
          p.allergies || 'None listed'),
        p.notes ? el('span', { className: 'card-notes' }, el('b', { textContent: 'Info:' }), ' ', p.notes) : '',
        avatar));
  }));
  status.textContent = profiles.length ? '' : 'No profiles yet. Be the first to add yours!';
}

let gallery = { paths: [], index: 0, name: '' };

function openLightbox(index) {
  gallery.index = (index + gallery.paths.length) % gallery.paths.length;
  const img = $('lightbox-img');
  img.removeAttribute('src');
  img.alt = `Photo ${gallery.index + 1} of ${gallery.paths.length} of ${gallery.name}`;
  api.photoUrl(gallery.paths[gallery.index]).then((url) => { img.src = url; }).catch(showPhotoError);
  const single = gallery.paths.length < 2;
  $('lightbox-prev').hidden = single;
  $('lightbox-next').hidden = single;
  if (!$('lightbox').open) $('lightbox').showModal();
}

$('lightbox-close').addEventListener('click', () => $('lightbox').close());
$('lightbox-prev').addEventListener('click', () => openLightbox(gallery.index - 1));
$('lightbox-next').addEventListener('click', () => openLightbox(gallery.index + 1));
$('lightbox').addEventListener('click', (e) => { if (e.target === $('lightbox')) $('lightbox').close(); });

async function loadProfile(id) {
  try {
    return await store.getProfile(id);
  } catch (err) {
    handleError(err);
    return undefined;
  }
}

// The profile that counts as mine under the current list: the resolved one, else one I made or tagged myself (also
// when the organizer set my link to None, so I still edit that one instead of making a second).
async function myProfile() {
  let profiles;
  [profiles, roster] = await loadAll();
  if (!roster || !Object.hasOwn(roster.people, me ?? '')) return undefined;
  return profileOf(profileSources(profiles), me);
}

// With a list of names, only your own profile shows its edit button. A convenience, not a lock: the rules let anyone
// with the passcode edit any profile (README "Security model").
async function editableHere(id) {
  if (!roster) return true;
  try {
    return (await myProfile()) === id;
  } catch (err) {
    handleError(err);
    return false;
  }
}

async function renderProfile(id) {
  const p = await loadProfile(id);
  if (p === undefined) return;
  if (!p) { location.replace('#/'); return; }
  const editable = await editableHere(p.id);
  showView('view-profile');
  $('profile-edit').hidden = !editable;
  $('profile-name').replaceChildren(pixelIcon(p.id, p.color1, { outline: ICON_OUTLINE }), p.name);
  $('profile-colors').replaceChildren(swatch(p.color1), swatch(p.color2));
  $('profile-allergies').textContent = p.allergies || 'None listed';
  $('profile-notes').textContent = p.notes || '';
  document.querySelectorAll('.notes-row').forEach((n) => { n.hidden = !p.notes; });
  $('profile-edit').href = `#/edit/${encodeURIComponent(p.id)}`;
  gallery = { paths: p.photos || [], index: 0, name: p.name };
  $('profile-nophotos').hidden = gallery.paths.length > 0;
  $('gallery').replaceChildren(...gallery.paths.map((path, i) => el('li', {},
    el('button', { type: 'button', className: 'thumb-btn', onclick: () => openLightbox(i) },
      photoImg(path, `Enlarge photo ${i + 1} of ${p.name}`, 'thumb')))));
}

const color1 = bindColorPair($('f-color1-pick'), $('f-color1-hex'), $('f-color1-err'));
const color2 = bindColorPair($('f-color2-pick'), $('f-color2-hex'), $('f-color2-err'));

let editing = null;

const addPhotos = document.querySelector('label[for="f-photos"]');
const photoLimit = el('p', { id: 'photo-limit', className: 'msg muted', hidden: true });
addPhotos.after(photoLimit);
const photoCount = () => editing.kept.length + editing.pending.length;
// Profiles saved under the old 12-photo limit can still hold more; the owner trims them before saving.
const overLimit = (count) => `This profile has ${count} photos, more than the ${api.MAX_PHOTOS} now allowed. `
  + `Remove ${count - api.MAX_PHOTOS} to save it.`;
const overLimitRefused = (count) => `Not saved: up to ${api.MAX_PHOTOS} photos per profile. `
  + `Remove ${count - api.MAX_PHOTOS} first.`;

function renderThumbs() {
  const items = [
    ...editing.kept.map((path, i) => ({ node: photoImg(path, `Photo ${i + 1}`, 'thumb'), remove: () => {
      editing.removed.push(path);
      editing.kept.splice(i, 1);
    } })),
    ...editing.pending.map((p, i) => ({ node: el('img', { src: p.preview, alt: `New photo ${i + 1}`, className: 'thumb' }), remove: () => {
      URL.revokeObjectURL(p.preview);
      editing.pending.splice(i, 1);
    } })),
  ];
  $('edit-photos').replaceChildren(...items.map(({ node, remove }, i) => el('li', {},
    node,
    el('button', {
      type: 'button',
      className: 'btn btn-danger btn-small',
      textContent: 'Remove',
      ariaLabel: `Remove photo ${i + 1}`,
      onclick: () => { remove(); renderThumbs(); },
    }))));
  const count = photoCount();
  const full = count >= api.MAX_PHOTOS;
  $('f-photos').disabled = full;
  addPhotos.hidden = full;
  photoLimit.hidden = !full;
  photoLimit.textContent = count > api.MAX_PHOTOS ? overLimit(count) : `Up to ${api.MAX_PHOTOS} photos. Remove one to add another.`;
}

// A denied write while reads still pass is a rules validation failure (refused), not a wrong passcode. Only a denied
// re-read means the passcode; a re-read that fails for another reason (offline) keeps the user on the form.
async function deniedWriteMessage(err, refused, fallback) {
  if (!api.isFirestoreDenied(err)) return handleError(err, fallback);
  try {
    await store.listProfiles();
    return refused;
  } catch (recheckErr) {
    return api.isFirestoreDenied(recheckErr) ? handleError(recheckErr) : fallback;
  }
}

function setMessage(prefix, status, error) {
  // The newest diagnosis replaces an older page notice, so two contradicting causes never show at once.
  if (error) showNotice('');
  $(`${prefix}-status`).textContent = status || '';
  $(`${prefix}-error`).hidden = !error;
  $(`${prefix}-error`).textContent = error || '';
}
const setEditMessage = (status, error) => setMessage('edit', status, error);

// "Add my profile" (#/new/me): my one profile if I have it, else a new one under my own id, prefilled with my name.
async function renderMine() {
  let mine;
  try {
    mine = await myProfile();
  } catch (err) {
    const msg = handleError(err, 'Could not load profiles. Reload the page to try again.');
    if (msg) showNotice(msg);
    return;
  }
  if (!roster) { renderEdit(null); return; }
  if (needsName()) { renderWho(); return; }
  renderEdit(mine ?? null, roster.people[me], true);
}

// forMe: the person who picked their name is saving their own profile, so it is tagged with their participant id.
async function renderEdit(id, newName = '', forMe = false) {
  const existing = id ? await loadProfile(id) : null;
  if (existing === undefined) return;
  if (id && !existing) { location.replace('#/'); return; }
  let mine = forMe;
  if (existing && !mine && roster) {
    let own;
    try {
      own = await myProfile();
    } catch (err) {
      const msg = handleError(err, 'Could not load profiles. Reload the page to try again.');
      if (msg) showNotice(msg);
      return;
    }
    // Someone else's edit screen (a typed #/edit/<id>) is hidden like its edit button: the same convenience, not a lock.
    if (own !== existing.id) { location.replace(own ? `#/p/${encodeURIComponent(own)}` : '#/'); return; }
    mine = true;
  }
  editing?.pending.forEach((p) => URL.revokeObjectURL(p.preview));
  editing = {
    id: existing?.id ?? ((mine && store.ownProfileId(me)) || store.newProfileId()),
    isNew: !existing,
    name: existing?.name,
    participant: mine ? me : existing?.participant,
    kept: [...(existing?.photos ?? [])],
    removed: [],
    pending: [],
  };
  showView('view-edit');
  $('edit-title').textContent = existing ? `Edit ${existing.name}` : 'Add profile';
  $('edit-cancel').href = existing ? `#/p/${encodeURIComponent(existing.id)}` : '#/';
  $('f-name').value = existing?.name ?? newName;
  $('f-allergies').value = existing?.allergies ?? '';
  $('f-notes').value = existing?.notes ?? '';
  color1.set(existing?.color1 ?? '#c56b3d');
  color2.set(existing?.color2 ?? '#ceab79');
  $('edit-intro').hidden = Boolean(existing);
  $('edit-delete').hidden = !existing;
  setEditMessage('', '');
  renderThumbs();
}

$('f-photos').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const room = api.MAX_PHOTOS - photoCount();
  const accepted = files.slice(0, Math.max(0, room));
  let extra = files.length - accepted.length;
  const skipped = [];
  for (const [i, file] of accepted.entries()) {
    setEditMessage(`Preparing photo ${i + 1} of ${accepted.length}…`, '');
    try {
      const { blob } = await resizeToJpeg(file);
      // A second pick made while this one was resizing may have filled the slots in the meantime.
      if (photoCount() >= api.MAX_PHOTOS) { extra += 1; continue; }
      editing.pending.push({ blob, preview: URL.createObjectURL(blob) });
    } catch (err) {
      console.error(err);
      skipped.push(file.name);
    }
  }
  renderThumbs();
  const problems = [];
  if (extra) problems.push(`Up to ${api.MAX_PHOTOS} photos per profile: ${extra} extra ${extra === 1 ? 'photo was' : 'photos were'} skipped.`);
  if (skipped.length) problems.push(`Could not read: ${skipped.join(', ')}. Try a JPEG or a screenshot of the photo instead.`);
  setEditMessage('', problems.join(' '));
});

$('edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('f-name').value.trim();
  const allergies = $('f-allergies').value.trim();
  const notes = $('f-notes').value.trim();
  const c1 = normalizeHex($('f-color1-hex').value);
  const c2 = normalizeHex($('f-color2-hex').value);
  if (!name) { setEditMessage('', 'Please enter a name.'); $('f-name').focus(); return; }
  if (!c1 || !c2) {
    setEditMessage('', `Color ${c1 ? 2 : 1} is not a valid hex color. Use 6 hex digits, like #1a7f5a, or pick one with the color button.`);
    (c1 ? $('f-color2-hex') : $('f-color1-hex')).focus();
    return;
  }
  if (photoCount() > api.MAX_PHOTOS) { setEditMessage('', overLimitRefused(photoCount())); return; }

  const save = $('edit-save');
  save.disabled = true;
  const { kept, removed, pending } = editing;
  let { id } = editing;
  const fields = { name, allergies, notes, color1: c1, color2: c2, participant: editing.participant };
  const uploaded = [];
  try {
    if (!id) {
      setEditMessage('Saving…', '');
      id = await store.createProfile(fields);
      // It now exists without photos, so a retry after a failed upload updates it instead of adding another.
      editing.id = id;
    }
    const paths = store.photoPaths(id, pending.length, kept, removed);
    for (const [i, p] of pending.entries()) {
      setEditMessage(`Uploading photo ${i + 1} of ${pending.length}…`, '');
      await api.uploadPhoto(paths[i], p.blob);
      uploaded.push(paths[i]);
    }
    setEditMessage('Saving…', '');
    await store.saveProfile(id, { ...fields, photos: [...kept, ...uploaded] });
  } catch (err) {
    // A room upload can reuse the slot of a removed photo, which the saved profile still lists, so that one stays.
    await Promise.allSettled(uploaded.filter((path) => !removed.includes(path)).map((path) => api.deletePhoto(path)));
    const msg = err?.code === 'rooms/full' ? ROOM_FULL
      : await deniedWriteMessage(err, text.saveRefused, 'Saving failed. Check your connection and try again.');
    if (msg) setEditMessage('', msg);
    save.disabled = false;
    return;
  }
  await Promise.allSettled(removed.filter((path) => !uploaded.includes(path)).map((path) => api.deletePhoto(path)));
  pending.forEach((p) => URL.revokeObjectURL(p.preview));
  editing.pending = [];
  save.disabled = false;
  location.hash = `#/p/${encodeURIComponent(id)}`;
});

// Members cannot change the list or the draw, so deleting a drawn person's profile only changes what their giver sees.
async function drawWarning(id) {
  let profiles;
  let draw;
  [profiles, roster, draw] = await loadAll();
  if (!currentDraw(draw)) return '';
  const before = profileResolver(profiles);
  const after = profileResolver(profiles.filter((p) => p.id !== id));
  return Object.keys(roster.people).filter((p) => before(p) && before(p) !== after(p)).map((p) => (after(p)
    ? `${roster.people[p]} is in the draw; their Secret Snowflake will see another of their profiles instead.`
    : `${roster.people[p]} is in the draw; their Secret Snowflake will see "They haven't made a profile yet." until they add a new one.`))
    .join('\n');
}

$('edit-delete').addEventListener('click', async () => {
  const { id, name } = editing;
  const button = $('edit-delete');
  button.disabled = true;
  try {
    const warning = await drawWarning(id);
    const question = `Delete ${name}'s profile and photos? This cannot be undone.`;
    if (!window.confirm(warning ? `${question}\n\n${warning}` : question)) return;
    setEditMessage('Deleting…', '');
    await store.deleteProfile(id);
    location.hash = '#/';
  } catch (err) {
    const msg = await deniedWriteMessage(err, text.deleteRefused, 'Deleting failed. Check your connection and try again.');
    if (msg) {
      await renderEdit(id);
      setEditMessage('', msg);
    }
  } finally {
    button.disabled = false;
  }
});

// Organizer screen. rows: [{ id, profileId, input, pick }], one per person, profileId being the automatic link and pick
// the hand link; saved, draw and links are the stored docs' contents.
let org = null;
const setOrgMessage = (status, error) => setMessage('org', status, error);
const setDrawMessage = (status, error) => setMessage('draw', status, error);

function rowsList() {
  const people = {};
  const profiles = {};
  for (const { id, profileId, input } of org.rows) {
    people[id] = input.value.trim();
    if (profileId) profiles[id] = profileId;
  }
  return { people, profiles };
}
const entriesKey = (map) => JSON.stringify(Object.entries(map).sort());
// Saving re-draws, so only names count as a change to the list. A profile linked since the last save is found by
// name anyway, and is saved with the next list change.
const namesChanged = () => !org.saved || entriesKey(rowsList().people) !== entriesKey(org.saved.people);
const linksChanged = () => !org.saved || entriesKey(rowsList().profiles) !== entriesKey(org.saved.profiles);
const drawIsCurrent = () => Boolean(org.saved) && org.draw?.participantsRev === org.saved.rev;
// Hand links: participant id -> profile id or 'none', for the rows not on "Auto".
const rowsLinks = () => Object.fromEntries(org.rows.filter((r) => r.pick.value).map((r) => [r.id, r.pick.value]));
const handLinksChanged = () => entriesKey(rowsLinks()) !== entriesKey(org.links);
// One person out and one in, with every other name as saved: the current draw can keep everyone else's match.
// Anything else (a rename, two in, a pure addition) goes through "Save list and re-draw".
function pendingSwap() {
  if (org.needsReload || !drawIsCurrent()) return null;
  const { people } = org.saved;
  const added = org.rows.filter((r) => !Object.hasOwn(people, r.id));
  const removed = Object.keys(people).filter((pid) => !org.rows.some((r) => r.id === pid));
  const renamed = org.rows.some((r) => Object.hasOwn(people, r.id) && r.input.value.trim() !== people[r.id]);
  const newName = added[0]?.input.value.trim();
  if (added.length !== 1 || removed.length !== 1 || renamed || !newName) return null;
  return { oldId: removed[0], newId: added[0].id, oldName: people[removed[0]], newName };
}
// A saved list that differs from the stored (out of date) draw by one person out and one in, as after a swap whose draw
// write failed: the swap can still be written from the stored draw, after a reload too.
function finishableSwap() {
  if (org.needsReload || !org.saved || !org.draw || drawIsCurrent() || namesChanged()) return null;
  const { people } = org.saved;
  const drawn = Object.keys(org.draw.assignments);
  const out = drawn.filter((pid) => !Object.hasOwn(people, pid));
  const added = Object.keys(people).filter((pid) => !drawn.includes(pid));
  if (out.length !== 1 || added.length !== 1) return null;
  return { oldId: out[0], newId: added[0], newName: people[added[0]] };
}

function checkedList() {
  for (const [i, { input }] of org.rows.entries()) {
    const name = input.value.trim();
    if (!name) return { error: `Person ${i + 1} has no name. Type one or remove the row.`, input };
    if (org.rows.slice(0, i).some((r) => sameName(r.input.value, name))) {
      return { error: `"${name}" is on the list twice. Remove one or make the names different.`, input };
    }
  }
  if (org.rows.length < 2) return { error: 'Add at least 2 people.' };
  if (org.rows.length > 30) return { error: 'The list can hold up to 30 people.' };
  return { list: rowsList() };
}

function relabelRows() {
  org.rows.forEach(({ input, remove, pick }, i) => {
    input.ariaLabel = `Person ${i + 1} name`;
    remove.ariaLabel = `Remove person ${i + 1}`;
    pick.ariaLabel = `Person ${i + 1} profile`;
  });
}

// Profiles by name for the "Profile" dropdowns; a name used twice gets its last update date to tell them apart.
function profileChoices(profiles) {
  return [...profiles].sort((a, b) => byName(a.name, b.name)).map((p) => {
    const twin = profiles.some((q) => q !== p && sameName(q.name, p.name));
    const when = p.updatedAt?.toDate ? ` (updated ${formatDate(p.updatedAt)})` : '';
    return { id: p.id, label: twin ? `${p.name.trim()}${when}` : p.name.trim() };
  });
}

function addOrgRow({ id, name, profileId }) {
  const input = el('input', { type: 'text', maxLength: 60, value: name, autocomplete: 'off' });
  const remove = el('button', { type: 'button', className: 'btn btn-danger btn-small', textContent: 'Remove' });
  const pick = el('select', {});
  const hint = el('span', { className: 'hint' });
  const row = { id, profileId, input, remove, pick, stale: null };
  row.showHint = () => {
    // A profile picked for several rows goes to the first (as profileSources does); the others fall through to Auto.
    const same = pick.value && pick.value !== 'none' ? org.rows.filter((r) => r.pick.value === pick.value) : [];
    const gets = pick.value && same[0] === row;
    hint.textContent = pick.value === 'none' ? 'No profile (None)' : (gets || row.profileId) ? 'Has a profile' : 'No profile yet';
    const old = !pick.value && org.choices.find((c) => c.id === row.stale);
    if (old) hint.textContent += `. The old link to "${old.label}" is ignored: that profile is someone else's.`;
    if (same.length > 1) {
      const label = org.choices.find((c) => c.id === pick.value)?.label;
      const names = same.map((r) => r.input.value.trim());
      hint.textContent += `. "${label}" is picked for ${names.join(' and ')}, so only ${names[0]} gets it. `
        + 'Pick it for one person only.';
    }
  };
  // Builds the dropdown from the stored docs (org.sources); called again after each save. A saved person's "Auto" is
  // what profileSources gives them, so it is never a profile that a hand link gave to someone else.
  row.render = () => {
    const value = pick.value;
    if (org.saved && Object.hasOwn(org.saved.people, id)) row.profileId = org.sources.autoOrName(id);
    const auto = org.choices.find((c) => c.id === row.profileId);
    // A profile under another person's own id or tag (profileSources owner()) is not offered; a list link or a name
    // match is.
    const offered = org.choices.filter((c) => [undefined, id].includes(org.sources?.owner(c.id)));
    pick.replaceChildren(
      el('option', { value: '', textContent: auto ? `Auto: ${auto.label}` : 'Auto: no profile yet' }),
      ...offered.map((c) => el('option', { value: c.id, textContent: c.label })),
      el('option', { value: 'none', textContent: 'None (show no profile)' }));
    pick.value = value;
  };
  row.render();
  row.stale = org.sources?.stale(id) ? org.links[id] : null;
  pick.value = row.stale ? '' : org.links[id] ?? '';
  pick.addEventListener('change', () => org.rows.forEach((r) => r.showHint()));
  input.addEventListener('input', () => org.rows.forEach((r) => r.showHint()));
  const li = el('li', {}, input, remove, pick, hint);
  remove.addEventListener('click', () => {
    org.rows = org.rows.filter((r) => r !== row);
    li.remove();
    relabelRows();
    org.rows.forEach((r) => r.showHint());
    renderDrawStatus();
  });
  org.rows.push(row);
  $('org-people').append(li);
  org.rows.forEach((r) => r.showHint());
}

// After a save the stored docs changed, and guests may have saved profiles since the screen opened, so the profiles are
// read again and every row's "Auto", its choices and its hint are worked out again.
async function refreshRows(o) {
  try {
    o.profiles = await store.listProfiles();
    o.choices = profileChoices(o.profiles);
  } catch {
    // The save itself landed; the rows keep the profiles read on load until the next visit.
  }
  // The rows render against the global org, so a screen left (or re-opened) during the read is not touched.
  if (org !== o) return;
  o.sources = o.saved && profileSources(o.profiles, o.saved, o.links);
  o.rows.forEach((r) => { r.render(); r.showHint(); });
  renderUnowned(o);
}

// Saved people first, each with their automatic profile (profileSources), then one row per remaining name, linked to
// its newest profile. Other profiles of a name already on the list, hand-linked ones and ones under a listed person's
// own id or tag are left out (one profile per person).
function prefillRows(saved, profiles) {
  const auto = saved && org.sources.autoOrName;
  const rows = saved ? Object.entries(saved.people).map(([id, name]) => ({ id, name, profileId: auto(id) })) : [];
  const linked = new Set([...rows.map((r) => r.profileId), ...Object.values(org.links)].filter(Boolean));
  for (const p of profiles) {
    if (rows.some((r) => sameName(r.name, p.name)) || org.sources?.owner(p.id)) continue;
    const newest = profileNamed(profiles, p.name, linked);
    if (!newest) continue;
    rows.push({ id: crypto.randomUUID().replaceAll('-', ''), name: newest.name.trim(), profileId: newest.id });
    linked.add(newest.id);
  }
  return rows;
}

function renderDrawStatus() {
  const { saved, draw } = org;
  const current = drawIsCurrent();
  let text;
  if (!saved) text = 'No list saved yet. "Save list and draw" saves the names and runs the draw.';
  else if (current) text = `Draw done for ${Object.keys(saved.people).length} people.`;
  else if (finishableSwap()) {
    text = 'The list changed after the last draw, so nobody sees a match. "Finish the swap" keeps everyone else\'s '
      + 'match; "Run the draw" draws everyone again.';
  } else if (draw) text = 'The list changed after the last draw, so nobody sees a match. Tap "Run the draw".';
  else text = 'The draw has not run, so nobody sees a match yet. Tap "Run the draw".';
  if (saved && namesChanged() && entriesKey(rowsList().people) !== org.shownNames) {
    if (pendingSwap()) {
      text += ' You have unsaved changes: "Save and swap" keeps everyone else\'s match, "Save list and re-draw" '
        + 're-draws everyone\'s.';
    } else {
      text += current ? ' You have unsaved changes: saving them re-draws everyone\'s match.'
        : ' You have unsaved changes to the list.';
    }
  } else if (saved && namesChanged()) {
    const added = org.rows.filter((r) => !Object.hasOwn(saved.people, r.id)).map((r) => r.input.value.trim());
    text += ` Not on the list yet, from their profiles: ${added.join(', ')}. Remove them, or save to add them.`;
  }
  $('org-draw-status').textContent = org.needsReload ? NEEDS_RELOAD : text;
  $('org-save').textContent = current ? 'Save list and re-draw' : 'Save list and draw';
  $('org-draw').hidden = !saved;
  $('org-draw').textContent = current ? 'Re-draw' : 'Run the draw';
  const finish = finishableSwap();
  const swap = finish ?? pendingSwap();
  swapSave.hidden = !swap;
  if (swap) {
    swapSave.textContent = finish ? `Finish the swap: ${swap.newName} in the removed person's place`
      : `Save and swap in ${swap.newName} for ${swap.oldName}`;
  }
  linksSave.hidden = !handLinksChanged();
}

async function renderOrganizer() {
  showView('view-organizer');
  org = null;
  $('org-people').replaceChildren();
  $('org-draw').hidden = true;
  linksSave.hidden = true;
  unownedBox.hidden = true;
  setDrawMessage('', '');
  setOrgMessage('Loading…', '');
  let profiles;
  let saved;
  let draw;
  try {
    [profiles, saved, draw] = await loadAll();
  } catch (err) {
    const msg = handleError(err, 'Could not load the list. Reload the page to try again.');
    if (msg) setOrgMessage('', msg);
    return;
  }
  roster = saved;
  // A hand link to a profile deleted since shows as "Auto", and is dropped by the next links save. One to a profile
  // that is someone else's also shows as "Auto", with a note, and counts as a change until a links save drops it.
  const stored = Object.entries(handLinks).filter(([, v]) => v === 'none' || profiles.some((p) => p.id === v));
  org = {
    saved, draw, rows: [], links: Object.fromEntries(stored), choices: profileChoices(profiles), profiles,
    sources: saved && profileSources(profiles, saved),
  };
  prefillRows(saved, profiles).forEach(addOrgRow);
  org.links = { ...rowsLinks(), ...Object.fromEntries(org.rows.filter((r) => r.stale).map((r) => [r.id, r.stale])) };
  org.shownNames = entriesKey(rowsList().people);
  relabelRows();
  let hint = '';
  if (!saved) {
    hint = profiles.length
      ? 'These names come from the profiles. Change or remove any of them and add everyone missing, then save.'
      : 'Type the name of everyone taking part under "Add a person", then save.';
  }
  setOrgMessage(hint, '');
  renderDrawStatus();
  renderUnowned(org);
}

function organizerCode(setMsg) {
  const code = $('org-code').value.trim();
  if (!code) {
    setMsg('', 'Enter the organizer code.');
    $('org-code').focus();
  }
  return code;
}

const storedRev = async (kind) => ((await { draw: store.readDraw, participants: store.readParticipants, links: store.readLinks }[kind]())
  ?.rev ?? 0);

// Of two organizer writes at the same moment, the second is refused, not retried: the rules already see the first
// one's rev (observed in the emulator, test/e2e-draw.mjs). A rev that moved during the write tells that from a wrong code.
async function organizerError(err, kind, revAtStart, fallback, race = ORGANIZER_RACE) {
  if (!api.isFirestoreDenied(err)) {
    console.error(err);
    return fallback;
  }
  const revNow = await storedRev(kind).catch(() => revAtStart);
  return revNow !== revAtStart ? race : text.wrongOrganizer;
}

// A refused swap means this screen's list or draw is out of date: it says so and offers no swap until a reload.
function staleSwapError(o, err) {
  if (!(err instanceof api.StaleSwapError)) return null;
  o.needsReload = true;
  return STALE_SWAP[err.code];
}

// Draws on the saved list, or writes a swap ({ assignments, participantsRev, drawRev });
// returns { status } or { error }.
async function runDraw(o, code, fallback, race, swap) {
  const before = o.draw?.rev ?? 0;
  let revAtStart;
  try {
    revAtStart = await storedRev('draw');
    o.draw = await store.writeDraw(code, swap);
  } catch (err) {
    return { error: staleSwapError(o, err) ?? await organizerError(err, 'draw', revAtStart, fallback, race) };
  }
  return { status: o.draw.rev === before + 1 && o.draw.participantsRev === o.saved.rev ? DRAW_DONE
    : 'Draw done, but someone else changed the list or the draw in the meantime. Reload this page to see the latest.' };
}

const LINKS_LIST_RACE = 'The profile links were not saved: someone else (another tab or device) saved the list since '
  + 'this page loaded it. Reload this page to see the latest, then try again.';
const setOrgBusy = (busy) => ['org-save', 'org-swap', 'org-draw', 'org-links-save'].forEach((id) => { $(id).disabled = busy; });

// Hand links are saved on their own (meta/links), so they never touch the list or the draw.
const linksSave = el('button', {
  type: 'button', id: 'org-links-save', className: 'btn btn-secondary btn-block', textContent: 'Save profile links', hidden: true,
});
$('org-status').before(linksSave);
linksSave.addEventListener('click', async () => {
  const o = org;
  if (!o) return;
  setDrawMessage('', '');
  const picked = o.rows.filter((r) => r.pick.value && r.pick.value !== 'none');
  const twice = picked.find((r, i) => picked.findIndex((q) => q.pick.value === r.pick.value) !== i);
  if (twice) {
    const first = picked.find((q) => q.pick.value === twice.pick.value);
    const label = o.choices.find((c) => c.id === twice.pick.value)?.label;
    setOrgMessage('', `"${label}" is picked for both ${first.input.value.trim()} and ${twice.input.value.trim()}. `
      + 'A profile can belong to one person only.');
    return;
  }
  const code = organizerCode(setOrgMessage);
  if (!code) return;
  const links = rowsLinks();
  setOrgBusy(true);
  setOrgMessage('Saving profile links…', '');
  try {
    let revAtStart;
    try {
      // The rows were worked out from the list as this screen loaded it; another tab may have saved a new one.
      if (await storedRev('participants') !== (o.saved?.rev ?? 0)) {
        if (org === o) setOrgMessage('', LINKS_LIST_RACE);
        return;
      }
      revAtStart = await storedRev('links');
      await store.writeLinks(code, links);
    } catch (err) {
      const msg = api.isFirestoreDenied(err) && (await store.linksRulesMissing()) ? text.linksRulesOld
        : await organizerError(err, 'links', revAtStart, 'Saving failed. Check your connection and try again.');
      if (org === o) setOrgMessage('', msg);
      return;
    }
    handLinks = links;
    const oldLinks = o.links;
    o.links = links;
    o.rows.forEach((r) => { r.stale = null; });
    await refreshRows(o);
    if (org !== o) return;
    const before = o.saved && profileSources(o.profiles, o.saved, oldLinks);
    const moved = before ? Object.keys(o.saved.people).filter((pid) => before.resolve(pid) !== o.sources.resolve(pid)) : [];
    setOrgMessage(moved.length ? `Profile links saved. Nobody's match changed; the profile shown changed for `
      + `${moved.map((pid) => o.saved.people[pid]).join(', ')}.` : 'Profile links saved. Nobody\'s match changed.', '');
    renderDrawStatus();
  } finally {
    setOrgBusy(false);
  }
});

// Once a list is saved, nobody can open a profile for editing that no listed person has (editableHere), so the organizer
// can delete such profiles here: old duplicates, removed people's profiles, stray test ones. The rules check only the
// passcode for a profile delete, so the organizer code is asked for but not checked (README "Organizer").
const unownedBox = el('div', { id: 'org-unowned', hidden: true });
$('org-people').closest('fieldset').after(unownedBox);
const unownedOf = (profiles, saved, sources) => {
  const held = new Set(Object.keys(saved.people).map((pid) => profileOf(sources, pid)));
  return profiles.filter((p) => !held.has(p.id));
};

function renderUnowned(o) {
  if (org !== o) return;
  const profiles = o.saved ? unownedOf(o.profiles, o.saved, o.sources).filter((p) => !o.heldNow?.has(p.id)) : [];
  unownedBox.hidden = !profiles.length;
  unownedBox.replaceChildren(
    el('h3', { textContent: 'Profiles nobody on the list has' }),
    el('p', { className: 'hint', textContent: 'Nobody can edit these from the site. Delete removes a profile and its photos.' }),
    el('ul', { className: 'org-people' }, ...profiles.map((p) => {
      const label = o.choices.find((c) => c.id === p.id)?.label ?? p.name.trim();
      const del = el('button', { type: 'button', className: 'btn btn-text btn-small', textContent: 'Delete' });
      del.ariaLabel = `Delete ${label}`;
      del.addEventListener('click', () => deleteUnowned(o, p, del));
      return el('li', {}, el('span', { textContent: label }), del);
    })),
  );
}

// A row added for this profile (named under the draw status as not on the list yet) goes with it, as if never shown.
function dropPrefilledRow(o, id) {
  const shown = new Map(JSON.parse(o.shownNames));
  for (const r of o.rows.filter((q) => q.profileId === id && !Object.hasOwn(o.saved.people, q.id))) {
    if (shown.get(r.id) !== r.input.value.trim()) {
      r.profileId = undefined;
      continue;
    }
    shown.delete(r.id);
    o.shownNames = entriesKey(Object.fromEntries(shown));
    r.remove.click();
  }
}

// A listed person's own or tagged profile shows here when a hand link gives them another one: the question says whose.
function deleteQuestion(o, p) {
  const name = p.name.trim();
  const owner = o.sources.owner(p.id);
  const using = owner && o.profiles.find((q) => q.id === profileOf(o.sources, owner))?.name.trim();
  return using ? `${name} is ${o.saved.people[owner]}'s other profile. ${o.saved.people[owner]} is using '${using}'. `
    + 'Delete it and its photos? This can\'t be undone.'
    : `Delete ${name}'s profile and its photos? Nobody on the list has this profile. This can't be undone.`;
}

// Read again just before deleting: since this screen loaded, someone may have saved the list or the links, or a guest
// may have tagged the profile, giving it to a listed person. The gap between this read and the delete is not closed
// (no transaction spans a profile and the meta docs).
async function deleteUnowned(o, p, button) {
  if (org !== o) return;
  setDrawMessage('', '');
  const code = organizerCode(setOrgMessage);
  if (!code) return;
  const name = p.name.trim();
  if (!window.confirm(deleteQuestion(o, p))) return;
  button.disabled = true;
  setOrgBusy(true);
  setOrgMessage('Deleting…', '');
  try {
    try {
      const [profiles, saved] = await loadAll();
      const sources = saved && profileSources(profiles, saved, handLinks);
      const holder = saved && Object.keys(saved.people).find((pid) => profileOf(sources, pid) === p.id);
      if (holder) {
        (o.heldNow ??= new Set()).add(p.id);
        await refreshRows(o);
        if (org === o) {
          setOrgMessage('', `Not deleted: ${saved.people[holder]} on the list has ${name}'s profile now (someone changed `
            + 'it since this page loaded). Reload this page to see the latest.');
        }
        return;
      }
      await store.deleteProfile(p.id);
    } catch (err) {
      const msg = await deniedWriteMessage(err, text.deleteRefused, 'Deleting failed. Check your connection and try again.');
      if (msg && org === o) setOrgMessage('', msg);
      return;
    }
    o.profiles = o.profiles.filter((q) => q.id !== p.id);
    if (org !== o) return;
    dropPrefilledRow(o, p.id);
    await refreshRows(o);
    if (org === o) setOrgMessage(`Deleted ${name}'s profile.`, '');
  } finally {
    button.disabled = false;
    setOrgBusy(false);
    if (org === o) renderDrawStatus();
  }
}

function addPerson() {
  if (!org) return;
  const name = $('org-add').value.trim();
  if (!name) { setOrgMessage('', 'Type a name to add.'); return; }
  addOrgRow({ id: crypto.randomUUID().replaceAll('-', ''), name });
  relabelRows();
  $('org-add').value = '';
  setOrgMessage('', '');
  renderDrawStatus();
  $('org-add').focus();
}

$('org-add-btn').addEventListener('click', addPerson);
$('org-add').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  addPerson();
});
$('org-people').addEventListener('input', () => renderDrawStatus());

// Writes the list (refused unless it is still at swapBase, for a swap); false (with the message shown) when not saved.
async function saveList(o, code, list, swapBase) {
  setOrgMessage('Saving…', '');
  const before = o.saved?.rev ?? 0;
  let revAtStart;
  try {
    revAtStart = await storedRev('participants');
    o.saved = await store.writeParticipants(code, list, swapBase);
  } catch (err) {
    const msg = staleSwapError(o, err)
      ?? await organizerError(err, 'participants', revAtStart, 'Saving failed. Check your connection and try again.');
    if (org === o) setOrgMessage('', msg);
    return false;
  }
  roster = o.saved;
  await refreshRows(o);
  if (org === o) {
    setOrgMessage(o.saved.rev === before + 1 ? 'Saved.'
      : 'Saved. Someone else saved the list in the meantime (another tab or device); this save replaced theirs.', '');
  }
  return true;
}

// Saving the list runs the draw right after it, as a second write (the draw rules read the list as stored before the
// request, backend.js signedWrite). A tab whose list is out of date still saves (the write re-reads the rev),
// replacing the newer list; a rev that jumped by more than one shows that happened. Messages are dropped once the
// organizer screen was left or re-opened (org replaced).
$('org-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const o = org;
  if (!o) return;
  setDrawMessage('', '');
  const { list, error, input } = checkedList();
  if (error) { setOrgMessage('', error); input?.focus(); return; }
  const code = organizerCode(setOrgMessage);
  if (!code) return;
  const current = drawIsCurrent();
  const listChanged = namesChanged() || linksChanged();
  if (current && !namesChanged()) {
    setOrgMessage('The names have not changed, so nothing was saved. To draw again, tap "Re-draw".', '');
    return;
  }
  if (o.draw && !window.confirm(LIST_CHANGE_WARNING)) return;
  setOrgBusy(true);
  try {
    if (listChanged) {
      if (!(await saveList(o, code, list))) return;
    } else setOrgMessage('', '');
    if (org === o) setDrawMessage('Drawing…', '');
    const { status, error: drawError } = await runDraw(o, code, 'Check your connection, then tap "Run the draw".',
      'Someone else (another tab or device) changed the list or ran the draw at the same moment. Reload this page, '
      + 'then tap "Run the draw".');
    if (org === o) setDrawMessage(status, drawError && `${DRAW_NOT_RUN} ${drawError}`);
  } finally {
    setOrgBusy(false);
    if (org === o) renderDrawStatus();
  }
});

$('org-draw').addEventListener('click', async () => {
  const o = org;
  if (!o) return;
  setOrgMessage('', '');
  if (namesChanged()) { setDrawMessage('', 'Save the participant list first.'); return; }
  const code = organizerCode(setDrawMessage);
  if (!code) return;
  if (o.draw && !window.confirm(REDRAW_WARNING)) return;
  setOrgBusy(true);
  setDrawMessage('Drawing…', '');
  try {
    const { status, error } = await runDraw(o, code, 'The draw failed. Check your connection and try again.',
      'The draw did not run: someone else (another tab or device) changed the list or ran the draw at the same moment. '
      + 'Reload this page to see the latest, then try again.');
    if (org === o) setDrawMessage(status, error);
  } finally {
    setOrgBusy(false);
    if (org === o) renderDrawStatus();
  }
});

// One person in for one out: the list is saved, then the draw is written again with the new person in the old one's
// place (the same two writes as a save and draw). Both writes are tied to the list and draw revs this screen loaded,
// so a tab that is out of date can never bring back an older draw (backend.js StaleSwapError). "Finish the swap" is
// the second write alone, for a list already saved. The old person's list link goes with their row; a hand link of
// theirs stays in meta/links but counts for nobody, as for anyone removed from the list (js/profiles.js).
const swapSave = el('button', { type: 'button', id: 'org-swap', className: 'btn btn-secondary btn-block', hidden: true });
$('org-save').after(swapSave);
swapSave.addEventListener('click', async () => {
  const o = org;
  if (!o) return;
  setDrawMessage('', '');
  const finish = finishableSwap();
  const swap = finish ?? pendingSwap();
  if (!swap) return;
  const checked = finish ? {} : checkedList();
  if (checked.error) { setOrgMessage('', checked.error); checked.input?.focus(); return; }
  const code = organizerCode(setOrgMessage);
  if (!code) return;
  if (!window.confirm(swapQuestion(swap))) return;
  const base = { participantsRev: o.saved.rev, drawRev: o.draw.rev };
  const assignments = swapAssignments(o.draw.assignments, swap.oldId, swap.newId);
  setOrgBusy(true);
  try {
    if (!finish && !(await saveList(o, code, checked.list, base))) return;
    if (org === o) setDrawMessage('Swapping…', '');
    const { status, error } = await runDraw(o, code, 'Check your connection, then tap "Finish the swap".',
      'Someone else (another tab or device) changed the list or ran the draw at the same moment. Reload this page to '
      + 'see the latest.', { assignments, participantsRev: o.saved.rev, drawRev: base.drawRev });
    const failed = error && (o.needsReload ? error : `${SWAP_NOT_RUN} ${error}`);
    if (org === o) setDrawMessage(status === DRAW_DONE ? swapDone(swap) : status, failed);
  } finally {
    setOrgBusy(false);
    if (org === o) renderDrawStatus();
  }
});

// A new room whose list or first draw did not save: { room, code, list, listSaved } while the room-ready screen
// offers "Run the draw".
let unfinishedRoom = null;
// The room-ready screen shows its passcode and code only once: leaving it in any way empties those fields (and drops
// the code kept for "Run the draw"). pagehide covers a full navigation away, after which a phone's back/forward cache
// could otherwise restore them.
const forgetCreated = () => {
  unfinishedRoom = null;
  ['s-link', 's-passcode', 's-org'].forEach((f) => { $(f).value = ''; });
};
window.addEventListener('pagehide', forgetCreated);

function route() {
  const [, view, rawId] = location.hash.split('/');
  forgetCreated();
  if (!keys && view !== 'create') {
    const remembered = brokenLink ? null : savedKeys(keySlot);
    if (remembered) enter(remembered);
    else showGate(brokenLink ? ROOM_BROKEN_LINK : '');
    return;
  }
  const id = rawId ? decodeURIComponent(rawId) : null;
  // The code stays only while the organizer screen is open, so a handed-over phone does not keep it.
  if (view !== 'organizer') $('org-code').value = '';
  showNotice('');
  if (view === 'organizer') renderOrganizer();
  else if (view === 'create') renderCreate();
  else if (needsName()) renderWho();
  else if (view === 'p' && id) renderProfile(id);
  else if (view === 'edit' && id) renderEdit(id);
  // With a list, a person has one profile, so a typed #/new also opens theirs.
  else if (view === 'new' && roster) renderMine();
  else if (view === 'new') renderEdit(null);
  else renderList();
  $('main').focus({ preventScroll: false });
  window.scrollTo(0, 0);
}

// Create a room. Nothing is sent before Start the room, so the backend is loaded only then.
const setCreateMessage = (status, error) => setMessage('create', status, error);

function renderCreate() {
  showView('view-create');
  if (!$('c-passcode').value) $('c-passcode').value = suggestWords();
  if (!$('c-org').value) $('c-org').value = suggestCode();
  setCreateMessage('', '');
}

// Six random words nearly always pass the checks; a rare pick with under 10 different letters is drawn again.
function suggestCode() {
  let code;
  do code = suggestWords(ORGANIZER_WORDS); while (organizerCodeProblem(code, $('c-passcode').value));
  return code;
}

$('c-passcode-suggest').addEventListener('click', () => { $('c-passcode').value = suggestWords(); });
$('c-org-suggest').addEventListener('click', () => { $('c-org').value = suggestCode(); });

function createError(err) {
  if (err?.code === 'rooms/daily-cap') return ROOMS_CAP;
  if (api?.isFirestoreDenied(err)) return ROOMS_OFF;
  console.error(err);
  return 'Could not start the room. Check your connection and try again.';
}

// Writes what the new room still lacks: its list (ids chosen once, so a retry saves the same people), then the first
// draw, as two writes like the organizer screen. Returns whether both are done.
async function finishRoom(unfinished) {
  try {
    if (!unfinished.listSaved) {
      await api.writeRoomParticipants(unfinished.room, unfinished.code, unfinished.list);
      unfinished.listSaved = true;
    }
    await api.writeRoomDraw(unfinished.room, unfinished.code);
    return true;
  } catch (err) {
    console.error(err);
    return false;
  }
}

const createdDrawStatus = el('p', { id: 'created-draw-status', className: 'msg' });
createdDrawStatus.setAttribute('role', 'status');
const createdRetry = el('button', { type: 'button', className: 'btn btn-secondary btn-block', textContent: 'Run the draw', hidden: true });
$('created-warning').after(createdDrawStatus, createdRetry);

function renderCreatedDraw(listSaved, drawn, status = '') {
  $('created-warning').hidden = drawn;
  $('created-warning').textContent = drawn ? '' : (listSaved ? ROOM_DRAW_MISSING : ROOM_LIST_MISSING);
  createdRetry.hidden = drawn;
  createdDrawStatus.textContent = drawn ? 'The names are saved and the draw is done: everyone sees their match after '
    + 'picking their name.' : status;
}

createdRetry.addEventListener('click', async () => {
  const unfinished = unfinishedRoom;
  if (!unfinished) return;
  createdRetry.disabled = true;
  createdDrawStatus.textContent = 'Drawing…';
  const drawn = await finishRoom(unfinished);
  createdRetry.disabled = false;
  if (unfinishedRoom !== unfinished) return;
  if (drawn) unfinishedRoom = null;
  renderCreatedDraw(unfinished.listSaved, drawn, 'Still not done. Check your connection and try again.');
});

function showCreated(room, { name, passcode, code }, unfinished, drawn) {
  const link = new URL(location.pathname, location.href);
  if (params.has('emulator')) link.searchParams.set('emulator', '');
  link.searchParams.set('r', room.r);
  if (name) link.searchParams.set('name', name);
  $('s-link').value = link.href;
  $('s-passcode').value = passcode;
  $('s-org').value = code;
  document.querySelectorAll('button.copy').forEach((b) => { b.textContent = 'Copy'; });
  $('created-expiry').textContent = `This room closes on ${formatDate(room.expireAt)}.`;
  unfinishedRoom = drawn ? null : unfinished;
  renderCreatedDraw(unfinished.listSaved, drawn);
  $('created-open').href = link.href;
  ['c-name', 'c-passcode', 'c-people', 'c-org'].forEach((f) => { $(f).value = ''; });
  showView('view-created');
  $('main').focus();
  window.scrollTo(0, 0);
}

$('create-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('c-name').value.trim();
  const passcode = $('c-passcode').value.trim();
  const code = $('c-org').value.trim();
  const people = attendeeNames($('c-people').value);
  const checks = [[passcodeProblem(passcode), 'c-passcode'], [people.error, 'c-people'],
    [organizerCodeProblem(code, passcode), 'c-org']];
  const [problem, field] = checks.find(([msg]) => msg) ?? [];
  if (problem) { setCreateMessage('', problem); $(field).focus(); return; }
  if (!hasWebCrypto()) { setCreateMessage('', INSECURE_PAGE); return; }
  const button = $('create-save');
  button.disabled = true;
  setCreateMessage('Starting the room…', '');
  try {
    api ??= await import('./backend.js');
    const r = newRoomId();
    const room = await api.createRoom(await roomKeysFor(r, passcode), code);
    const entries = people.names.map((n) => [crypto.randomUUID().replaceAll('-', ''), n]);
    const unfinished = { room, code, list: { people: Object.fromEntries(entries), profiles: {} }, listSaved: false };
    const drawn = await finishRoom(unfinished);
    saveKeys({ r, group: room.group, photos: room.photos });
    showCreated(room, { name, passcode, code }, unfinished, drawn);
  } catch (err) {
    setCreateMessage('', createError(err));
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll('button.copy').forEach((button) => button.addEventListener('click', async () => {
  const input = $(button.dataset.copy);
  try {
    await navigator.clipboard.writeText(input.value);
    button.textContent = 'Copied';
  } catch {
    input.select();
    button.textContent = 'Selected';
  }
}));

if (inRoom) {
  $('gate-title').textContent = roomName ? `Welcome to ${roomName}` : 'Welcome to the room';
  $('gate-intro').textContent = 'Enter the room passcode from whoever shared this link with you.';
  $('passcode-label').textContent = 'Room passcode';
  $('session-label').textContent = 'Signed in to the room';
  $('who-submit').textContent = 'That\'s me';
}

window.addEventListener('hashchange', route);
route();
