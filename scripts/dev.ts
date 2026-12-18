// Starts the server for development: port 8791, settings and data in data/dev (gitignored), so a
// running copy of the product (port 8790, its own settings) is never touched. Restarts on change.
//
//   npm run dev               the API on http://127.0.0.1:8791
//   npm start -w client       the web app on http://127.0.0.1:4300, which calls that API
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const home = join(root, 'data/dev');
mkdirSync(home, { recursive: true });
const config = join(home, 'config.json');
try {
  // wx: only when there is none yet, so your own changes to it are kept.
  writeFileSync(config, `${JSON.stringify({ port: 8791, dataDir: 'data', notifications: { enabled: false, appBaseUrl: 'http://127.0.0.1:8791' } }, null, 2)}\n`, { flag: 'wx' });
  console.log(`Wrote ${config} (alerts off; turn them on there to try them).`);
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
}

const tsx = join(root, 'node_modules/tsx/dist/cli.mjs');
const child = spawn(process.execPath, [tsx, 'watch', 'src/server.ts'], {
  cwd: join(root, 'server'),
  env: { ...process.env, LAUNCH_MONITOR_HOME: home },
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
