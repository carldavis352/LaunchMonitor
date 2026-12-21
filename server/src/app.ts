import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { createAstronautClient, type AstronautClient } from './astronautApi.js';
import type { Config } from './config.js';
import { createEmailer, type Emailer } from './email.js';
import { withHomeAssistant } from './homeAssistant.js';
import { createLaunchClient, type LaunchClient } from './launchApi.js';
import { createNotifier, type Notifier } from './notifier.js';
import { withPeopleArchive } from './peopleStore.js';
import { resolveAppBaseUrl } from './platform/net.js';
import { storeErrorStatus, StoreError } from './platform/pathSafety.js';
import { launchesRouter } from './routes.js';
import { createVehicleClient, type VehicleClient } from './vehicleApi.js';
import { withHistoryArchive } from './archiveClient.js';

export interface AppDeps {
  client?: LaunchClient;
  vehicles?: VehicleClient;
  astronauts?: AstronautClient;
  emailer?: Emailer;
  /** Shown by /api/health. */
  version?: string;
  /** Environment for the Home Assistant webhook; defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** fetch for the Home Assistant webhook (tests). */
  webhookFetch?: typeof fetch;
}

export interface App {
  app: Express;
  notifier: Notifier;
}

/**
 * Build the Express app from a config. Exported separately from `server.ts` so
 * tests can drive it over HTTP (supertest) with a temp data folder and injected
 * client/emailer. The ONE LaunchClient instance is shared by the routes and
 * the notifier so the process stays inside LL2's rate limit.
 */
export function createApp(config: Config, deps: AppDeps = {}): App {
  const client = withHistoryArchive(
    deps.client ??
      createLaunchClient({
        providers: config.providers,
        cacheTtlMs: config.cacheTtlMinutes * 60_000,
      }),
    config.dataDir,
    { minYear: config.historyMinYear },
  );
  const vehicles = deps.vehicles ?? createVehicleClient({});
  const astronauts = withPeopleArchive(
    deps.astronauts ?? createAstronautClient({}),
    config.dataDir,
  );
  // Resolved per send, not once at startup: at boot the tailnet interface
  // often is not up yet, and a frozen loopback URL makes every link in
  // every later alert dead on any other device.
  const appBaseUrl = (): string => resolveAppBaseUrl(config.notifications.appBaseUrl, config.port);
  // Alerts go by email and, when HOME_ASSISTANT_WEBHOOK_URL is set, to Home Assistant.
  const emailer = withHomeAssistant(
    deps.emailer ?? createEmailer({ appBaseUrl, dataDir: config.dataDir }),
    { appBaseUrl, env: deps.env, fetchImpl: deps.webhookFetch },
  );
  const notifier = createNotifier({
    client,
    emailer,
    dataDir: config.dataDir,
    enabled: config.notifications.enabled,
    alertOnNew: config.notifications.alertOnNew,
    alertOnDateSet: config.notifications.alertOnDateSet,
    leadTimesHours: config.notifications.leadTimesHours,
    checkIntervalMs: config.notifications.checkIntervalMinutes * 60_000,
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: deps.version ?? 'unknown', dataDir: config.dataDir });
  });

  app.use('/api', launchesRouter(config, { client, vehicles, astronauts, emailer, notifier }));

  // Serve the built Angular app from a single process, with an SPA fallback so
  // client-side routes resolve to index.html. Only mounted when a built client
  // is configured and present — the dev proxy and tests run API-only.
  if (config.clientDir && existsSync(join(config.clientDir, 'index.html'))) {
    const clientDir = config.clientDir;
    app.use(express.static(clientDir));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
      res.sendFile(join(clientDir, 'index.html'));
    });
  }

  // Central error handler: translate StoreErrors, otherwise 500.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof StoreError) {
      res.status(storeErrorStatus(err.code)).json({ error: err.message, code: err.code });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    res.status(500).json({ error: message });
  });

  return { app, notifier };
}
