import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { normalizeAstronaut, type AstronautClient } from '../src/astronautApi.js';
import type { Config } from '../src/config.js';
import type { Emailer } from '../src/email.js';
import { createLaunchClient } from '../src/launchApi.js';
import { normalizeVehicle, type VehicleClient } from '../src/vehicleApi.js';
import { StoreError } from '../src/platform/pathSafety.js';

const RAW = (id: string, name: string, net: string, provider = 'SpaceX') => ({
  id,
  name,
  net,
  status: { name: 'Go for Launch', abbrev: 'Go' },
  launch_service_provider: { name: provider, abbrev: '' },
  rocket: { configuration: { id: 164, full_name: 'Falcon 9 Block 5' } },
  pad: { name: 'SLC-4E', location: { name: 'Vandenberg' } },
});

let root: string;
let config: Config;

function makeConfig(): Config {
  return {
    dataDir: join(root, 'data'),
    port: 0,
    bind: ['127.0.0.1'],
    providers: ['SpaceX', 'Blue Origin', 'NASA'],
    cacheTtlMinutes: 10,
    historyMinYear: 1957,
    notifications: {
      enabled: false,
      leadTimesHours: [24, 1],
      checkIntervalMinutes: 15,
      appBaseUrl: 'http://127.0.0.1:8790',
    },
  };
}

function okFetch(...pages: unknown[][]) {
  let call = 0;
  return vi.fn().mockImplementation(async () => {
    const results = pages[Math.min(call++, pages.length - 1)] ?? [];
    return new Response(JSON.stringify({ count: results.length, results }), { status: 200 });
  });
}

const stubVehicles: VehicleClient = {
  getVehicle: vi.fn().mockImplementation(async (id: number) => {
    if (id === 999999) throw new StoreError('No vehicle', 'NOT_FOUND');
    return normalizeVehicle({ id, name: 'Falcon 9', full_name: 'Falcon 9 Block 5', length: 70 }, id);
  }),
};

const stubAstronauts: AstronautClient = {
  getAstronauts: vi.fn().mockImplementation(async () => ({
    astronauts: [
      normalizeAstronaut({
        id: 4,
        name: 'Buzz Aldrin',
        status: { name: 'Retired' },
        agency: { name: 'National Aeronautics and Space Administration', abbrev: 'NASA' },
        nationality: [{ name: 'United States of America' }],
        first_flight: '1966-11-11T20:46:33Z',
        flights_count: 2,
      }),
    ],
    fetchedAt: '2026-07-18T00:00:00Z',
    stale: false,
  })),
};

function appWith(fetchImpl: typeof fetch, emailer?: Emailer) {
  const client = createLaunchClient({
    providers: config.providers,
    cacheTtlMs: config.cacheTtlMinutes * 60_000,
    fetchImpl,
  });
  return createApp(config, {
    client,
    vehicles: stubVehicles,
    astronauts: stubAstronauts,
    emailer,
  }).app;
}

const noopEmailer: Emailer = {
  configured: () => false,
  sendLaunchAlert: vi.fn().mockResolvedValue(false),
  sendNewLaunchAlert: vi.fn().mockResolvedValue(false),
  sendDateSetAlert: vi.fn().mockResolvedValue(false),
  sendTest: vi.fn().mockResolvedValue(false),
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lm-api-'));
  config = makeConfig();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('GET /api/health', () => {
  it('reports the version and the data folder', async () => {
    const app = createApp(config, { client: createLaunchClient({ providers: config.providers, fetchImpl: okFetch() }), vehicles: stubVehicles, astronauts: stubAstronauts, emailer: noopEmailer, version: '1.2.3' }).app;
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, version: '1.2.3', dataDir: config.dataDir });
  });
});

