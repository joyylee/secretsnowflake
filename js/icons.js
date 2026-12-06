import { normalizeHex } from './color.js';

export const SIZE = 16;
export const INK = '#2e2f66';
export const LIGHT_INK = '#fffaf3';
export const DEFAULT_FILL = '#898ac4';
const SVG_NS = 'http://www.w3.org/2000/svg';

// '#' is the person's color. Every empty cell touching a '#' (8-neighbourhood) becomes ink,
// so holes inside a shape draw as ink detail and the silhouette gets a 1px outline.
export const SPRITES = [
  { name: 'ladybug', kind: 'bug', rows: [
    '................',
    '....#.....#.....',
    '.....#...#......',
    '.....#####......',
    '....#######.....',
    '................',
    '...####.####....',
    '..#####.#####...',
    '.##..##.##..##..',
    '.##..##.##..##..',
    '.######.######..',
    '.######.######..',
    '..##.##.##.##...',
    '..#####.#####...',
    '....###.###.....',
    '................',
  ] },
  { name: 'butterfly', kind: 'bug', rows: [
    '................',
    '.###..#.#..###..',
    '.####..#..####..',
    '.#####.#.#####..',
    '.##.##.#.##.##..',
    '..####.#.####...',
    '...###.#.###....',
    '....##.#.##.....',
    '...###.#.###....',
    '..####.#.####...',
    '..#.##.#.##.#...',
    '...###.#.###....',
    '....#..#..#.....',
    '................',
    '................',
    '................',
  ] },
  { name: 'snail', kind: 'bug', rows: [
    '................',
    '................',
    '...#####........',
    '..#######.......',
    '.###...###..#.#.',
    '.##.###.##..#.#.',
    '.##.#.#.##.####.',
    '.##.#..###.##.#.',
    '.###.####..####.',
    '..#######..###..',
    '...#####...###..',
    '...........###..',
    '..############..',
    '.#############..',
    '................',
    '................',
  ] },
  { name: 'bee', kind: 'bug', rows: [
    '................',
    '.....#...#......',
    '......###.......',
    '.##...###...##..',
    '.###.......###..',
    '.###.#####.###..',
    '..##.#####.##...',
    '....#######.....',
    '....#.....#.....',
    '....#######.....',
    '....#.....#.....',
    '.....#####......',
    '......###.......',
    '.......#........',
    '................',
    '................',
  ] },
  { name: 'spider', kind: 'bug', rows: [
    '................',
    '.......#........',
    '.......#........',
    '......###.......',
    '.#...#####...#..',
    '..#..#.#.#..#...',
    '...#.#####.#....',
    '.#..#######..#..',
    '..##.#####.##...',
    '....#######.....',
    '..##.#####.##...',
    '.#...#####...#..',
    '..#...###...#...',
    '................',
    '................',
    '................',
  ] },
  { name: 'dragonfly', kind: 'bug', rows: [
    '................',
    '......###.......',
    '......###.......',
    '.#####.#.#####..',
    '..####.#.####...',
    '.......#........',
    '.#####.#.#####..',
    '..####.#.####...',
    '.......#........',
    '.......#........',
    '.......#........',
    '.......#........',
    '.......#........',
    '.......#........',
    '................',
    '................',
  ] },
  { name: 'tulip', kind: 'flower', rows: [
    '................',
    '................',
    '....#..#..#.....',
    '....##.#.##.....',
    '....#######.....',
    '....#######.....',
    '....#######.....',
    '.....#####......',
    '......###.......',
    '.......#........',
    '.##....#....##..',
    '..##...#...##...',
    '...###.#.###....',
    '....##.#.##.....',
    '.......#........',
    '................',
  ] },
  { name: 'daisy', kind: 'flower', rows: [
    '................',
    '......###.......',
    '.....#####......',
    '..##.#####.##...',
    '.####.###.####..',
    '.####.....####..',
    '.###..###..###..',
    '......###.......',
    '.###..###..###..',
    '.####.....####..',
    '.####.###.####..',
    '..##.#####.##...',
    '.....#####......',
    '......###.......',
    '................',
    '................',
  ] },
  { name: 'sunflower', kind: 'flower', rows: [
    '................',
    '.......#........',
    '..##..###..##...',
    '..##..###..##...',
    '................',
    '......###.......',
    '..##.##.##.##...',
    '.###.#.#.#.###..',
    '..##.##.##.##...',
    '......###.......',
    '................',
    '..##..###..##...',
    '..##..###..##...',
    '.......#........',
    '................',
    '................',
  ] },
  { name: 'rose', kind: 'flower', rows: [
    '................',
    '....###.###.....',
    '...#########....',
    '..###.....###...',
    '..##.#####.##...',
    '..##.##..#.##...',
    '..###...##.##...',
    '...####...###...',
    '....#######.....',
    '.......#........',
    '...##..#........',
    '..####.#..##....',
    '...###.#.####...',
    '.......#..##....',
    '.......#........',
    '................',
  ] },
  { name: 'blossom', kind: 'flower', rows: [
    '................',
    '.....##.##......',
    '.....#####......',
    '.##...###...##..',
    '.###..###..###..',
    '.####..#..####..',
    '..###.....###...',
    '..##..###..##...',
    '......###.......',
    '...##.....##....',
    '..####...####...',
    '..#####.#####...',
    '...####.####....',
    '....##...##.....',
    '................',
    '................',
  ] },
  { name: 'lotus', kind: 'flower', rows: [
    '................',
    '................',
    '.......#........',
    '......###.......',
    '..#...###...#...',
    '..##.#####.##...',
    '..###.###.###...',
    '...###.#.###....',
    '.#..#######..#..',
    '.##..#####..##..',
    '..####...####...',
    '...#########....',
    '................',
    '.#############..',
    '..###########...',
    '................',
  ] },
];

