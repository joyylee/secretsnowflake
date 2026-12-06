import { hasWebCrypto, keysFor, savedKeys, saveKeys, forgetKeys } from './passcode.js';
import { bindColorPair, normalizeHex } from './color.js';
import { resizeToJpeg } from './image.js';
import { pixelIcon } from './icons.js';
import {
  isRoomId, newRoomId, roomKeysFor, roomPhotoPath, ROOM_DAYS, ROOM_NAME_MAX, PROFILES_PER_ROOM,
  passcodeProblem, organizerCodeProblem, attendeeNames, ORGANIZER_WORDS,
} from './rooms.js';
import { suggestWords } from './words.js';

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
const ROOM_WRONG_ORGANIZER_CODE = 'That organizer code did not work. Use the organizer\'s code chosen when this room was started.';
const ROOM_FULL = `This room already has ${PROFILES_PER_ROOM} profiles, the most a room can hold (deleted ones still count).`;
const ROOMS_CAP = 'Lots of rooms were started today. Try again tomorrow.';
const ROOMS_OFF = 'Could not start a room: the server refused it. If you run this site, follow "Rooms" in SETUP.md first.';
const REDRAW_WARNING = 'Re-draw? This replaces everyone\'s match, including matches people have already seen.';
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
    deleteRefused: ROOM_DELETE_REFUSED, wrongOrganizer: ROOM_WRONG_ORGANIZER_CODE }
  : { wrongPasscode: WRONG_PASSCODE, photosBlocked: PHOTOS_BLOCKED, saveRefused: SAVE_REFUSED,
    deleteRefused: DELETE_REFUSED, wrongOrganizer: WRONG_ORGANIZER_CODE };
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

// The calls the views make, so they work the same for the group and for a room.
const groupStore = (k) => ({
  listProfiles: () => api.listProfiles(k.group),
  getProfile: (id) => api.getProfile(k.group, id),
  readParticipants: () => api.readParticipants(k.group),
  readDraw: () => api.readDraw(k.group),
  writeParticipants: (code, list) => api.writeParticipants(k.group, code, list),
  writeDraw: (code) => api.writeDraw(k.group, code),
  deleteProfile: (id) => api.deleteProfile(k.group, id),
  newProfileId: () => api.newProfileId(k.group),
  photoPaths: (id, count) => Array.from({ length: count }, () => api.newPhotoPath(k.photos, id)),
  saveProfile: (id, fields) => api.saveProfile(k.group, id, fields),
});

const roomSlotOf = (path) => path.match(/\/([0-2])\.jpg$/)?.[1];

