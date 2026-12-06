// App Check with reCAPTCHA Enterprise (SETUP.md "Rooms" step 8). Off until you paste the site key of a Web-type
// key and set enabled to true; every visitor's browser receives the site key, so it is not a secret. Enforce App
// Check in the console only after this version is live and its requests show as verified.
export const appCheck = { enabled: false, siteKey: 'REPLACE_WITH_RECAPTCHA_ENTERPRISE_SITE_KEY' };
