# Secret Snowflake

A small, mobile-first site for a gift exchange. Friends enter a shared group passcode, add or edit a profile (name, allergies, an optional "Anything else?" note, two favorite colors, photos), and browse everyone else's profiles. Plain HTML, CSS and ES modules with no build step, so GitHub Pages can serve the repo root as is. Data lives in Firebase (Firestore for profiles, Cloud Storage for photos). The Firebase JS SDK 13.4.0 loads from the gstatic CDN.

First-time setup: see [SETUP.md](SETUP.md).

## File layout

- `index.html`: markup for the gate, list, profile, edit form, and photo lightbox
- `css/styles.css`: stationery theme (rose gingham on latte, library-card profiles with an arctic gingham band, favorite colors as outlined sparkle stars, washi-taped photo prints), mobile first (360 px and up)
- `fonts/`: self-hosted fonts, each family folder with its license file (`OFL.txt`, or `LICENSE.txt` for ABOAD; see Fonts below)
- `js/app.js`: gate, routing (`#/`, `#/p/<id>`, `#/edit/<id>`, `#/new`), and views
- `js/passcode.js`: derives the two keys (below) via `crypto.subtle` and keeps them in `sessionStorage`
- `js/backend.js`: all Firestore and Storage calls; loaded with `import()` only after the gate
- `js/firebase-config.js`: web config, plus `firestoreDatabaseId` (`secretsnowflake`), the named Firestore database the site uses against the real project (with `?emulator` it uses `(default)`, the only database the test harness loads rules into)
- `js/color.js`: hex validation and two-way color picker/text sync
- `js/image.js`: in-browser resize to at most 1600 px on the longest side, JPEG quality 0.85
- `firestore.rules`, `storage.rules`: security rules with the `REPLACE_WITH_PASSCODE_SHA256` and `REPLACE_WITH_PHOTOS_SHA256` placeholders
- `firebase.json`: emulator settings (127.0.0.1 only) and rules file locations
- `test/rules.test.mjs`: rules tests; `test/e2e.mjs`: browser test; `test/dev.mjs`: local dev runner; `test/rules-env.mjs`: shared helper

Data model: `groups/{G}/profiles/{id}` holds `name`, `allergies`, `color1`, `color2` (`#rrggbb`), `photos` (Storage paths) and `updatedAt`, plus the optional `notes` ("Anything else?", up to 500 chars; the site writes it only when it is filled in, and older profiles without it still display and save). Photos are stored at `photos/{S}/{profileId}/{photoId}.jpg`. `G` is the lowercase hex SHA-256 of the passcode; `S` is the lowercase hex SHA-256 of `photos:` followed by the passcode.

## Run locally against the emulator

