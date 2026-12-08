// Helpers shared by the browser suites (test/e2e-draw.mjs, test/e2e-rooms.mjs).
import assert from 'node:assert/strict';

// Serves js/backend.js with the named writes wrapped, so `globalThis.failWrites = { name: n }` makes the next n calls
// of each fail like a lost connection, and `globalThis.holdWrites = { name: promise }` makes the next call wait for
// the promise (setting `globalThis.held` to the name), so a test can act between two writes.
export async function failableWrites(context, names) {
  await context.route('**/js/backend.js', async (rt) => {
    const res = await rt.fetch();
    let src = await res.text();
    for (const n of names) {
      const out = src.replace(`export const ${n} = `, `const ${n}Real = `);
      assert.notEqual(out, src, `${n} found in js/backend.js`);
      src = `${out}\nexport const ${n} = async (...a) => {\n`
        + `  const hold = globalThis.holdWrites?.${n};\n`
        + `  if (hold) { globalThis.holdWrites.${n} = null; globalThis.held = '${n}'; await hold; }\n`
        + `  if (globalThis.failWrites?.${n} > 0) { globalThis.failWrites.${n} -= 1; throw new Error('simulated lost connection'); }\n`
        + `  return ${n}Real(...a);\n};\n`;
    }
    await rt.fulfill({ response: res, body: src });
  });
}

// Serves js/draw.js with randomDerangement (the random part of every new draw) counting its calls in
// `globalThis.randomDraws`, so a test can show that a swap reuses the stored matches instead of drawing again.
export async function countedRandomDraws(context) {
  await context.route('**/js/draw.js', async (rt) => {
    const res = await rt.fetch();
    const src = await res.text();
    const out = src.replace('export function randomDerangement(', 'function randomDerangementReal(');
    assert.notEqual(out, src, 'randomDerangement found in js/draw.js');
    await rt.fulfill({ response: res, body: `${out}\nexport const randomDerangement = (...a) => { `
      + 'globalThis.randomDraws = (globalThis.randomDraws ?? 0) + 1; return randomDerangementReal(...a); };\n' });
  });
}
