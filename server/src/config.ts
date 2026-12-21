import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

/**
 * Runtime configuration: `config.json` in the settings folder (see
 * `settingsDir` in server.ts). Secrets (the Gmail credentials) live in `.env`
 * beside it, never here: this file is safe to share, `.env` is not. A missing
 * config.json is fine: every setting has a default.
 */

export interface NotificationsConfig {
  /** Master switch for the email alert loop. */
  enabled: boolean;
  /** Hours before launch at which to email, e.g. [24, 1]. Each fires once per launch. */
  leadTimesHours: number[];
  /** Also email once when a launch first appears on the upcoming list. */
  alertOnNew: boolean;
  /** Also email when a vague-dated launch (month/year placeholder) gets a firm date. */
  alertOnDateSet: boolean;
  /** How often the background loop re-checks upcoming launches. */
  checkIntervalMinutes: number;
  /**
   * Base URL used for links back to this app in emails — a URL, or the
   * sentinel `"tailscale"` (resolved to `http://<tailnet-ip>:<port>` at
   * startup so links work from any device on the tailnet).
   */
  appBaseUrl: string;
}

export interface Config {
  /**
   * Absolute path to the data folder: briefings/, vehicles/, people/, the
   * launch history archive and the alert state. It may be inside a synced
   * folder (OneDrive, Dropbox, Google Drive) to keep it on other computers.
   */
  dataDir: string;
  /** TCP port for the HTTP server. */
  port: number;
  /**
   * Addresses to bind. Each entry is an IP, or the sentinel `"tailscale"`.
   * Loopback and the tailnet only, never a LAN address.
   */
  bind: string[];
  /** Case-insensitive substring terms matched against LL2 provider name/abbrev. */
  providers: string[];
  /** TTL for the in-memory cache of Launch Library responses (upstream data only). */
  cacheTtlMinutes: number;
  /** Hard floor for launch history — launches before Jan 1 of this year are dropped. */
  historyMinYear: number;
  notifications: NotificationsConfig;
  /** Absolute path to the built Angular app to serve. Optional (dev proxy / tests). */
  clientDir?: string;
}

const DEFAULTS = {
  dataDir: 'data',
  port: 8790,
  bind: ['127.0.0.1'],
  // Terms are matched against provider AND mission-agency names/abbrevs, so
  // "NASA" catches both SLS launches and NASA missions flown on other rockets.
  providers: ['SpaceX', 'Blue Origin', 'NASA'],
  cacheTtlMinutes: 60, // hourly — a flown launch moves to the past list within the hour
  historyMinYear: 1957, // Sputnik — nothing before this exists to search for
  notifications: {
    enabled: true,
    leadTimesHours: [24, 1],
    alertOnNew: true,
    alertOnDateSet: true,
    checkIntervalMinutes: 15,
    appBaseUrl: 'http://127.0.0.1:8790',
  },
} as const;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function fail(msg: string): never {
  throw new ConfigError(`config.json: ${msg}`);
}

/**
 * Validate and normalize a raw config object into a {@link Config}.
 * Every setting falls back to a default; a relative `dataDir` is resolved
 * against `baseDir`, the settings folder. Exported separately so tests can
 * validate without touching disk.
 */
