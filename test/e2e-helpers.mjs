// Helpers shared by the browser suites (test/e2e-draw.mjs, test/e2e-rooms.mjs).
import assert from 'node:assert/strict';

// Serves js/backend.js with the named writes wrapped, so `globalThis.failWrites = { name: n }` makes the next n calls
// of each fail like a lost connection.
export async function failableWrites(context, names) {
  await context.route('**/js/backend.js', async (rt) => {
    const res = await rt.fetch();
    let src = await res.text();
    for (const n of names) {
      const out = src.replace(`export const ${n} = `, `const ${n}Real = `);
      assert.notEqual(out, src, `${n} found in js/backend.js`);
      src = `${out}\nexport const ${n} = (...a) => (globalThis.failWrites?.${n} > 0 ? (globalThis.failWrites.${n} -= 1, `
        + `Promise.reject(new Error('simulated lost connection'))) : ${n}Real(...a));\n`;
    }
    await rt.fulfill({ response: res, body: src });
  });
}
