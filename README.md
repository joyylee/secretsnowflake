# Secret Snowflake

A small, mobile-first site for a gift exchange. Friends enter a shared group passcode, add, edit or delete a profile (name, two favorite colors, allergies and dietary restrictions, an optional "Anything else?" note, up to 3 photos), and browse everyone else's profiles. Once the organizer saves the participant list, everyone also picks their name after the passcode, and after the organizer runs the draw each person sees "Your Secret Snowflake is <name>", linked to that person's profile. Anyone can also start a separate *room* with its own link and passcode (see Rooms below); without `?r=` in the address the site is the original group, unchanged. Plain HTML, CSS and ES modules with no build step, so GitHub Pages can serve the repo root as is. Data lives in Firebase (Firestore for profiles, Cloud Storage for photos). The Firebase JS SDK 13.4.0 loads from the gstatic CDN.

First-time setup: see [SETUP.md](SETUP.md).

## File layout

- `index.html`: markup for the gate, the name step, list (with your match), profile, edit form, organizer screen, the create-room and room-ready screens, and photo lightbox
- `css/styles.css`: stationery theme (brown ink on soft warm cream boxes and check-grey buttons over a buffalo check in the wool photo colours (grey, straw, brick, burnt orange) with a faint twill, rounded library-card profiles with a check band, favorite colors as outlined sparkle stars, check washi-taped photo prints, check-framed lightbox), mobile first (360 px and up)
- `fonts/`: the self-hosted heading font with its license file (see Fonts below)
- `js/app.js`: gate, name step, routing (`#/`, `#/p/<id>`, `#/edit/<id>`, `#/new`, `#/new/me` (my one profile: open it, or make it), `#/organizer`, `#/create`), and views; the same views serve the group and a room (`?r=`)
- `js/rooms.js`: room id, room keys, photo slot paths, and the create form's checks; `js/words.js`: the 2048-word list for suggested passcodes and organizer's codes; no DOM, no Firebase
- `js/app-check-config.js`: App Check switch (`enabled: false`) and the `REPLACE_WITH_RECAPTCHA_ENTERPRISE_SITE_KEY` placeholder (SETUP.md "Rooms" step 8)
- `js/passcode.js`: derives the two keys (below) via `crypto.subtle` and keeps them in `sessionStorage` (one slot for the group, one per room) until *Leave* or the tab closes (meanwhile the top bar shows "Signed in to the group · Leave", so a skipped passcode screen is not a surprise); its `sha256Hex` is shared with `js/draw.js`
- `js/draw.js`: the draw (a uniform random derangement, so nobody draws themselves) and the organizer key and proofs; no DOM, no Firebase
- `js/backend.js`: all Firestore and Storage calls; loaded with `import()` only after the gate
- `js/firebase-config.js`: web config, plus `firestoreDatabaseId` (`secretsnowflake`), the named Firestore database the site uses against the real project (with `?emulator` it uses `(default)`, the only database the test harness loads rules into)
- `js/color.js`: hex validation and two-way color picker/text sync
- `js/image.js`: in-browser resize to at most 1600 px on the longest side, JPEG quality 0.85
- `firestore-rooms.rules`: rules for the `(default)` database, which holds the rooms (no placeholders)
- `firestore.rules`, `storage.rules`: security rules with the `REPLACE_WITH_PASSCODE_SHA256`, `REPLACE_WITH_PHOTOS_SHA256` and `REPLACE_WITH_ORGANIZER_SHA256` placeholders
- `firebase.json`: emulator settings (127.0.0.1 only) and rules file locations
- `test/rules.test.mjs`: profile and photo rules tests; `test/meta.test.mjs`: participant list and draw rules tests; `test/rooms.test.mjs`, `test/rooms-backend.test.mjs`: rooms rules and the rooms backend; `test/draw.test.mjs`, `test/icons.test.mjs`, `test/room-form.test.mjs`: unit tests; `test/e2e.mjs`: browser test of profiles; `test/e2e-draw.mjs`: browser test of the organizer screen, name step, reveal and two-tab races; `test/e2e-rooms.mjs`: browser test of rooms; `test/dev.mjs`: local dev runner; `test/rules-env.mjs`: shared helper; `test/e2e-helpers.mjs`: helpers shared by the browser tests

