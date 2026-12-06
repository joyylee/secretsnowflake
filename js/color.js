const HEX = /^#?([0-9a-f]{6})$/i;

export function normalizeHex(text) {
  const m = HEX.exec(text.trim());
  return m ? `#${m[1].toLowerCase()}` : null;
}

export function bindColorPair(picker, text, error) {
  const setValid = (ok) => {
    text.setAttribute('aria-invalid', String(!ok));
    error.hidden = ok;
  };
  const set = (hex) => {
    picker.value = hex;
    text.value = hex;
    setValid(true);
  };
  // iOS Safari's color sheet may fire only `change` (on dismiss), so listen to both.
  for (const type of ['input', 'change']) picker.addEventListener(type, () => set(picker.value));
  text.addEventListener('input', () => {
    const hex = normalizeHex(text.value);
    if (hex) picker.value = hex;
    setValid(Boolean(hex));
  });
  // A bad value stays visible and flagged, so Save can tell the user instead of silently reverting it.
  text.addEventListener('blur', () => {
    const hex = normalizeHex(text.value);
    if (hex) set(hex);
  });
  return { set, get: () => normalizeHex(text.value) };
}
