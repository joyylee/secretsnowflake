import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startEnv, startRoomsEnv, keysFor, organizerKey, DEV_ORGANIZER_CODE } from './rules-env.mjs';

const passcode = process.env.DEV_PASSCODE || 'let-it-snow';
const port = process.env.PORT || '5500';
// The emulator holds one Firestore ruleset, so DEV_ROOMS=1 loads the rooms rules instead of the group's.
if (process.env.DEV_ROOMS) await startRoomsEnv({ legacyPhotos: keysFor(passcode).photos });
else await startEnv({ ...keysFor(passcode), organizer: organizerKey(DEV_ORGANIZER_CODE) });

const root = fileURLToPath(new URL('..', import.meta.url));
const server = spawn('python3', ['-m', 'http.server', port, '--bind', '127.0.0.1', '--directory', root], { stdio: 'inherit' });
console.log(`\nOpen http://127.0.0.1:${port}/?emulator and use passcode "${passcode}" (organizer code "${DEV_ORGANIZER_CODE}"). Ctrl+C to stop.\n`);
const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await new Promise((resolve) => server.on('exit', resolve));