Data model: `groups/{G}/profiles/{id}` holds `name`, `allergies`, `color1`, `color2` (`#rrggbb`), `photos` (Storage paths) and `updatedAt`, plus the optional `notes` ("Anything else?", up to 500 chars; the site writes it only when it is filled in, and older profiles without it still display and save) and the optional `participant` (the participant id of whoever picked their name and saved this as their own profile; rules that predate it refuse it, so the site then saves the profile without it). Photos are stored at `photos/{S}/{profileId}/{photoId}.jpg`. `G` is the lowercase hex SHA-256 of the passcode; `S` is the lowercase hex SHA-256 of `photos:` followed by the passcode.

The draw lives in two docs that any member can read and only the organizer code can write: `groups/{G}/meta/participants` (`people`: participant id to name, `profiles`: participant id to profile id, `rev`) and `groups/{G}/meta/draw` (`assignments`: giver id to receiver id, `participantsRev`, `rev`), plus `groups/{G}/meta/links` (`links`: participant id to profile id or `none`, `rev`), the organizer's hand links, kept apart so that changing one never touches the participants `rev` the draw is tied to. A draw counts only while its `participantsRev` equals the participants `rev`, so changing the list hides every match until the organizer draws again. Your chosen name (a participant id) is kept in `sessionStorage` as `snowflake.me`.

## Organizer

