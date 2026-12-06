import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SPRITES, SIZE, INK, LIGHT_INK, DEFAULT_FILL, MIN_OUTLINE_CONTRAST,
  spriteIndex, spriteCells, pixelIcon, contrast,
} from '../js/icons.js';

// Minimal SVG DOM: records attributes and children, and refuses any markup injection path.
const fakeDoc = {
  createElementNS(ns, tag) {
    const attrs = new Map();
    const children = [];
    const node = {
      ns, tag, attrs, children,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      append: (...c) => children.push(...c),
    };
    for (const prop of ['innerHTML', 'outerHTML', 'textContent']) {
      Object.defineProperty(node, prop, { set() { throw new Error(`${prop} must not be used`); } });
    }
    return node;
  },
};
const render = (id, color, opts = {}) => pixelIcon(id, color, { doc: fakeDoc, ...opts });
const serialize = (svg) => JSON.stringify([[...svg.attrs], svg.children.map((r) => [...r.attrs])]);
const rectFills = (svg) => new Set(svg.children.map((r) => r.getAttribute('fill')));

test('there are 6 bugs and 6 flowers with unique names', () => {
  assert.equal(SPRITES.filter((s) => s.kind === 'bug').length, 6);
  assert.equal(SPRITES.filter((s) => s.kind === 'flower').length, 6);
  assert.equal(new Set(SPRITES.map((s) => s.name)).size, SPRITES.length);
});

for (const sprite of SPRITES) {
  test(`${sprite.name} is a 16x16 1-bit map whose outline fits inside the box`, () => {
    assert.equal(sprite.rows.length, SIZE);
    for (const row of sprite.rows) assert.match(row, /^[#.]{16}$/);
    const { fill, ink } = spriteCells(sprite.rows);
    assert.ok(fill.length > 20, 'sprite has a body');
    for (const [x, y] of fill) {
      assert.ok(x >= 1 && x <= SIZE - 2 && y >= 1 && y <= SIZE - 2, `fill (${x},${y}) leaves room for the outline`);
    }
    const drawn = new Set([...fill, ...ink].map(([x, y]) => `${x},${y}`));
    for (const [x, y] of fill) {
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
        assert.ok(drawn.has(`${x + dx},${y + dy}`), `(${x + dx},${y + dy}) next to fill is outlined`);
      }
    }
  });
}

test('the same id always gets the same sprite and identical markup', () => {
  for (const id of ['a', 'aB3dEf9hIjKlMnOpQrSt', 'Zx81']) {
    assert.equal(serialize(render(id, '#c8102e')), serialize(render(id, '#c8102e')));
  }
});

test('assignments are pinned so existing profiles keep their sprite across releases', () => {
  const pinned = { a: 'spider', b: 'butterfly', aB3dEf9hIjKlMnOpQrSt: 'bee', zzzzzzzzzzzzzzzzzzzz: 'dragonfly', 0: 'bee' };
  for (const [id, name] of Object.entries(pinned)) assert.equal(render(id, '#ffffff').getAttribute('data-sprite'), name, id);
});

test('random Firestore-style ids spread across every sprite', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let seed = 12345;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0);
  const n = 12000;
  const counts = new Array(SPRITES.length).fill(0);
  for (let i = 0; i < n; i++) {
    let id = '';
    for (let j = 0; j < 20; j++) id += alphabet[next() % alphabet.length];
    counts[spriteIndex(id)]++;
  }
  const expected = n / SPRITES.length;
  for (const [i, c] of counts.entries()) {
    assert.ok(Math.abs(c - expected) < expected * 0.15, `${SPRITES[i].name}: ${c} of ${n}`);
  }
});

test('svg is decorative, crisp, and drawn with outline plus fill rects', () => {
  const svg = render('a', '#fff2e0');
  assert.equal(svg.tag, 'svg');
  assert.equal(svg.ns, 'http://www.w3.org/2000/svg');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  assert.equal(svg.getAttribute('focusable'), 'false');
  assert.equal(svg.getAttribute('shape-rendering'), 'crispEdges');
  assert.equal(svg.getAttribute('viewBox'), '0 0 16 16');
  assert.ok(svg.children.every((r) => r.tag === 'rect' && r.getAttribute('height') === '1'));
  assert.deepEqual(rectFills(svg), new Set([INK, '#fff2e0']));
  const { fill, ink } = spriteCells(SPRITES[spriteIndex('a')].rows);
  const area = (hex) => svg.children.filter((r) => r.getAttribute('fill') === hex).reduce((s, r) => s + Number(r.getAttribute('width')), 0);
  assert.equal(area(INK), ink.length);
  assert.equal(area('#fff2e0'), fill.length);
});

test('a fill too close to the outline switches to the light outline', () => {
  assert.ok(contrast('#272635', INK) < MIN_OUTLINE_CONTRAST);
  assert.deepEqual(rectFills(render('a', '#272635')), new Set([LIGHT_INK, '#272635']));
  assert.ok(contrast('#c8102e', INK) >= MIN_OUTLINE_CONTRAST);
  assert.deepEqual(rectFills(render('a', '#c8102e')), new Set([INK, '#c8102e']));
});

test('colors are validated as #rrggbb before reaching an attribute', () => {
  assert.deepEqual(rectFills(render('a', '#ABCDEF')), new Set([INK, '#abcdef']));
  const hostile = ['red', '#fff', 'url(#x)', '#123456" onload="alert(1)', '"/><script>alert(1)</script>', '', null, undefined, 42];
  for (const color of hostile) {
    const svg = render('a', color, { outline: color });
    for (const hex of rectFills(svg)) assert.match(hex, /^#[0-9a-f]{6}$/);
    assert.ok(rectFills(svg).has(DEFAULT_FILL), String(color));
    assert.ok(rectFills(svg).has(INK), String(color));
  }
});

test('icons.js never builds markup from strings', () => {
  const src = readFileSync(new URL('../js/icons.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|document\.write/);
});
