import dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { awaitTailscaleAddress, isTailscaleAddress, resolveBinds, wantsTailscale } from './platform/net.js';

/**
 * Launch Monitor entry point.
 *
 * Settings live in a settings folder: `config.json` and `.env` (the Gmail
 * credentials). That folder is, in order:
 *   1. the `LAUNCH_MONITOR_HOME` environment variable (the Windows installer
 *      sets it to %LOCALAPPDATA%\Launch Monitor);
 *   2. the app folder itself (a source checkout or an unpacked release).
 */

/** The app folder: two levels up from server/dist/server.js. */
function appDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../..');
}

export function settingsDir(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.LAUNCH_MONITOR_HOME?.trim();
  return home ? resolve(home) : appDir();
}

/** The release version, stamped into the app's package.json when it is built. */
function appVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(appDir(), 'package.json'), 'utf-8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Locate the built Angular app relative to this module. */
function detectClientDir(): string | undefined {
  const candidate = resolve(appDir(), 'client/dist/client/browser');
  return existsSync(join(candidate, 'index.html')) ? candidate : undefined;
}

function main(): void {
  // Started by the Windows tray program, which holds our stdin: when it goes away (quit, killed,
  // signed out), so do we, so a server never runs on without the program that controls it.
  if (process.env.LAUNCH_MONITOR_PARENT === 'stdin') {
    process.stdin.on('end', () => process.exit(0));
    process.stdin.on('close', () => process.exit(0));
    process.stdin.resume();
  }

  const home = settingsDir();
  // Secrets live in <settings>/.env (see .env.example). Loaded before the
  // emailer reads them; an existing process env always wins.
  dotenv.config({ path: join(home, '.env'), quiet: true });

  let config;
  try {
    config = loadConfig(home);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  if (!config.clientDir) config.clientDir = detectClientDir();

  const binds = resolveBinds(config.bind);
  if (binds.length === 0) {
    console.error('No usable bind address (check "bind" in config.json / that tailscale is up)');
    process.exit(1);
  }

  const { app, notifier } = createApp(config, { version: appVersion() });
  const listen = (bind: string): void => {
    const server = app.listen(config.port, bind, () => {
      console.log(`Launch Monitor listening on http://${bind}:${config.port} (data: ${config.dataDir})`);
    });
    // A failed bind otherwise raises an unhandled 'error' event and takes the
    // whole process down, losing the binds that did succeed. EADDRINUSE stays
    // fatal on purpose: it means a second instance is already serving, and two
    // notifiers against one data folder means duplicate alerts.
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.error(
          `[net] port ${config.port} is already in use on ${bind} — another Launch Monitor ` +
            'is running. Exiting rather than double-sending alerts.',
        );
        process.exit(1);
      }
      console.error(`[net] could not bind ${bind}:${config.port} — ${err.message}`);
    });
  };
  for (const bind of binds) listen(bind);

  // At boot the service usually starts before tailscaled has assigned the
  // tailnet IP, so the sentinel resolves to nothing and the app would stay
  // loopback-only until a manual restart. Bind it as soon as it appears.
  if (wantsTailscale(config.bind) && !binds.some(isTailscaleAddress)) {
    awaitTailscaleAddress(listen);
  }
  notifier.start();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