describe('GET /api/launches/*', () => {
  it('returns upcoming launches soonest-first with briefing annotation', async () => {
    const briefDir = join(root, 'data', 'briefings');
    mkdirSync(briefDir, { recursive: true });
    writeFileSync(
      join(briefDir, 'star.md'),
      '---\nlaunchId: id-b\n---\n# Star briefing\n',
      'utf-8',
    );

    const app = appWith(
      okFetch([
        RAW('id-a', 'Later Launch', '2026-08-01T00:00:00Z'),
        RAW('id-b', 'Sooner Launch', '2026-07-20T00:00:00Z'),
        RAW('id-c', 'Filtered Out', '2026-07-21T00:00:00Z', 'Rocket Lab'),
      ]),
    );

    const res = await request(app).get('/api/launches/upcoming').expect(200);
    expect(res.body.launches.map((l: { id: string }) => l.id)).toEqual(['id-b', 'id-a']);
    expect(res.body.launches[0].briefingSlug).toBe('star');
    expect(res.body.launches[1].briefingSlug).toBeNull();
    expect(res.body.stale).toBe(false);
    expect(typeof res.body.fetchedAt).toBe('string');
  });

  it('returns previous launches most-recent-first', async () => {
    const app = appWith(
      okFetch([
        RAW('id-1', 'Old', '2026-06-01T00:00:00Z'),
        RAW('id-2', 'New', '2026-07-01T00:00:00Z'),
      ]),
    );
    const res = await request(app).get('/api/launches/previous').expect(200);
    expect(res.body.launches.map((l: { id: string }) => l.id)).toEqual(['id-2', 'id-1']);
  });

  it('returns one launch by id with briefing annotation, 404 on unknown id', async () => {
    const briefDir = join(root, 'data', 'briefings');
    mkdirSync(briefDir, { recursive: true });
    writeFileSync(join(briefDir, 'solo.md'), '---\nlaunchId: id-x\n---\n# Solo\n', 'utf-8');

    const app = appWith(okFetch([RAW('id-x', 'Solo Launch', '2026-07-25T00:00:00Z')]));
    const res = await request(app).get('/api/launches/id-x').expect(200);
    expect(res.body.launch.name).toBe('Solo Launch');
    expect(res.body.launch.briefingSlug).toBe('solo');

    const missing = await request(app).get('/api/launches/no-such-id').expect(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it('maps a cold-cache upstream failure to 502 UPSTREAM', async () => {
    const app = appWith(vi.fn().mockRejectedValue(new Error('down')));
    const res = await request(app).get('/api/launches/upcoming').expect(502);
    expect(res.body.code).toBe('UPSTREAM');
  });
});

describe('GET /api/homeassistant', () => {
  it('summarizes the upcoming launches for a Home Assistant sensor', async () => {
    const app = appWith(
      okFetch([
        RAW('id-far', 'Far Launch', '2099-02-01T00:00:00Z'),
        RAW('id-near', 'Near Launch', '2099-01-01T00:00:00Z'),
      ]),
    );
    const res = await request(app).get('/api/homeassistant').expect(200);
    expect(res.body.state).toBe('Near Launch');
    expect(res.body.next).toMatchObject({ id: 'id-near', provider: 'SpaceX', url: 'http://127.0.0.1:8790/launches/id-near' });
    expect(res.body.next.secondsUntil).toBeGreaterThan(0);
    expect(res.body.upcoming.map((l: { id: string }) => l.id)).toEqual(['id-far']);
    expect(res.body.upcomingCount).toBe(2);
  });
});

describe('GET /api/vehicles', () => {
  it('aggregates distinct rockets across both feeds with note annotation', async () => {
    const notesDir = join(root, 'data', 'vehicles');
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(join(notesDir, 'falcon-9.md'), '---\nvehicleId: 164\n---\n# F9\n', 'utf-8');

    const app = appWith(
      okFetch([
        RAW('id-a', 'One', '2026-08-01T00:00:00Z'),
        RAW('id-b', 'Two', '2026-07-20T00:00:00Z'),
      ]),
    );
    const res = await request(app).get('/api/vehicles').expect(200);
    expect(res.body.rockets).toHaveLength(1);
    expect(res.body.rockets[0].rocket).toBe('Falcon 9 Block 5');
    expect(res.body.rockets[0].noteSlug).toBe('falcon-9');
    expect(res.body.rockets[0].launches).toBeGreaterThanOrEqual(2);
  });
});

describe('GET /api/people', () => {
  it('lists astronauts with note annotation plus standalone note extras', async () => {
    const dir = join(root, 'data', 'people');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'buzz-aldrin.md'), '---\npersonId: 4\n---\n# Buzz Aldrin note\n', 'utf-8');
    writeFileSync(join(dir, 'gene-kranz.md'), '---\nperson: Gene Kranz\nrole: Flight Director\n---\n# Gene Kranz\n', 'utf-8');

    const app = appWith(okFetch([]));
    const res = await request(app).get('/api/people').expect(200);
    expect(res.body.astronauts).toHaveLength(1);
    expect(res.body.astronauts[0].name).toBe('Buzz Aldrin');
    expect(res.body.astronauts[0].noteSlug).toBe('buzz-aldrin');
    expect(res.body.extras).toHaveLength(1);
    expect(res.body.extras[0].slug).toBe('gene-kranz');
    expect(res.body.extras[0].meta.role).toBe('Flight Director');
  });

  it('serves one person by id, by note slug, and 404s the unknown', async () => {
    const dir = join(root, 'data', 'people');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'gene-kranz.md'), '---\nperson: Gene Kranz\n---\n# Gene Kranz\n\nBody.\n', 'utf-8');

    const app = appWith(okFetch([]));
    const byId = await request(app).get('/api/people/4').expect(200);
    expect(byId.body.astronaut.name).toBe('Buzz Aldrin');

    const bySlug = await request(app).get('/api/people/gene-kranz').expect(200);
    expect(bySlug.body.astronaut).toBeNull();
    expect(bySlug.body.note.body).toContain('Body.');

    await request(app).get('/api/people/999999').expect(404);
  });
});

