# Setup (about 15 minutes)

1. **Create a Firebase project.** Go to https://console.firebase.google.com, choose *Add project*, and follow the steps. Google Analytics is not needed.
2. **Register a web app and paste its config.** In *Project settings > General > Your apps*, add a Web app (no Hosting needed). Copy the `firebaseConfig` values into `js/firebase-config.js`, replacing every `PASTE_...` value. These values may be committed, but only under a condition: "If your app's setup follows the above guidelines, then API keys restricted to Firebase services do not need to be treated as secrets, and it's safe to include them in your code or configuration files" (https://firebase.google.com/docs/projects/api-keys). Step 3 makes sure the key is restricted.
3. **Check the API key restriction.** The same page says "For all API keys in your project, it's critical that you make sure they have appropriate API restrictions and limits", and that keys Firebase creates for you get "API Restrictions" applied automatically. Confirm it: open *APIs & Services > Credentials* in the Google Cloud console (https://console.cloud.google.com/apis/credentials), select this project, and open the key whose value matches `apiKey` (usually *Browser key (auto created by Firebase)*). Under *API restrictions*, *Restrict key* must be selected. Keep the list Firebase created; only check that it contains `firestore.googleapis.com`, `datastore.googleapis.com` and `firebasestorage.googleapis.com`. If you build the list by hand, add those three plus the two the page requires for all products, `firebase.googleapis.com` and `logging.googleapis.com`. The page marks `firebaserules.googleapis.com` as "Required only if you're using the Firebase API key with third-party tools or direct REST access"; the site uses only the Firebase web SDK, so it is not needed (inference). Never add the Gemini Developer API to this key. Leave *Application restrictions* at *None*: a *Websites* restriction checks the HTTP referrer, and `index.html` sends none (`<meta name="referrer" content="no-referrer">`), so it would block the site (inference; not tested on a live project).
4. **Upgrade to the Blaze plan (needed for Storage).** "To use Cloud Storage for Firebase, your Firebase project must be on the pay-as-you-go Blaze pricing plan", starting February 3, 2026 (https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024). New buckets (`*.firebasestorage.app`) get the Google Cloud "Always Free" tier only in US-CENTRAL1, US-EAST1 and US-WEST1, so pick one of those and set a budget alert.
5. **Enable Firestore.** *Build > Firestore Database > Create database*, production mode, with database ID `secretsnowflake` (the site connects to that ID, set as `firestoreDatabaseId` in `js/firebase-config.js`; change both together). By default the SDKs connect to `(default)`, and a named database must be selected by ID (https://firebase.google.com/docs/firestore/manage-databases#access_a_named_database_with_a_client_library).
6. **Enable Storage.** *Build > Storage > Get started*, production mode, a US region from step 4.
7. **Compute the hashes.** Pick the group passcode (long is better: 4+ random words). Leading and trailing spaces are ignored by the site, so do not include them. The *passcode hash* unlocks profiles; the *photos hash* unlocks photos and is the one that shows up in photo links.

   ```sh
   printf %s 'your passcode here' | sha256sum                # passcode hash (Linux)
   printf %s 'photos:your passcode here' | sha256sum         # photos hash (Linux)
   printf %s 'your passcode here' | shasum -a 256            # passcode hash (macOS)
   printf %s 'photos:your passcode here' | shasum -a 256     # photos hash (macOS)
   ```

   Type `photos:` exactly, with no space before the passcode. Each command prints a 64-character hex value followed by ` -`; copy only the hex. Do not save either hash in this repo.

   Then pick the *organizer code*, which only you (the organizer) type, to save the participant list and run the draw. Make it long and random (4+ random words) and different from the group passcode: anyone with the passcode can read the draw records and try guesses against them offline, so a short or reused code can be cracked. Leading and trailing spaces are ignored. Compute the *organizer hash*:

   ```sh
   printf %s 'organizer:your organizer code here' | sha256sum       # organizer hash (Linux)
   printf %s 'organizer:your organizer code here' | shasum -a 256   # organizer hash (macOS)
   ```

   Type `organizer:` exactly, with no space before the code. Do not save the organizer hash or the code in this repo, and do not share them. You type the code on the *Organizer* screen: after the passcode, tap the small *Organizer* button at the bottom of the list (or of the "Who are you?" name step), or open `#/organizer` on the site's address.
8. **Paste the rules.** Edit only the console copies; keep the placeholders in the repo files.
   - `firestore.rules`: replace `REPLACE_WITH_PASSCODE_SHA256` with the passcode hash, `REPLACE_WITH_PHOTOS_SHA256` with the photos hash, and `REPLACE_WITH_ORGANIZER_SHA256` with the organizer hash. Rules are set per database (https://firebase.google.com/docs/firestore/manage-databases#set_up_security_rules): in *Firestore Database*, select the `secretsnowflake` database, then paste the whole file into its *Rules* tab and click *Publish*.
   - `storage.rules`: replace `REPLACE_WITH_PHOTOS_SHA256` with the photos hash (not the passcode hash). Paste it into *Storage > Rules* and click *Publish*.
   - If the site accepts the passcode but says "Photos are blocked", the Storage rules hash is wrong. If it says "That passcode did not work" for the right passcode, the passcode hash in the Firestore rules is wrong. If saving a profile says "Saving was refused", the published Firestore rules reject it: with photos, the photos hash in the Firestore rules differs from the one in the Storage rules; with something in "Anything else?", the published rules are older than the site (see "After updating the site" below). If the *Organizer* screen says "That organizer code did not work" for the right code, the organizer hash in the Firestore rules is wrong or the rules are out of date.
9. **Authorized domains: nothing to do.** That list lives under *Authentication > Settings* and governs sign-in redirects (https://firebase.google.com/docs/auth/web/redirect-best-practices). This site does not use Firebase Authentication.
10. **Try it locally** against your real project: `python3 -m http.server 5500 --bind 127.0.0.1` in this folder, then open http://127.0.0.1:5500/ (without `?emulator`). Use 127.0.0.1, not your computer's LAN address: the browser allows the passcode check only on https or localhost.
11. **Publish via GitHub Pages (only once you choose to).** Push this folder as the repo root (the local branch is already `main`) and enable Pages for the `main` branch. `node_modules/` is ignored by `.gitignore`. Share the link and passcode with your friends separately.

**After updating the site, re-publish `firestore.rules`.** When a new version of the site changes `firestore.rules` (for example the optional "Anything else?" field, `notes`), repeat step 8 for the Firestore rules on the `secretsnowflake` database with the same passcode, photos and organizer hashes. Until you do, saving a profile with something in "Anything else?" shows "Saving was refused"; profiles with that box empty still save. The same goes for deleting profiles, which the Firestore rules allow only from the version with *Delete profile*: until you re-publish, *Delete profile* says "Not deleted" and leaves the profile and its photos as they were. The rules changed again with the *Profile* dropdowns on the organizer screen (`meta/links`) and the `participant` tag on profiles: until you re-publish `firestore.rules`, *Save profile links* says the published rules are older than the profile links, and profiles are saved without the tag (the site retries without it; in the group a profile made through "Add my profile" is still found through its own id). If rooms are on, re-publish `firestore-rooms.rules` to `(default)` too ("Rooms" step 2): room profiles have no own id, so until then they are saved untagged, *Add my profile* cannot find a profile whose name differs from the person's (so that person can end up with a second one), and *Save profile links* in a room says the room rules are out of date.

The 3-photo limit is also in `firestore.rules`. The site already stops at 3 photos, but only the re-published rules enforce the limit on the server; until then the old rules accept up to 12. Profiles that already have more than 3 photos still display. Their owner is asked to remove photos down to 3 before the profile can be saved again.

To change the passcode later, repeat steps 7 and 8. Old profiles and photos stay under the old hashes and are no longer visible.

To change the organizer code, compute the new organizer hash as in step 7 and re-publish the Firestore rules with it (step 8). The saved participant list and draw stay as they are; only the new code can change them.

## Rooms (only when you turn rooms on; nothing here is needed for the existing group)

Rooms let anyone start their own group from a link (`?r=...`) plus a passcode, with no work per room. Their data goes in the project's `(default)` Firestore database, because "Storage Security Rules can only access documents from the default Cloud Firestore database when multiple databases are active" (https://firebase.google.com/docs/storage/security/rules-conditions), and Storage checks each room photo against `photoKeys/{S}`. The existing group stays in the `secretsnowflake` database with `firestore.rules`. A room expires 55 days after it is created: the site sends 55 days, and the rules allow at most 60, which leaves room for a phone clock that runs fast. Do these steps in this order, before the first room is created.

1. **Find or create the `(default)` database.** Look at the database list in *Firestore Database* (or run `gcloud firestore databases list`, https://firebase.google.com/docs/firestore/manage-databases). If `(default)` is listed, use it; otherwise create it there, production mode, in the same US region as Storage.
2. **Publish `firestore-rooms.rules` to `(default)`.** Select the `(default)` database, paste the whole file into its *Rules* tab and click *Publish*. It has no placeholders; nothing in it is secret.
3. **Re-publish `storage.rules`.** It now also has the `r/` rooms block. Replace `REPLACE_WITH_PHOTOS_SHA256` with the same photos hash as before (step 7). The first publish asks for permission for Storage to read Firestore; accept it, or every room photo is refused.
4. **Turn Storage soft delete off, before the first upload.** Soft delete is on by default for new buckets and keeps billing deleted and overwritten objects, which would remove the cost bound (https://docs.cloud.google.com/storage/docs/soft-delete). Run `gcloud storage buckets update --clear-soft-delete gs://BUCKET_NAME` (BUCKET_NAME is `storageBucket` in `js/firebase-config.js`), or in the Cloud console open the bucket, *Protection* tab, *Soft delete policy*, *Disable* (https://docs.cloud.google.com/storage/docs/disable-soft-delete). Leave Object Versioning off (the default).
5. **Delete room photos after 60 days.** Save this as `lifecycle.json` and run `gcloud storage buckets update gs://BUCKET_NAME --lifecycle-file=lifecycle.json` (https://docs.cloud.google.com/storage/docs/managing-lifecycles). `matchesPrefix` keeps the existing group's `photos/` out of it. The command replaces any lifecycle rules the bucket already has.

   ```json
   {"lifecycle": {"rule": [{"action": {"type": "Delete"}, "condition": {"age": 60, "matchesPrefix": ["r/"]}}]}}
   ```

   Age counts from each upload, so a photo added on the room's last day can outlive the room by up to 60 days. The rules stop serving it when the room expires.
6. **Delete expired room data (TTL), on `(default)` only.** Add TTL policies on the field `expireAt` for the collection groups `rooms`, `profiles` and `meta`: `gcloud firestore fields ttls update expireAt --collection-group=rooms --enable-ttl`, then the same with `profiles` and `meta` (https://firebase.google.com/docs/firestore/ttl). Without `--database` the command targets `(default)` (inference; unverified). TTL "does not delete subcollections", which is why profiles and meta docs carry their own `expireAt`; deletion is "typically within 24 hours" of expiry, and the rules lock a room at its expiry anyway.
   - **Never add a TTL policy to `photoKeys`.** An expired photoKey stops a new room from taking over its photo key and the old room's photos that are still stored. The rules give clients no way to change or delete one, and they are tiny (at most 25 a day).
   - `limits/rooms` is one document; it needs no TTL.
7. **Set a budget alert** if you have not already (Setup step 4). The rules cap rooms at 25 a day, 20 profiles a room and 3 photos of under 1.5 MB each, about 266 GiB of photos at most (rooms-design/spike/RESULT.md, "Cost bound"); downloads are not capped.
8. **App Check (after the site sends App Check tokens).** The site sends tokens only once you turn it on in `js/app-check-config.js`; it ships with `enabled: false`.
   - In the Google Cloud console, create a reCAPTCHA Enterprise key of type *Web* for the site's domain (for GitHub Pages, `<user>.github.io`), with *Use checkbox challenge* left unselected, and never add `localhost` to it (https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider).
   - In the Firebase console, *App Check*, register the web app with the reCAPTCHA Enterprise provider and that key.
   - In `js/app-check-config.js`, replace `REPLACE_WITH_RECAPTCHA_ENTERPRISE_SITE_KEY` with the key's site key (every visitor's browser receives it, like the web config, so it is not a secret) and set `enabled: true`. The site then starts App Check before any Firestore or Storage call, as the page above requires. Publish that version of the site.
   - Do not enforce yet: enforcement is per product, not per database, so it would also refuse the existing group, and "all unverified requests to that product will be rejected" (https://firebase.google.com/docs/app-check/enable-enforcement). Once the site version with App Check is live and the App Check metrics show its requests as verified, enforce it for Cloud Firestore and Cloud Storage. It can take up to 15 minutes to take effect.

**Emergency stop.** To stop all rooms at once, publish this to the `(default)` database's *Rules* tab; the existing group keeps working:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

To stop room photos as well, re-publish `storage.rules` with the whole `match /r/{s}/{p}/{f} { ... }` block removed (keep the `photos/` block, with its hash, for the existing group). Publish the files from this repo again to undo.

**Each room's organizer code** is chosen by whoever starts the room and is never pasted into any rules.
- **What is stored.** The room stores ORG, which is `sha256('organizer:' + room id + ':' + code)` and is the signing key for that room's participant list and draw. It is kept in `rooms/{G}/meta/organizer`, which the rules let no visitor read or change.
- **Who can see it.** You, as a project owner, can read and edit it in the console, just as you can see the legacy organizer hash pasted into `firestore.rules`. The rules cannot hide it from project owners.
- **A lost code cannot be recovered.** The site cannot recover a lost organizer code. The room can still be used, but its participant list and draw stay as they are.
- **Use a strong code.** Use the suggested 6 random words, or another long, random code that differs from the room passcode; the site refuses codes under 5 words (or 24 characters) or with fewer than 10 different characters. Anyone with the room link and passcode can read the draw records and try guesses against them offline, just like the group's organizer code (step 7).