Open *Organizer* at the bottom of the list (or on the name step) and type the organizer code (SETUP.md step 7). The list starts from the saved participants plus one row per profile not linked yet; a profile whose name matches someone already on the list is not added again, so each person has at most one profile. If a name has several profiles, the newest is used. Names are trimmed; blank and duplicate names (ignoring case) are refused. If a profile is deleted, its link counts as no link: that person gets "Add my profile" and their Secret Snowflake sees "They haven't made a profile yet." until they add a new one, with no re-draw needed (members cannot change the list or the draw; the organizer's next save drops the link). The organizer code is cleared whenever you leave the organizer screen. The rows are plain text fields, so you can type the whole list before anyone has a profile (with no profiles the list starts empty), change or remove a prefilled name, and add people with *Add a person* (or Enter).

Which profile belongs to whom (for the match link, "Edit/Add my profile", the prefill and the delete warning) is decided in this order: the organizer's hand link; the person's own profile, made after picking their name; the link saved with the list; the newest profile tagged with their participant id; and last a profile with the same name (trimmed, ignoring case, newest first), skipping profiles that one of the others already gave to someone. A hand link to a profile that the rest of this order gives to someone else is ignored, so a hand link cannot take a profile away from its owner. So a name does not have to match: when Kat picks "Kat" and saves her profile as "Katherine" through "Add my profile", it is hers.

One profile per person: once you have picked your name, "Add my profile" (and "Add profile" above the list) makes your profile under an id made from your participant id (in a room, the profile tagged with it), so adding again opens the same profile, and "Add profile" goes away once you have one. Before the organizer has saved the list nobody picks a name, so the site cannot tell people apart and anyone can add any number of profiles; one per person holds only once the list is saved, and only in the site (the rules still let anyone with the passcode write any profile).

Your own profile only: once you have picked your name, only your profile (the one "Edit my profile" opens) shows *Edit this profile*, and a typed `#/edit/<id>` for someone else's profile opens your own profile instead (the list if you have none), so their edit and delete buttons are not reachable from the site. Before the organizer has saved the list, every profile shows *Edit this profile*, as nobody has picked a name. This is the same honor system as the name step: the site hides the buttons, but the rules still let anyone with the passcode edit or delete any profile (no per-person secret, see "Security model").

Each person's row has a *Profile* dropdown: *Auto* (shows what the order above picks), a profile by name (a name used twice shows its last update date; a profile that *Auto* gives to someone else on the list is theirs and is not offered), or *None* (show no profile for them, also to themselves). A stored hand link to someone else's profile (saved before this check, or written directly) shows as *Auto* with a note and counts as a change, so *Save profile links* appears and drops it. Rows added for profiles not on the list are named under the draw status, not reported as unsaved changes. Saving a profile never replaces a `participant` tag that names someone else on the list. With a name picked, a typed `#/new` also opens your one profile. *Save profile links* stores the choices in their own doc (`meta/links`), so they change nobody's match and need no re-draw; *Save list and draw* does not save them.

*Save list and draw* saves the list and then runs the draw right away, as two separate writes (the draw rules read the list as it was stored before the request). Once a draw is current, saving a changed list asks "Changing the list re-draws everyone's match. Continue?": OK saves and re-draws, Cancel saves nothing. Only names count as a change: a profile linked since the last save is matched by name anyway, so saving the same names says nothing was saved instead of re-drawing. If the list saved but the draw did not (for example, the connection dropped), the screen says so and offers *Run the draw*, which draws without a warning because nobody has a current match. *Re-draw* asks first, because it replaces everyone's match. If two tabs or devices save at the same moment, one save lands and the other says so instead of claiming a wrong code.

If the published Firestore rules predate the draw (no `meta` rules), reading the list is denied; the site then treats it as "no list yet" and opens the profiles as before, because only the profiles read decides whether the passcode works.

## Rooms

*Start a new room* on the passcode screen opens a form: an optional room name, a passcode (at least 12 characters; *Suggest* fills in 4 random words from a 2048-word list), the people taking part (one name per line, 2 to 30; spaces trimmed, blank lines and repeated names dropped), and the organizer's code (at least 5 words of 3+ letters or 24 characters, at least 10 different characters, and not containing the passcode; *Suggest* gives 6 random words, 66 bits, because members can test guesses against the draw records offline). *Start the room* creates the room, saves the names as its participant list, signed with the organizer's code, and runs the first draw, so everyone sees their match as soon as they pick their name. If saving the names or the draw fails, the next screen says which and offers *Run the draw*, which saves what is missing (the same names, then the draw). The next screen shows the link, the passcode and the organizer's code once, with *Copy* buttons and the closing date: nothing can recover a lost passcode or code. The link is `?r=<room id>&name=<room name>`; the name is only a label in the link.

A room works like the group: the link plus the passcode open it, everyone picks their name ("That's me"), adds a profile with up to 3 photos, and the room's *Organizer* screen takes the room's organizer's code to change the list (which re-draws, with the same warning as the group) or re-draw. The list says "This room closes on <date>" (55 days after it was started); after that the passcode screen says the room has closed. A room holds at most 20 profiles, deleted ones included, and at most 25 rooms can be started per UTC day (firestore-rooms.rules). Your name is remembered on that browser for that room (`localStorage`) until you tap *Leave*, so you only type the passcode next time. In a room with a participant list, as in the group, only your own profile shows *Edit this profile*, and the list shows *Add my profile* or *Edit my profile* instead of *Add profile*. Room profile ids come from the room's counter, so one profile per person rests on the `participant` tag: *Add my profile* opens the profile tagged with your id if there is one. The room's organizer screen has the same *Profile* dropdowns, stored in `rooms/{G}/meta/links`.

Rooms need the one-time setup in SETUP.md "Rooms" before the first room is started; until then *Start the room* says the server refused it.

## Run locally against the emulator

The site needs iOS/iPadOS Safari 15.4 or later, or a current Chrome, Firefox or Edge: `<dialog>.showModal()`, `crypto.randomUUID()`, `SubmitEvent.submitter` and `dvh` units all arrived in Safari 15.4 (MDN browser-compat-data, https://github.com/mdn/browser-compat-data). It must be served over https or from 127.0.0.1/localhost, because `crypto.subtle` exists only in secure contexts.

Local development needs Node 20+, Java 21+ (for the Firestore emulator) and Python 3. Nothing talks to a real Firebase project: the project id is `demo-secretsnowflake`, and the emulators bind to 127.0.0.1 only.

```sh
npm install
npm run dev            # emulators + python3 -m http.server on 127.0.0.1:5500
# open http://127.0.0.1:5500/?emulator   passcode: let-it-snow (override with DEV_PASSCODE)
# organizer code: snowy-owl-dev-organizer (override with DEV_ORGANIZER_CODE)
DEV_ROOMS=1 npm run dev   # the same, with the rooms rules loaded instead of the group's
```

`?emulator` is honoured only on `127.0.0.1` or `localhost`. The dev runner injects the hashes of the dev passcode and the dev organizer code into the running emulator, so no hash is ever written to disk. The emulator holds one Firestore ruleset at a time, so `npm run dev` loads the group's rules and `DEV_ROOMS=1` the rooms rules. The emulator keeps data until it stops; the e2e scripts clear its Firestore data first, so they can run again without a restart.

## Tests

```sh
npm test               # all unit and rules tests (draw, icons, meta, room-form, rooms-backend, rooms, rules) under the emulators
npx playwright install chromium-headless-shell
npm run dev &          # then, in another shell:
SHOTS_DIR=/tmp/shots npm run e2e   # test/e2e.mjs, then test/e2e-draw.mjs, then test/e2e-rooms.mjs
```

Playwright looks for its browsers in `~/.cache/ms-playwright` on Linux and `~/Library/Caches/ms-playwright` on macOS unless `PLAYWRIGHT_BROWSERS_PATH` is set. If the browsers were installed elsewhere, export the same `PLAYWRIGHT_BROWSERS_PATH` for both `npx playwright install` and `npm run e2e`. The e2e tests reload the Firestore rules in the running emulator, so they need `npm run dev` on the default ports (8080, 9199). `test/e2e-draw.mjs` reloads them with the dev organizer code, and `test/e2e-rooms.mjs` loads the rooms rules and puts the group's back at the end. All three use a 375x812 viewport; set `E2E_WIDTH` and `E2E_HEIGHT` (for example `E2E_WIDTH=360 E2E_HEIGHT=740 npm run e2e`) to run them at another size.

The rules tests cover these cases. The right `G` can create, update, get, list and delete profiles, and the right `S` can upload, read, list and delete photos. A wrong passcode is denied everywhere. `S` used as a Firestore group id is denied, and `G` used as a Storage folder is denied, so neither key unlocks the other store. Paths outside the two trees are denied, and so is deleting a profile with a wrong key. Profiles with and without the optional `notes` and `participant` are allowed; a `participant` that is empty, over 40 characters, not `[A-Za-z0-9]` or not a string is denied (also in the rooms rules). The hand links doc (`meta/links`, group and rooms) is readable with `G` and writable only with the organizer proof for `links`: a proof read from the participants or draw doc, or from an earlier links rev, does not sign it, a links proof does not sign the participants or draw doc, a wrong code or `G` is denied, it cannot be deleted, and bad shapes (not a map, over 30 entries, bad ids, extra fields, client time, in a room the wrong `expireAt`) are denied. Bad profile shapes are denied (extra or missing fields, wrong types including a non-string `notes`, overlong text including `notes` over 500, bad hex, photo paths under another key, under `G`, or in another profile, more than 3 photos, a client-supplied `updatedAt`). Uploads other than `image/jpeg` (including SVG and PNG), object names other than `photos/{S}/{profileId}/{name}.jpg`, and uploads of 5 MB or more are denied.

The e2e test drives a 375x812 mobile viewport through these steps:

1. Gate (no SDK or emulator request before it is passed)
2. Wrong passcode message
3. Add a profile (with an "Anything else?" note)
4. Color sync, and bad hex + Save refused with a message
5. Multi-photo upload with resize; photo links contain `S` and never `G`
6. Lightbox
7. Edit and photo removal; the note shows on the profile and, truncated, on the card, and both favorite colors render as outlined stars (on the card with the hidden text "Favorite colors #xxxxxx and #yyyyyy" for screen readers); form, profile and card follow the order name, colors, allergies, note, photos
8. Photo cap of 3, including a legacy profile with 5 photos and two quick picks in a row
9. Reload persistence, with "Signed in to the group · Leave" in the top bar
10. Storage denial (simulated rules mismatch) shows a notice instead of the passcode screen; a form error on the edit screen replaces it, and it is cleared on the next view
11. Firestore rules with a different photos hash (loaded into the emulator) refuse the save with only "Saving was refused" and keep the user and the form; rules with a rotated passcode send the same Save to the passcode screen with "That passcode did not work"
12. Leave
13. No horizontal scroll at 360 px
14. Missing `crypto.subtle` shows a clear message
15. Delete profile (edit screen of a saved profile only): the confirm names the person; Cancel keeps it; OK removes the card, the profile doc and its photo files; rules published before deletes existed refuse it with "Not deleted", keep the user signed in, and leave the profile and its photos intact ("Nothing was changed."); a photo file that cannot be deleted does not stop the profile delete

`test/e2e-draw.mjs` drives the same viewport through the draw:

1. No participant list yet: the passcode opens the list as before, with no name step
2. Organizer screen prefill (one row per profile, the second profile of the same name left out, names as text), Add, and *Save list and draw* refusing a blank name, a duplicate, no code and a wrong code, with nothing stored
3. The first *Save list and draw* saves the list and draws a derangement of it, with no warning; the draw message has its own line under the button
4. Name dropdown of the participants; every participant sees exactly their stored match ("Your Secret Snowflake is X", linked to X's profile, or "X. They haven't made a profile yet."), and "Edit my profile" or "Add my profile". Di adds her profile after the draw: it gets the id `p<her participant id>` and her tag, "Add profile" points to `#/new/me` and then goes away, and adding again opens the same profile. Her own profile shows *Edit this profile*; Bo's does not, and a typed `#/edit/<Bo's profile>` opens hers instead
5. A profile linked since the save is not a change: saving the same names saves and draws nothing. Adding a name warns "Changing the list re-draws everyone's match. Continue?"; Cancel saves nothing, OK saves and re-draws and the member sees the new match
6. A draw that fails after the list saved (a simulated lost connection) shows a clear message and *Run the draw*; meanwhile members see "Draw not started yet" and a removed person goes back to the name step; *Run the draw* draws without a warning
7. Re-draw asks for the code, then warns first; Cancel keeps the draw, OK replaces it
8. Two tabs: a stale tab's save replaces the newer list and says so; two saves at the same moment never report a wrong code; 10 rounds each of simultaneous list and draw writes always land in rev order (observed: the second write is refused with `permission-denied`, not retried)
9. A profile linked to someone else is not matched by name to another participant; a typed `#/edit/<id>` of someone else's profile by a person with no profile lands on the list; deleting your own drawn profile warns first, leaves the list and draw docs unchanged, shows their giver "They haven't made a profile yet.", gives them "Add my profile", and shows them without a profile on the organizer screen
10. Links that do not match names: Kat's "Katherine" (made through "Add my profile") reaches Mo's reveal and Lee's tagged "Leland" reaches Kat's; a typed `#/new` opens Kat's profile; nobody but their owner is offered "Katherine", "Leland" or Mo's name-matched "Mo"; the suggested "Mystery Elf" row is named under the draw status, not reported as unsaved changes; on the organizer screen *Auto* shows those, a wrong code saves no links, and *Save profile links* (Lee to an odd profile, Mo to *None*) leaves the list and draw docs unchanged; everyone keeps their match, the odd profile is linked, *None* hides Mo's profile; setting Lee back to *Auto* links "Leland" again. Then Bo's untagged profile (linked by the list) and Cy's untagged own-id profile are not offered to Di; a stored hand link from Di to Bo's (tagged) profile is ignored: Di gets *Add my profile*, Bo's reveal of Di shows no profile, and the organizer screen shows Di as *Auto* with a note and *Save profile links*, which drops it
11. With no profiles the organizer types every name and the first save draws
12. Rules that predate the `participant` tag: *Add my profile* still saves, without the tag, under the person's own id, and it is still theirs
13. Rules without the participant, draw and links rules (published before the draw) still let the right passcode open the list, with no name step, and *Save profile links* says the rules are out of date; a wrong passcode is still refused

`test/e2e-rooms.mjs` drives the same viewport through rooms:

1. *Start a new room* from the gate; suggested passcode and organizer's code come from the wordlist; nothing is sent before *Start the room*; a short passcode, fewer than 2 names, a code containing the passcode and a short code are refused
2. The organizer's code suggestion is 6 words; a code with under 10 different characters is refused. The room is created for 55 days with the trimmed, de-duplicated names and its first draw; the link, passcode, organizer's code and closing date show once; *Copy* works
3. Leaving the room-ready screen empties its link, passcode and code fields, both on a route change and on `pagehide` (dispatched directly, since Playwright cannot be relied on to use the back/forward cache)
4. The link opens a room gate; a wrong passcode is refused; the name step lists the owner's names; "That's me" is remembered on the browser, and Ann sees her match from the first draw
5. *Add my profile* with photos in slots 0 and 1 (links carry `S`, never `G`); another member sees no edit button on it and adds their own; a new tab skips the name step
6. Editing reuses a freed photo slot and shows the new photo, not a cached old one
7. The room's *Organizer* screen keeps the first draw current when only profile links changed, refuses a wrong code on *Re-draw* with the room message, and with the owner's code saves an added name and re-draws after the warning; each member sees their match
8. Cy saves "Cyrus" through *Add my profile* (tagged with Cy's id); adding again opens it (the counter stays); Cy's giver links to it. Di is offered only the untagged "Snow Elf"; the organizer hand-links her to it and sets Cy to *None* (`meta/links` with the room's `expireAt`, list and draw unchanged): Di's giver links to it and Cy's giver sees no profile. A stored hand link from Di to Bo's profile is ignored (Di gets *Add my profile*) and shows as *Auto* with a note; with both back to *Auto*, saving drops it and saves empty links
9. Deleting a room profile removes it and its photo; a full room (20) says so; rooms rules without the participant, draw and links rules still open the room with the right passcode (no name step), and a wrong one is still refused
10. App Check: no App Check or reCAPTCHA request while it is off; with the flag on but the placeholder key it is not started and a warning is logged; with the flag and a key it starts before the first Firestore request
11. Without `?r=` the group is unaffected (its gate, its profile, its keys); with the group's rules loaded, *Start the room* says rooms are not set up
12. If the names or the first draw fail to save at *Start the room* (simulated lost connection), the room-ready screen says which and *Run the draw* saves what is missing
13. The 26th room of the day, a closed room and a cut-off link each get their own message

## Security model

- Two keys are derived from the passcode in the browser: `G` for Firestore and `S` for Storage. Firestore allows access only when the path's `G` equals the passcode hash in its console rules; Storage allows access only when the path's `S` equals the photos hash in its console rules. Photo download links contain `S` but never `G`, so a forwarded link cannot unlock profiles. Everything else is denied by default ("if there isn't a rule allowing it, access at a path is denied", https://firebase.google.com/docs/rules/rules-language). The rules in this repo keep the placeholders, so the repo reveals neither the passcode nor its hashes.
- Firestore writes are validated: only the six required fields plus the optional `notes` and `participant`, `name` 1-60 chars, `allergies` and `notes` up to 500, colors `#rrggbb`, up to 3 photo paths that must sit under `photos/{S}/` and the same profile, and `updatedAt` must be the server time. The rules let anyone with the passcode delete any profile (the same trust as editing; once a name is picked, the site offers *Delete profile* only on your own); the site deletes the profile first, then its photos, so rules that refuse the delete leave everything as it was; a photo that fails to delete is left behind unreferenced, like photos from a failed save. The participant list, draw and links docs cannot be deleted.
- Storage writes need `contentType == 'image/jpeg'`, an object name `photos/{S}/{profileId}/{name}.jpg`, and a size under 5 MB. The site always uploads resized JPEGs.
- Rooms (firestore-rooms.rules, `(default)` database): the room id `R` (128 random bits, in the link) and the passcode give `G = sha256('group:' + R + ':' + passcode)` and `S = sha256('photos:' + R + ':' + passcode)`, so neither key can be cracked offline without the link. Storage serves `r/{S}/...` only while `photoKeys/{S}` is live. Each room's draw is signed with its own organizer's code, whose key no visitor can read. The rules cap rooms per day, profiles per room and photo slots and size (rooms-design/spike/RESULT.md).
- "My profile" in the group and in a room is a convenience, not security: the browser remembers which name is yours, hides *Edit this profile* on other people's profiles and sends a typed `#/edit/<id>` of theirs to your own profile, but anyone with the passcode can pick another name, leave the list unsaved, or write to Firestore directly, and the rules let them edit or delete any profile (there is no per-person secret). Picking a name is the same honor system.
- App Check (reCAPTCHA Enterprise) is wired in but off (`js/app-check-config.js`). Turn it on, and enforce it in the console only after that version is live (SETUP.md "Rooms" step 8).
- The Firebase web config is public by design, provided the API key is restricted to Firebase APIs (SETUP.md step 3, https://firebase.google.com/docs/projects/api-keys).

Known limits:

- Anyone who has the passcode, or `G`, can read and change every profile; `G` also reveals `S`, because profiles list their photo paths. Both keys sit in `sessionStorage` and in request paths, so treat them like the passcode.
- A short or guessable passcode can be brute-forced offline if either hash leaks (one SHA-256 per guess, no salt or stretching). This includes `S` from a forwarded photo link: cracking it yields the passcode, and with it `G`. Use a long passcode, such as four or more random words.
- The name step is an honor system: anyone with the passcode can pick any name, and with it see that person's match (and read the whole draw from Firestore). It keeps an honest group from spoiling the surprise by accident, nothing more.
- One profile per person is kept by the site, not the rules: anyone with the passcode can still write any profile id or `participant` tag, and before the organizer saves the list nobody picks a name, so nothing limits how many profiles one person adds. The `participant` tag is the same honor system as picking a name.
- There is no per-person ownership and no rate limiting beyond the rooms caps, and App Check is off until you turn it on. Any member can edit, delete or vandalise any profile (the site only hides the buttons on other people's), and the last save wins.
- Rules cannot check what a file really contains, only its declared `contentType` and size. Photos left behind by a failed save or an aborted tab are not cleaned up automatically.
- Photos are shown through `getDownloadURL()` links, and each link contains `S`. Anyone who gets one (for example via long-press "Copy image" and a forward) can probably open that photo without the passcode, and with `S` can read, upload and delete every photo. A leaked link exposes photos only, not profiles. Still: do not forward photo links. This is an inference, not verified against a real project: https://firebase.google.com/docs/storage/web/download-files says only the SDK byte downloads (`getBlob()`, `getBytes()`) give "finer-grained access control via Firebase Security Rules". The site shows the links in `<img>` tags, so no bucket CORS setup is needed.

## Fonts

- Berky by Banana Jim (headings and names): `fonts/Berky/BERKY.ttf`, unmodified from https://dl.dafont.com/dl/?f=berky, plus `BERKY.woff2`, the same font recompressed with wawoff2 2.0.1. Source page: https://www.dafont.com/berky.font ("Free for personal use"; the author's note and file hashes are in `fonts/Berky/LICENSE.txt`). The font draws basic Latin letters, digits and most ASCII punctuation (not `"`, `&`, `[`, `]`, `^`, `_`, `` ` ``, `{`, `|`, `}`), and maps its accented letters to blank glyphs, so its `@font-face` has a `unicode-range` of the drawn glyphs. Everything else falls back to an installed bold Helvetica Neue, Helvetica, Arial, Roboto or Noto Sans scaled to 92% ("Hand Fallback", `local()` only), then the body stack.
- Everything else (body, labels, inputs, buttons) uses the system stack `"Helvetica Neue", Helvetica, Arial, sans-serif`. Helvetica is a commercial font, so no font file is shipped for it. Apple devices have Helvetica Neue; Windows has Arial; Android usually has neither and shows its default sans-serif (Roboto).

The site makes no font request to Google Fonts, dafont or any other host.

## Rules syntax references

- Storage rules structure, `rules_version = '2'`, `match /b/{bucket}/o`, recursive `{path=**}` wildcards, get/list/create/update/delete: https://firebase.google.com/docs/storage/security/core-syntax
- Storage size and content-type condition `request.resource.size < 5 * 1024 * 1024 && request.resource.contentType.matches('image/.*')`: https://firebase.google.com/docs/storage/security/rules-conditions
- Firestore `request.resource.data` validation: https://firebase.google.com/docs/firestore/security/rules-conditions
- `is` type checks, functions, and `let` bindings: https://firebase.google.com/docs/rules/rules-language
- `keys()` on maps: https://firebase.google.com/docs/reference/rules/rules.Map; `hasOnly` and `hasAll` on lists: https://firebase.google.com/docs/reference/rules/rules.List
