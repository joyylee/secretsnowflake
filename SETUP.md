# Setup (about 15 minutes)

1. **Create a Firebase project.** Go to https://console.firebase.google.com, choose *Add project*, and follow the steps. Google Analytics is not needed.
2. **Register a web app and paste its config.** In *Project settings > General > Your apps*, add a Web app (no Hosting needed). Copy the `firebaseConfig` values into `js/firebase-config.js`, replacing every `PASTE_...` value. These values may be committed, but only under a condition: "If your app's setup follows the above guidelines, then API keys restricted to Firebase services do not need to be treated as secrets, and it's safe to include them in your code or configuration files" (https://firebase.google.com/docs/projects/api-keys). Step 3 makes sure the key is restricted.
3. **Check the API key restriction.** The same page says "For all API keys in your project, it's critical that you make sure they have appropriate API restrictions and limits", and that keys Firebase creates for you get "API Restrictions" applied automatically. Confirm it: open *APIs & Services > Credentials* in the Google Cloud console (https://console.cloud.google.com/apis/credentials), select this project, and open the key whose value matches `apiKey` (usually *Browser key (auto created by Firebase)*). Under *API restrictions*, *Restrict key* must be selected, and the list must include `firestore.googleapis.com`, `datastore.googleapis.com`, `firebasestorage.googleapis.com` and `firebaserules.googleapis.com` (the page's required list for Cloud Firestore and Cloud Storage). If you choose *Restrict key* yourself, add those four. Never add the Gemini Developer API to this key. Leave *Application restrictions* at *None*: a *Websites* restriction checks the HTTP referrer, and `index.html` sends none (`<meta name="referrer" content="no-referrer">`), so it would block the site (inference; not tested on a live project).
4. **Upgrade to the Blaze plan (needed for Storage).** "To use Cloud Storage for Firebase, your Firebase project must be on the pay-as-you-go Blaze pricing plan", starting February 3, 2026 (https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024). New buckets (`*.firebasestorage.app`) get the Google Cloud "Always Free" tier only in US-CENTRAL1, US-EAST1 and US-WEST1, so pick one of those and set a budget alert.
5. **Enable Firestore.** *Build > Firestore Database > Create database*, production mode.
6. **Enable Storage.** *Build > Storage > Get started*, production mode, a US region from step 4.
7. **Compute the two hashes.** Pick the group passcode (long is better: 4+ random words). Leading and trailing spaces are ignored by the site, so do not include them. The *passcode hash* unlocks profiles; the *photos hash* unlocks photos and is the one that shows up in photo links.

   ```sh
   printf %s 'your passcode here' | sha256sum                # passcode hash (Linux)
   printf %s 'photos:your passcode here' | sha256sum         # photos hash (Linux)
   printf %s 'your passcode here' | shasum -a 256            # passcode hash (macOS)
   printf %s 'photos:your passcode here' | shasum -a 256     # photos hash (macOS)
   ```

   Type `photos:` exactly, with no space before the passcode. Each command prints a 64-character hex value followed by ` -`; copy only the hex. Do not save either hash in this repo.
8. **Paste the rules.** Edit only the console copies; keep the placeholders in the repo files.
   - `firestore.rules`: replace `REPLACE_WITH_PASSCODE_SHA256` with the passcode hash and `REPLACE_WITH_PHOTOS_SHA256` with the photos hash. Paste the whole file into *Firestore Database > Rules* and click *Publish*.
   - `storage.rules`: replace `REPLACE_WITH_PHOTOS_SHA256` with the photos hash (not the passcode hash). Paste it into *Storage > Rules* and click *Publish*.
   - If the site accepts the passcode but says "Photos are blocked", the Storage rules hash is wrong. If it says "That passcode did not work" for the right passcode, the passcode hash in the Firestore rules is wrong. If saving a profile that has photos sends you back to the passcode screen, the photos hash in the Firestore rules differs from the one in the Storage rules.
9. **Authorized domains: nothing to do.** That list lives under *Authentication > Settings* and governs sign-in redirects (https://firebase.google.com/docs/auth/web/redirect-best-practices). This site does not use Firebase Authentication.
10. **Try it locally** against your real project: `python3 -m http.server 5500 --bind 127.0.0.1` in this folder, then open http://127.0.0.1:5500/ (without `?emulator`). Use 127.0.0.1, not your computer's LAN address: the browser allows the passcode check only on https or localhost.
11. **Publish via GitHub Pages (only once you choose to).** Push this folder as the repo root (the local branch is already `main`) and enable Pages for the `main` branch. `node_modules/` is ignored by `.gitignore`. Share the link and passcode with your friends separately.

To change the passcode later, repeat steps 7 and 8. Old profiles and photos stay under the old hashes and are no longer visible.