// FNV-1a: tiny, stable across engines, and spreads Firestore's random ids evenly.
export function spriteIndex(id) {
  let h = 0x811c9dc5;
  for (const ch of String(id)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % SPRITES.length;
}

export function spriteCells(rows) {
  const filled = (x, y) => rows[y]?.[x] === '#';
  const fill = [];
  const ink = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (filled(x, y)) fill.push([x, y]);
      else if ([-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => filled(x + dx, y + dy)))) ink.push([x, y]);
    }
  }
  return { fill, ink };
}

// One rect per horizontal run keeps the DOM small.
function runs(cells) {
  const out = [];
  for (const [x, y] of cells) {
    const last = out[out.length - 1];
    if (last && last.y === y && last.x + last.w === x) last.w++;
    else out.push({ x, y, w: 1 });
  }
  return out;
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// A fill as dark as the outline would hide the ink detail, so those get a light outline instead.
export const MIN_OUTLINE_CONTRAST = 1.8;

export function pixelIcon(id, color, { outline = INK, lightOutline = LIGHT_INK, doc = globalThis.document } = {}) {
  const sprite = SPRITES[spriteIndex(id)];
  const { fill, ink } = spriteCells(sprite.rows);
  const fillHex = normalizeHex(String(color ?? '')) ?? DEFAULT_FILL;
  let inkHex = normalizeHex(String(outline)) ?? INK;
  if (contrast(fillHex, inkHex) < MIN_OUTLINE_CONTRAST) inkHex = normalizeHex(String(lightOutline)) ?? LIGHT_INK;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pixel-icon');
  svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
  svg.setAttribute('width', String(SIZE * 2));
  svg.setAttribute('height', String(SIZE * 2));
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-sprite', sprite.name);
  for (const [cells, hex] of [[ink, inkHex], [fill, fillHex]]) {
    for (const { x, y, w } of runs(cells)) {
      const rect = doc.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(w));
      rect.setAttribute('height', '1');
      rect.setAttribute('fill', hex);
      svg.append(rect);
    }
  }
  return svg;
}