export function normalizeConfig(raw: unknown, baseDir: string): Config {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ConfigError('config.json must contain a JSON object');
  }
  const obj = raw as Record<string, unknown>;

  const dataDir = obj.dataDir ?? DEFAULTS.dataDir;
  if (typeof dataDir !== 'string' || dataDir.trim() === '') {
    fail('"dataDir" must be a non-empty path');
  }

  const port = obj.port ?? DEFAULTS.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    fail('"port" must be an integer between 1 and 65535');
  }

  const rawBind = obj.bind ?? [...DEFAULTS.bind];
  const bind = typeof rawBind === 'string' ? [rawBind] : rawBind;
  if (
    !Array.isArray(bind) ||
    bind.length === 0 ||
    bind.some((b) => typeof b !== 'string' || b.trim() === '')
  ) {
    fail('"bind" must be a non-empty string or array of strings');
  }

  const providers = obj.providers ?? [...DEFAULTS.providers];
  if (
    !Array.isArray(providers) ||
    providers.length === 0 ||
    providers.some((p) => typeof p !== 'string' || p.trim() === '')
  ) {
    fail('"providers" must be a non-empty array of non-empty strings');
  }

  const cacheTtlMinutes = obj.cacheTtlMinutes ?? DEFAULTS.cacheTtlMinutes;
  if (typeof cacheTtlMinutes !== 'number' || !Number.isFinite(cacheTtlMinutes) || cacheTtlMinutes <= 0) {
    fail('"cacheTtlMinutes" must be a positive number');
  }

  const historyMinYear = obj.historyMinYear ?? DEFAULTS.historyMinYear;
  if (
    typeof historyMinYear !== 'number' ||
    !Number.isInteger(historyMinYear) ||
    historyMinYear < 1900 ||
    historyMinYear > 2100
  ) {
    fail('"historyMinYear" must be an integer year between 1900 and 2100');
  }

  const rawNotif = obj.notifications ?? {};
  if (typeof rawNotif !== 'object' || rawNotif === null || Array.isArray(rawNotif)) {
    fail('"notifications" must be an object');
  }
  const n = rawNotif as Record<string, unknown>;

  const enabled = n.enabled ?? DEFAULTS.notifications.enabled;
  if (typeof enabled !== 'boolean') fail('"notifications.enabled" must be a boolean');

  const leadTimesHours = n.leadTimesHours ?? [...DEFAULTS.notifications.leadTimesHours];
  if (
    !Array.isArray(leadTimesHours) ||
    leadTimesHours.length === 0 ||
    leadTimesHours.some((h) => typeof h !== 'number' || !Number.isFinite(h) || h <= 0)
  ) {
    fail('"notifications.leadTimesHours" must be a non-empty array of positive numbers');
  }

  const alertOnNew = n.alertOnNew ?? DEFAULTS.notifications.alertOnNew;
  if (typeof alertOnNew !== 'boolean') fail('"notifications.alertOnNew" must be a boolean');

  const alertOnDateSet = n.alertOnDateSet ?? DEFAULTS.notifications.alertOnDateSet;
  if (typeof alertOnDateSet !== 'boolean') fail('"notifications.alertOnDateSet" must be a boolean');

  const checkIntervalMinutes = n.checkIntervalMinutes ?? DEFAULTS.notifications.checkIntervalMinutes;
  if (
    typeof checkIntervalMinutes !== 'number' ||
    !Number.isFinite(checkIntervalMinutes) ||
    checkIntervalMinutes <= 0
  ) {
    fail('"notifications.checkIntervalMinutes" must be a positive number');
  }

  const appBaseUrl = n.appBaseUrl ?? DEFAULTS.notifications.appBaseUrl;
  if (typeof appBaseUrl !== 'string' || appBaseUrl.trim() === '') {
    fail('"notifications.appBaseUrl" must be a non-empty string');
  }

  const config: Config = {
    // Relative to the settings folder, so the app works whatever the CWD.
    dataDir: isAbsolute(dataDir) ? dataDir : resolve(baseDir, dataDir),
    port,
    bind: bind as string[],
    providers: providers as string[],
    cacheTtlMinutes,
    historyMinYear: historyMinYear as number,
    notifications: {
      enabled,
      leadTimesHours: [...(leadTimesHours as number[])].sort((a, b) => b - a),
      alertOnNew,
      alertOnDateSet,
      checkIntervalMinutes,
      appBaseUrl: appBaseUrl.replace(/\/+$/, ''),
    },
  };

  const clientDir = obj.clientDir;
  if (clientDir != null) {
    if (typeof clientDir !== 'string' || clientDir.trim() === '') {
      fail('"clientDir" must be a non-empty string when set');
    }
    config.clientDir = isAbsolute(clientDir) ? clientDir : resolve(baseDir, clientDir);
  }

  return config;
}

/**
 * Load and validate config.json from the settings folder `dir`. A missing file
 * means "all defaults" (data in `<dir>/data`); an unreadable or invalid one is
 * a clear startup error. `LAUNCH_MONITOR_BIND` (comma-separated) replaces
 * "bind": the Docker image sets it to `container`.
 */
export function loadConfig(dir: string, env: NodeJS.ProcessEnv = process.env): Config {
  const config = readConfigFile(dir);
  const bind = env.LAUNCH_MONITOR_BIND?.split(',').map((b) => b.trim()).filter(Boolean);
  if (bind?.length) config.bind = bind;
  return config;
}

function readConfigFile(dir: string): Config {
  const path = resolve(dir, 'config.json');
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return normalizeConfig({}, dir);
    throw new ConfigError(`config.json at ${path} cannot be read: ${(err as Error).message}`);
  }
  let parsed: unknown;
  try {
    // Tolerate a UTF-8 byte order mark: Windows editors often add one.
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (err) {
    throw new ConfigError(`config.json is not valid JSON: ${(err as Error).message}`);
  }
  return normalizeConfig(parsed, dir);
}