describe('GET /api/briefings', () => {
  it('lists and reads briefings from the root', async () => {
    const briefDir = join(root, 'data', 'briefings');
    mkdirSync(briefDir, { recursive: true });
    writeFileSync(join(briefDir, 'a.md'), '---\nlaunchId: x\n---\n# Alpha\n\nBody.\n', 'utf-8');

    const app = appWith(okFetch([]));
    const list = await request(app).get('/api/briefings').expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].title).toBe('Alpha');

    const one = await request(app).get('/api/briefings/a').expect(200);
    expect(one.body.body).toContain('Body.');

    await request(app).get('/api/briefings/missing').expect(404);
  });
});

describe('GET /api/vehicles/:id', () => {
  it('returns the vehicle annotated with its research note slug', async () => {
    const notesDir = join(root, 'data', 'vehicles');
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(join(notesDir, 'falcon-9.md'), '---\nvehicleId: 164\n---\n# Falcon 9 deep dive\n', 'utf-8');

    const app = appWith(okFetch([]));
    const res = await request(app).get('/api/vehicles/164').expect(200);
    expect(res.body.fullName).toBe('Falcon 9 Block 5');
    expect(res.body.lengthM).toBe(70);
    expect(res.body.noteSlug).toBe('falcon-9');

    const noNote = await request(app).get('/api/vehicles/143').expect(200);
    expect(noNote.body.noteSlug).toBeNull();
  });

  it('400s on a non-numeric id and 404s on an unknown one', async () => {
    const app = appWith(okFetch([]));
    await request(app).get('/api/vehicles/abc').expect(400);
    await request(app).get('/api/vehicles/999999').expect(404);
  });
});

describe('GET /api/vehicle-notes', () => {
  it('lists and reads vehicle notes', async () => {
    const notesDir = join(root, 'data', 'vehicles');
    mkdirSync(notesDir, { recursive: true });
    writeFileSync(join(notesDir, 'sls.md'), '---\nvehicleId: 143\n---\n# SLS\n\nBody.\n', 'utf-8');

    const app = appWith(okFetch([]));
    const list = await request(app).get('/api/vehicle-notes').expect(200);
    expect(list.body).toHaveLength(1);
    const one = await request(app).get('/api/vehicle-notes/sls').expect(200);
    expect(one.body.body).toContain('Body.');
    await request(app).get('/api/vehicle-notes/none').expect(404);
  });
});

describe('GET /api/status', () => {
  it('reports providers, email config and notifier state without secrets', async () => {
    const app = appWith(okFetch([]), noopEmailer);
    const res = await request(app).get('/api/status').expect(200);
    expect(res.body.providers).toEqual(config.providers);
    expect(res.body.emailConfigured).toBe(false);
    expect(res.body.notifications.enabled).toBe(false);
    expect(res.body.notifications.leadTimesHours).toEqual([24, 1]);
    expect(JSON.stringify(res.body)).not.toContain('PASSWORD');
  });
});

describe('POST /api/notifications/test', () => {
  it('returns sent:true when the emailer succeeds', async () => {
    const emailer: Emailer = { ...noopEmailer, sendTest: vi.fn().mockResolvedValue(true) };
    const app = appWith(okFetch([]), emailer);
    const res = await request(app).post('/api/notifications/test').expect(200);
    expect(res.body.sent).toBe(true);
  });

  it('returns 503 sent:false when email is not configured', async () => {
    const app = appWith(okFetch([]), noopEmailer);
    const res = await request(app).post('/api/notifications/test').expect(503);
    expect(res.body.sent).toBe(false);
  });

  it('sends at most one test email every 30 seconds', async () => {
    const sendTest = vi.fn().mockResolvedValue(true);
    const app = appWith(okFetch([]), { ...noopEmailer, sendTest });
    await request(app).post('/api/notifications/test').expect(200);
    await request(app).post('/api/notifications/test').expect(429);
    expect(sendTest).toHaveBeenCalledTimes(1);
  });
});