The site needs iOS/iPadOS Safari 15.4 or later, or a current Chrome, Firefox or Edge: `<dialog>.showModal()`, `crypto.randomUUID()`, `SubmitEvent.submitter` and `dvh` units all arrived in Safari 15.4 (MDN browser-compat-data, https://github.com/mdn/browser-compat-data). It must be served over https or from 127.0.0.1/localhost, because `crypto.subtle` exists only in secure contexts.

Local development needs Node 20+, Java 21+ (for the Firestore emulator) and Python 3. Nothing talks to a real Firebase project: the project id is `demo-secretsnowflake`, and the emulators bind to 127.0.0.1 only.

```sh
npm install
npm run dev            # emulators + python3 -m http.server on 127.0.0.1:5500
# open http://127.0.0.1:5500/?emulator   passcode: let-it-snow (override with DEV_PASSCODE)
```

`?emulator` is honoured only on `127.0.0.1` or `localhost`. The dev runner injects both hashes of the dev passcode into the running emulator, so no hash is ever written to disk. Restart `npm run dev` before each e2e run: the emulator keeps data until it stops.

## Tests

```sh
npm test               # rules tests (Firestore + Storage) under the emulators
npx playwright install chromium-headless-shell
npm run dev &          # then, in another shell:
SHOTS_DIR=/tmp/shots npm run e2e
```

Playwright looks for its browsers in `~/.cache/ms-playwright` on Linux and `~/Library/Caches/ms-playwright` on macOS unless `PLAYWRIGHT_BROWSERS_PATH` is set. If the browsers were installed elsewhere, export the same `PLAYWRIGHT_BROWSERS_PATH` for both `npx playwright install` and `npm run e2e`. The e2e test reloads the Firestore rules in the running emulator for one step, so it needs `npm run dev` on the default ports (8080, 9199).

The rules tests cover these cases. The right `G` can create, update, get and list profiles, and the right `S` can upload, read, list and delete photos. A wrong passcode is denied everywhere. `S` used as a Firestore group id is denied, and `G` used as a Storage folder is denied, so neither key unlocks the other store. Paths outside the two trees are denied, and so is profile delete. Profiles with and without the optional `notes` are allowed. Bad profile shapes are denied (extra or missing fields, wrong types including a non-string `notes`, overlong text including `notes` over 500, bad hex, photo paths under another key, under `G`, or in another profile, more than 12 photos, a client-supplied `updatedAt`). Uploads other than `image/jpeg` (including SVG and PNG), object names other than `photos/{S}/{profileId}/{name}.jpg`, and uploads of 5 MB or more are denied.

The e2e test drives a 375x812 mobile viewport through these steps:

1. Gate (no SDK or emulator request before it is passed)
2. Wrong passcode message
3. Add a profile (with an "Anything else?" note)
4. Color sync, and bad hex + Save refused with a message
5. Multi-photo upload with resize; photo links contain `S` and never `G`
6. Lightbox
7. Edit and photo removal; the note shows on the profile and, truncated, on the card, and both favorite colors render as outlined stars
8. Reload persistence
9. Storage denial (simulated rules mismatch) shows a notice instead of the passcode screen
10. Firestore rules with a different photos hash (loaded into the emulator) refuse the save with "Saving was refused" and keep the user and the form
11. Leave
12. No horizontal scroll at 360 px
13. Missing `crypto.subtle` shows a clear message

## Security model

- Two keys are derived from the passcode in the browser: `G` for Firestore and `S` for Storage. Firestore allows access only when the path's `G` equals the passcode hash in its console rules; Storage allows access only when the path's `S` equals the photos hash in its console rules. Photo download links contain `S` but never `G`, so a forwarded link cannot unlock profiles. Everything else is denied by default ("if there isn't a rule allowing it, access at a path is denied", https://firebase.google.com/docs/rules/rules-language). The rules in this repo keep the placeholders, so the repo reveals neither the passcode nor its hashes.
- Firestore writes are validated: only the six required fields plus the optional `notes`, `name` 1-60 chars, `allergies` and `notes` up to 500, colors `#rrggbb`, up to 12 photo paths that must sit under `photos/{S}/` and the same profile, and `updatedAt` must be the server time. Profiles cannot be deleted from the site; remove one in the console.
- Storage writes need `contentType == 'image/jpeg'`, an object name `photos/{S}/{profileId}/{name}.jpg`, and a size under 5 MB. The site always uploads resized JPEGs.
- The Firebase web config is public by design, provided the API key is restricted to Firebase APIs (SETUP.md step 3, https://firebase.google.com/docs/projects/api-keys).

Known limits:

- Anyone who has the passcode, or `G`, can read and change every profile; `G` also reveals `S`, because profiles list their photo paths. Both keys sit in `sessionStorage` and in request paths, so treat them like the passcode.
- A short or guessable passcode can be brute-forced offline if either hash leaks (one SHA-256 per guess, no salt or stretching). This includes `S` from a forwarded photo link: cracking it yields the passcode, and with it `G`. Use a long passcode, such as four or more random words.
- There is no per-person ownership, no rate limiting, and no App Check. Any member can edit or vandalise any profile, and the last save wins.
- Rules cannot check what a file really contains, only its declared `contentType` and size. Photos left behind by a failed save or an aborted tab are not cleaned up automatically.
- Photos are shown through `getDownloadURL()` links, and each link contains `S`. Anyone who gets one (for example via long-press "Copy image" and a forward) can probably open that photo without the passcode, and with `S` can read, upload and delete every photo. A leaked link exposes photos only, not profiles. Still: do not forward photo links. This is an inference, not verified against a real project: https://firebase.google.com/docs/storage/web/download-files says only the SDK byte downloads (`getBlob()`, `getBytes()`) give "finer-grained access control via Firebase Security Rules". The site shows the links in `<img>` tags, so no bucket CORS setup is needed.

## Fonts

All fonts are served from `fonts/`; the site makes no request to Google Fonts or dafont.

- A Butterfly On a Daffodil by FancyFrenzy (headings and names): `fonts/ABOAD/AButterflyOnaDaffodil.ttf`, unmodified from https://dl.dafont.com/dl/?f=abutterflyonadaffodil, plus `AButterflyOnaDaffodil.woff2`, the same font recompressed with wawoff2 2.0.1. Source page and license note: https://www.dafont.com/abutterflyonadaffodil.font ("100% Free"; the author's note is quoted in `fonts/ABOAD/LICENSE.txt`). The font draws only basic Latin (no `"`, `^`, `_` or `` ` ``) plus a few symbols, and maps its accented letters to blank glyphs, so its `@font-face` has a `unicode-range` of the drawn glyphs. Accented letters, the curly apostrophe and non-Latin scripts fall back to Atkinson Hyperlegible scaled to 82% ("Hand Fallback"), then the system `cursive` font.
- Courier Prime (labels), SIL Open Font License 1.1: `fonts/CourierPrime/CourierPrime-Regular.ttf`, `CourierPrime-Bold.ttf` and `OFL.txt` from https://github.com/googlefonts/CourierPrime/blob/7fd585a/fonts/ttf/ and https://github.com/googlefonts/CourierPrime/blob/7fd585a/OFL.txt. The project publishes no woff2, so the official TTFs are used.
- Atkinson Hyperlegible (body text and inputs), SIL Open Font License 1.1: `fonts/AtkinsonHyperlegible/AtkinsonHyperlegible-Regular.woff2`, `AtkinsonHyperlegible-Bold.woff2` and `OFL.txt` from https://github.com/googlefonts/atkinson-hyperlegible/blob/1cb3116/fonts/webfonts/ and https://github.com/googlefonts/atkinson-hyperlegible/blob/1cb3116/OFL.txt.

## Rules syntax references

- Storage rules structure, `rules_version = '2'`, `match /b/{bucket}/o`, recursive `{path=**}` wildcards, get/list/create/update/delete: https://firebase.google.com/docs/storage/security/core-syntax
- Storage size and content-type condition `request.resource.size < 5 * 1024 * 1024 && request.resource.contentType.matches('image/.*')`: https://firebase.google.com/docs/storage/security/rules-conditions
- Firestore `request.resource.data` validation: https://firebase.google.com/docs/firestore/security/rules-conditions
- `is` type checks, functions, and `let` bindings: https://firebase.google.com/docs/rules/rules-language
- `keys()` on maps: https://firebase.google.com/docs/reference/rules/rules.Map; `hasOnly` and `hasAll` on lists: https://firebase.google.com/docs/reference/rules/rules.List