const roomStore = (room) => ({
  listProfiles: () => api.listRoomProfiles(room),
  getProfile: (id) => api.getRoomProfile(room, id),
  readParticipants: () => api.readRoomParticipants(room),
  readDraw: () => api.readRoomDraw(room),
  writeParticipants: (code, list) => api.writeRoomParticipants(room, code, list),
  writeDraw: (code) => api.writeRoomDraw(room, code),
  deleteProfile: (id) => api.deleteRoomProfile(room, id),
  // Room profile ids come from the room's counter, so a new profile gets its id from createProfile.
  newProfileId: () => null,
  async createProfile(fields) {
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

const loadAll = () => Promise.all([store.listProfiles(), store.readParticipants(), store.readDraw()]);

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
const PROFILE_ID = /^[A-Za-z0-9]{1,40}$/;
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const newestFirst = (a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0);

// Members cannot write the participants doc, so a profile made after the organizer saved the list is not linked
// there; it is found by name instead (newest first), skipping profiles already linked to someone.
function profileNamed(profiles, name, taken) {
  return profiles.filter((p) => !taken.has(p.id) && PROFILE_ID.test(p.id) && sameName(p.name, name)).sort(newestFirst)[0];
}

// A link to a profile deleted since the list was saved counts as no link; only the organizer can rewrite the list.
const existingLink = (links, pid, profiles) => (profiles.some((p) => p.id === links[pid]) ? links[pid] : undefined);

// Participant id -> profile id under the current roster: the organizer's link, else the name match above.
function profileResolver(profiles) {
  const taken = new Set(Object.values(roster.profiles));
  return (pid) => existingLink(roster.profiles, pid, profiles) ?? profileNamed(profiles, roster.people[pid], taken)?.id;
}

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

function renderMe(draw, profiles) {
  $('me-panel').hidden = !roster;
  if (!roster) return;
  const profileOf = profileResolver(profiles);
  $('me-title').textContent = `Hi, ${roster.people[me]}`;
  const receiver = currentDraw(draw)?.assignments[me];
  const profileId = receiver && profileOf(receiver);
  if (!receiver) $('me-reveal').textContent = 'Draw not started yet.';
  else if (profileId) {
    $('me-reveal').replaceChildren('You are the Secret Snowflake for ',
      el('a', { href: `#/p/${encodeURIComponent(profileId)}`, textContent: roster.people[receiver] }));
  } else {
    $('me-reveal').replaceChildren('You are the Secret Snowflake for ',
      el('b', { textContent: roster.people[receiver] }), ' (no profile yet)');
  }
  const mine = profileOf(me);
  $('me-edit').href = mine ? `#/edit/${encodeURIComponent(mine)}` : '#/new/me';
  $('me-edit').textContent = mine ? 'Edit my profile' : 'Add my profile';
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
  renderMe(draw, profiles);
  $('room-info').textContent = inRoom ? `${roomName ? `${roomName}. ` : ''}This room closes on ${formatDate(keys.expireAt)}.` : '';
  $('list-add').hidden = inRoom && Boolean(roster);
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

// In a room with a list of names, only your own profile shows its edit button. A convenience, not a lock: the rules
// let anyone with the passcode edit any profile (README "Security model").
async function editableHere(id) {
  if (!inRoom || !roster) return true;
  try {
    return profileResolver(await store.listProfiles())(me) === id;
  } catch (err) {
    handleError(err);
    return false;
  }
}

async function renderProfile(id) {
  const p = await loadProfile(id);
  if (p === undefined) return;
  if (!p) { location.hash = '#/'; return; }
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

// newName: the participant name for "Add my profile", so the name fallback above finds the new profile.
async function renderEdit(id, newName = '') {
  const existing = id ? await loadProfile(id) : null;
  if (existing === undefined) return;
  if (id && !existing) { location.hash = '#/'; return; }
  editing?.pending.forEach((p) => URL.revokeObjectURL(p.preview));
  editing = {
    id: existing?.id ?? store.newProfileId(),
    isNew: !existing,
    name: existing?.name,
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
  const fields = { name, allergies, notes, color1: c1, color2: c2 };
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
  const pid = Object.keys(roster.people).find((p) => before(p) === id && !after(p));
  return pid ? `${roster.people[pid]} is in the draw; their Secret Snowflake will see "no profile yet" until they add a new one.` : '';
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

// Organizer screen. rows: [{ id, profileId, input }], one per person; saved and draw are the stored docs.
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
const listKey = ({ people, profiles }) => JSON.stringify([Object.entries(people).sort(), Object.entries(profiles).sort()]);
const isDirty = () => !org.saved || listKey(rowsList()) !== listKey(org.saved);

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
  org.rows.forEach(({ input, remove }, i) => {
    input.ariaLabel = `Person ${i + 1} name`;
    remove.ariaLabel = `Remove person ${i + 1}`;
  });
}

function addOrgRow({ id, name, profileId }) {
  const input = el('input', { type: 'text', maxLength: 60, value: name, autocomplete: 'off' });
  const remove = el('button', { type: 'button', className: 'btn btn-danger btn-small', textContent: 'Remove' });
  const row = { id, profileId, input, remove };
  const li = el('li', {}, input, remove,
    el('span', { className: 'hint', textContent: profileId ? 'Has a profile' : 'No profile yet' }));
  remove.addEventListener('click', () => {
    org.rows = org.rows.filter((r) => r !== row);
    li.remove();
    relabelRows();
    renderDrawStatus();
  });
  org.rows.push(row);
  $('org-people').append(li);
}

// Saved people first (an unlinked one gets the newest profile of the same name), then one row per remaining name,
// linked to its newest profile. Other profiles of a name already on the list are left out (one profile per person).
function prefillRows(saved, profiles) {
  const rows = saved
    ? Object.entries(saved.people).map(([id, name]) => ({ id, name, profileId: existingLink(saved.profiles, id, profiles) }))
    : [];
  const linked = new Set(rows.map((r) => r.profileId).filter(Boolean));
  for (const r of rows) {
    if (r.profileId) continue;
    r.profileId = profileNamed(profiles, r.name, linked)?.id;
    if (r.profileId) linked.add(r.profileId);
  }
  for (const p of profiles) {
    if (rows.some((r) => sameName(r.name, p.name))) continue;
    const newest = profileNamed(profiles, p.name, linked);
    if (!newest) continue;
    rows.push({ id: crypto.randomUUID().replaceAll('-', ''), name: newest.name.trim(), profileId: newest.id });
    linked.add(newest.id);
  }
  return rows;
}

function renderDrawStatus() {
  const { saved, draw } = org;
  const current = saved && draw?.participantsRev === saved.rev;
  let text;
  if (!saved) text = 'Save the list, then start the draw.';
  else if (!draw) text = 'Draw not started yet.';
  else if (!current) text = 'The list changed after the last draw, so nobody sees a match. Draw again.';
  else text = `Draw done for ${Object.keys(saved.people).length} people.`;
  if (saved && isDirty()) {
    text += current ? ' You have unsaved changes: saving them hides everyone\'s match until you draw again.'
      : ' You have unsaved changes to the list.';
  }
  $('org-draw-status').textContent = text;
  $('org-draw').textContent = draw ? 'Re-draw' : 'Start draw';
}

async function renderOrganizer() {
  showView('view-organizer');
  org = null;
  $('org-people').replaceChildren();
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
  org = { saved, draw, rows: [] };
  prefillRows(saved, profiles).forEach(addOrgRow);
  relabelRows();
  setOrgMessage(saved ? '' : 'Names come from the profiles. Check them, add anyone missing, then save.', '');
  renderDrawStatus();
}

function organizerCode(setMsg) {
  const code = $('org-code').value.trim();
  if (!code) {
    setMsg('', 'Enter the organizer code.');
    $('org-code').focus();
  }
  return code;
}

const storedRev = async (kind) => ((await (kind === 'draw' ? store.readDraw() : store.readParticipants()))?.rev ?? 0);

// Of two organizer writes at the same moment, the second is refused, not retried: the rules already see the first
// one's rev (observed in the emulator, test/e2e-draw.mjs). A rev that moved during the write tells that from a wrong code.
async function organizerError(err, kind, revAtStart, fallback) {
  if (!api.isFirestoreDenied(err)) {
    console.error(err);
    return fallback;
  }
  const revNow = await storedRev(kind).catch(() => revAtStart);
  return revNow !== revAtStart ? ORGANIZER_RACE : text.wrongOrganizer;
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

// A tab whose list is out of date still saves (the write re-reads the rev), replacing the newer list; a rev that
// jumped by more than one shows that happened.
$('org-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!org) return;
  setDrawMessage('', '');
  const { list, error, input } = checkedList();
  if (error) { setOrgMessage('', error); input?.focus(); return; }
  const code = organizerCode(setOrgMessage);
  if (!code) return;
  const save = $('org-save');
  save.disabled = true;
  setOrgMessage('Saving…', '');
  const before = org.saved?.rev ?? 0;
  let revAtStart;
  try {
    revAtStart = await storedRev('participants');
    org.saved = await store.writeParticipants(code, list);
    roster = org.saved;
    setOrgMessage(org.saved.rev === before + 1 ? 'Saved.'
      : 'Saved. Someone else saved the list in the meantime (another tab or device); this save replaced theirs.', '');
  } catch (err) {
    setOrgMessage('', await organizerError(err, 'participants', revAtStart, 'Saving failed. Check your connection and try again.'));
  } finally {
    save.disabled = false;
    renderDrawStatus();
  }
});

$('org-draw').addEventListener('click', async () => {
  if (!org) return;
  setOrgMessage('', '');
  if (isDirty()) { setDrawMessage('', 'Save the participant list first.'); return; }
  const code = organizerCode(setDrawMessage);
  if (!code) return;
  if (org.draw && !window.confirm(REDRAW_WARNING)) return;
  const button = $('org-draw');
  button.disabled = true;
  setDrawMessage('Drawing…', '');
  const before = org.draw?.rev ?? 0;
  let revAtStart;
  try {
    revAtStart = await storedRev('draw');
    org.draw = await store.writeDraw(code);
    setDrawMessage(org.draw.rev === before + 1 && org.draw.participantsRev === org.saved.rev
      ? 'Draw done. Everyone can now see who they give to.'
      : 'Draw done, but someone else changed the list or the draw in the meantime. Reload this page to see the latest.', '');
  } catch (err) {
    setDrawMessage('', await organizerError(err, 'draw', revAtStart, 'The draw failed. Check your connection and try again.'));
  } finally {
    button.disabled = false;
    renderDrawStatus();
  }
});

// The room-ready screen shows its passcode and code only once: leaving it in any way empties those fields. pagehide
// covers a full navigation away, after which a phone's back/forward cache could otherwise restore them.
const forgetCreated = () => ['s-link', 's-passcode', 's-org'].forEach((f) => { $(f).value = ''; });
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
  else if (view === 'new') renderEdit(null, id === 'me' ? roster?.people[me] : '');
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

function showCreated(room, { name, passcode, code, listSaved }) {
  const link = new URL(location.pathname, location.href);
  if (params.has('emulator')) link.searchParams.set('emulator', '');
  link.searchParams.set('r', room.r);
  if (name) link.searchParams.set('name', name);
  $('s-link').value = link.href;
  $('s-passcode').value = passcode;
  $('s-org').value = code;
  document.querySelectorAll('button.copy').forEach((b) => { b.textContent = 'Copy'; });
  $('created-expiry').textContent = `This room closes on ${formatDate(room.expireAt)}.`;
  $('created-warning').hidden = listSaved;
  $('created-warning').textContent = listSaved ? '' : 'The room was started, but the list of names was not saved. '
    + 'Open the room, then the Organizer screen, and save the names with your organizer\'s code.';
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
    let listSaved = true;
    try {
      const entries = people.names.map((n) => [crypto.randomUUID().replaceAll('-', ''), n]);
      await api.writeRoomParticipants(room, code, { people: Object.fromEntries(entries), profiles: {} });
    } catch (err) {
      console.error(err);
      listSaved = false;
    }
    saveKeys({ r, group: room.group, photos: room.photos });
    showCreated(room, { name, passcode, code, listSaved });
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
