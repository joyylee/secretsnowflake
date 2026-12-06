import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startEnv, keysFor } from './rules-env.mjs';

const passcode = process.env.DEV_PASSCODE || 'let-it-snow';
const port = process.env.PORT || '5500';
await startEnv(keysFor(passcode));

const root = fileURLToPath(new URL('..', import.meta.url));
const server = spawn('python3', ['-m', 'http.server', port, '--bind', '127.0.0.1', '--directory', root], { stdio: 'inherit' });
console.log(`\nOpen http://127.0.0.1:${port}/?emulator and use passcode "${passcode}". Ctrl+C to stop.\n`);
const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await new Promise((resolve) => server.on('exit', resolve));
