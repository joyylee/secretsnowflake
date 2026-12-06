import { hasWebCrypto, keysFor, savedKeys, saveKeys, forgetKeys } from './passcode.js';
import { bindColorPair, normalizeHex } from './color.js';
import { resizeToJpeg } from './image.js';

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
  + 'If it has photos, ask your organizer to check that the photos hash is the same in both rules files (SETUP.md step 8).';
const INSECURE_PAGE = 'This page must be opened over https (or http://127.0.0.1 when testing). '
  + 'Your browser blocks the passcode check on plain http.';
const views = ['view-list', 'view-profile', 'view-edit'];

let keys = null;
let api = null;

function showGate(message) {
  keys = null;
  showNotice('');
  $('gate').hidden = false;
  $('leave').hidden = true;
  views.forEach((v) => { $(v).hidden = true; });
  $('gate-error').hidden = !message;
  $('gate-error').textContent = message || '';
  $('passcode').value = '';
  $('passcode').focus();
}

function showView(id) {
  $('gate').hidden = true;
  $('leave').hidden = false;
  views.forEach((v) => { $(v).hidden = v !== id; });
}

function showNotice(message) {
  $('notice').hidden = !message;
  $('notice').textContent = message || '';
}

function handleError(err, fallback) {
  if (api?.isFirestoreDenied(err)) {
    forgetKeys();
    showGate(WRONG_PASSCODE);
    return null;
  }
  // Firestore already accepted the passcode, so a Storage denial means the two rules files disagree.
  if (api?.isStorageDenied(err)) return PHOTOS_BLOCKED;
  console.error(err);
  return fallback;
}

const showPhotoError = (err) => {
  const msg = handleError(err);
  if (msg) showNotice(msg);
};

async function enter(k) {
  api ??= await import('./backend.js');
  try {
    await api.listProfiles(k.group);
  } catch (err) {
    const msg = handleError(err, 'Could not reach the server. Check your connection and try again.');
    if (msg) showGate(msg);
    return;
  }
  keys = k;
  saveKeys(k);
  route();
}

$('gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const passcode = $('passcode').value.trim();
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
    await enter(await keysFor(passcode));
  } finally {
    if (button) button.disabled = false;
  }
});

$('leave').addEventListener('click', () => {
  forgetKeys();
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

async function renderList() {
  showView('view-list');
  const status = $('list-status');
  const cards = $('cards');
  status.textContent = 'Loading…';
  let profiles;
  try {
    profiles = await api.listProfiles(keys.group);
  } catch (err) {
    const msg = handleError(err, 'Could not load profiles. Reload the page to try again.');
    if (msg) status.textContent = msg;
    return;
  }
  cards.replaceChildren(...profiles.map((p) => {
    const avatar = p.photos?.length
      ? photoImg(p.photos[0], '', 'avatar')
      : el('span', { className: 'avatar avatar-empty', style: `--c1:${p.color1};--c2:${p.color2}` });
    const colors = el('span', { className: 'dots' }, star(p.color1, 'dot'), star(p.color2, 'dot'));
    return el('li', {},
      el('a', { className: 'card', href: `#/p/${encodeURIComponent(p.id)}` },
        el('span', { className: 'card-name', textContent: p.name }),
        colors,
        el('span', { className: 'card-sub' },
          el('span', { className: 'card-label', textContent: 'Allergies & dietary restrictions: ' }),
          p.allergies || 'None listed'),
        p.notes ? el('span', { className: 'card-notes', textContent: p.notes }) : '',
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
    return await api.getProfile(keys.group, id);
  } catch (err) {
    handleError(err);
    return undefined;
  }
}

async function renderProfile(id) {
  const p = await loadProfile(id);
  if (p === undefined) return;
  if (!p) { location.hash = '#/'; return; }
  showView('view-profile');
  $('profile-name').textContent = p.name;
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

function setEditMessage(status, error) {
  $('edit-status').textContent = status || '';
  $('edit-error').hidden = !error;
  $('edit-error').textContent = error || '';
}

async function renderEdit(id) {
  const existing = id ? await loadProfile(id) : null;
  if (existing === undefined) return;
  if (id && !existing) { location.hash = '#/'; return; }
  editing?.pending.forEach((p) => URL.revokeObjectURL(p.preview));
  editing = {
    id: existing?.id ?? api.newProfileId(keys.group),
    isNew: !existing,
    kept: [...(existing?.photos ?? [])],
    removed: [],
    pending: [],
  };
  showView('view-edit');
  $('edit-title').textContent = existing ? `Edit ${existing.name}` : 'Add profile';
  $('edit-cancel').href = existing ? `#/p/${encodeURIComponent(existing.id)}` : '#/';
  $('f-name').value = existing?.name ?? '';
  $('f-allergies').value = existing?.allergies ?? '';
  $('f-notes').value = existing?.notes ?? '';
  color1.set(existing?.color1 ?? '#898ac4');
  color2.set(existing?.color2 ?? '#c0c9ee');
  $('edit-intro').hidden = Boolean(existing);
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
  const { id, kept, removed, pending } = editing;
  const uploaded = [];
  try {
    for (const [i, p] of pending.entries()) {
      setEditMessage(`Uploading photo ${i + 1} of ${pending.length}…`, '');
      const path = api.newPhotoPath(keys.photos, id);
      await api.uploadPhoto(path, p.blob);
      uploaded.push(path);
    }
    setEditMessage('Saving…', '');
    await api.saveProfile(keys.group, id, { name, allergies, notes, color1: c1, color2: c2, photos: [...kept, ...uploaded] });
  } catch (err) {
    await Promise.allSettled(uploaded.map((path) => api.deletePhoto(path)));
    // A denied write while reads still pass is a rules validation failure, not a wrong passcode.
    const readsWork = api.isFirestoreDenied(err)
      && await api.listProfiles(keys.group).then(() => true, () => false);
    const msg = readsWork ? SAVE_REFUSED : handleError(err, 'Saving failed. Check your connection and try again.');
    if (msg) setEditMessage('', msg);
    save.disabled = false;
    return;
  }
  await Promise.allSettled(removed.map((path) => api.deletePhoto(path)));
  pending.forEach((p) => URL.revokeObjectURL(p.preview));
  editing.pending = [];
  save.disabled = false;
  location.hash = `#/p/${encodeURIComponent(id)}`;
});

function route() {
  if (!keys) return;
  const [, view, rawId] = location.hash.split('/');
  const id = rawId ? decodeURIComponent(rawId) : null;
  if (view === 'p' && id) renderProfile(id);
  else if (view === 'edit' && id) renderEdit(id);
  else if (view === 'new') renderEdit(null);
  else renderList();
  $('main').focus({ preventScroll: false });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);

const remembered = savedKeys();
if (remembered) enter(remembered);
else showGate('');
