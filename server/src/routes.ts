import { Router, type Request } from 'express';
import type { Config } from './config.js';
import {
  briefingIndexByLaunchId,
  listBriefings,
  listVehicleNotes,
  readBriefing,
  readVehicleNote,
  vehicleNoteIndexById,
} from './briefingStore.js';
import type { Emailer } from './email.js';
import { homeAssistantSummary } from './homeAssistant.js';
import type { LaunchClient, LaunchKind, LaunchListResult } from './launchApi.js';
import type { AstronautClient } from './astronautApi.js';
import type { Notifier } from './notifier.js';
import { listPeopleNotes, peopleNoteIndexById, readPersonNote } from './peopleStore.js';
import { resolveAppBaseUrl } from './platform/net.js';
import { StoreError } from './platform/pathSafety.js';
import type { VehicleClient } from './vehicleApi.js';
import { verifyFlagFor } from './verifyFlags.js';
import { mergeVideos, readVideoIndex } from './videoStore.js';

/**
 * The API. All-GET except the test-email endpoint; Express 5 forwards rejected
 * promises from async handlers straight to the central error handler, so no
 * wrapper is needed.
 */

/** Read a route param as a plain string (Express 5 widens the type). */
function p(req: Request, name: string): string {
  const v = req.params[name];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

/** The shortest time between two test emails. */
export const TEST_EMAIL_INTERVAL_MS = 30_000;

export interface RouterDeps {
  client: LaunchClient;
  vehicles: VehicleClient;
  astronauts: AstronautClient;
  emailer: Emailer;
  notifier: Notifier;
}

export function launchesRouter(config: Config, deps: RouterDeps): Router {
  const router = Router();
  const { client, vehicles, astronauts, emailer, notifier } = deps;

  async function listWithBriefings(kind: LaunchKind): Promise<LaunchListResult> {
    const result = await client.getLaunches(kind);
    // Fresh scans per request: the data folder is the source of truth and an
    // agent may have written a briefing or video link since the last call.
    const index = briefingIndexByLaunchId(config.dataDir);
    const videoIndex = readVideoIndex(config.dataDir);
    const launches = result.launches.map((l) => {
      const videos = mergeVideos(l, videoIndex);
      return {
        ...l,
        briefingSlug: index.get(l.id) ?? null,
        videos,
        webcastUrl: l.webcastUrl ?? videos[0]?.url ?? null,
      };
    });
    return { ...result, launches };
  }

  router.get('/launches/upcoming', async (_req, res) => {
    const result = await listWithBriefings('upcoming');
    result.launches.sort((a, b) => a.net.localeCompare(b.net)); // soonest first
    res.json(result);
  });

  // For a Home Assistant REST sensor: the next launch and the few after it.
  router.get('/homeassistant', async (_req, res) => {
    const result = await listWithBriefings('upcoming');
    const appBaseUrl = resolveAppBaseUrl(config.notifications.appBaseUrl, config.port);
    res.json(homeAssistantSummary(result, appBaseUrl, Date.now()));
  });

  router.get('/launches/previous', async (_req, res) => {
    const result = await listWithBriefings('previous');
    result.launches.sort((a, b) => b.net.localeCompare(a.net)); // most recent first
    res.json(result);
  });

  // One launch by LL2 id, for the mission page. Served from the same cached
  // feeds as the lists — no extra upstream calls.
  router.get('/launches/:id', async (req, res) => {
    const id = p(req, 'id');
    for (const kind of ['upcoming', 'previous'] as LaunchKind[]) {
      const result = await listWithBriefings(kind);
      const launch = result.launches.find((l) => l.id === id);
      if (launch) {
        res.json({ launch, fetchedAt: result.fetchedAt, stale: result.stale });
        return;
      }
    }
    throw new StoreError(`No launch with id "${id}"`, 'NOT_FOUND');
  });

  // The rockets library: every distinct vehicle across both feeds, with
  // launch counts and the vehicle note annotation.
  router.get('/vehicles', async (_req, res) => {
    const [up, prev] = await Promise.all([
      listWithBriefings('upcoming'),
      listWithBriefings('previous'),
    ]);
    const noteIndex = vehicleNoteIndexById(config.dataDir);
    const byId = new Map<
      number,
      { vehicleId: number; rocket: string; launches: number; upcoming: number; lastNet: string; noteSlug: string | null }
    >();
    for (const l of [...prev.launches, ...up.launches]) {
      if (l.vehicleId === null) continue;
      const isUpcoming = up.launches.includes(l);
      const entry = byId.get(l.vehicleId) ?? {
        vehicleId: l.vehicleId,
        rocket: l.rocket,
        launches: 0,
        upcoming: 0,
        lastNet: '',
        noteSlug: noteIndex.get(l.vehicleId) ?? null,
      };
      entry.launches += 1;
      if (isUpcoming) entry.upcoming += 1;
      if (l.net > entry.lastNet) entry.lastNet = l.net;
      byId.set(l.vehicleId, entry);
    }
    const rockets = [...byId.values()].sort((a, b) => b.launches - a.launches);
    res.json({ rockets, stale: up.stale || prev.stale });
  });

  // People: LL2 astronauts (NASA/SpaceX/Blue Origin) + standalone notes.
  router.get('/people', async (_req, res) => {
    const result = await astronauts.getAstronauts();
    const noteIndex = peopleNoteIndexById(config.dataDir);
    const list = result.astronauts.map((a) => ({
      ...a,
      noteSlug: noteIndex.get(a.id) ?? null,
    }));
    // Notes without a personId are standalone people (scientists, founders…).
    const extras = listPeopleNotes(config.dataDir).filter(
      (n) => !Number.isInteger(Number(n.meta.personId)) || Number(n.meta.personId) <= 0,
    );
    res.json({ astronauts: list, extras, fetchedAt: result.fetchedAt, stale: result.stale });
  });

  // One person: numeric key = LL2 astronaut id (+ note if any);
  // non-numeric key = standalone note slug.
  router.get('/people/:key', async (req, res) => {
    const key = p(req, 'key');
    const id = Number(key);
    if (Number.isInteger(id) && id > 0) {
      const result = await astronauts.getAstronauts();
      const astronaut = result.astronauts.find((a) => a.id === id);
      if (!astronaut) throw new StoreError(`No astronaut with id ${id}`, 'NOT_FOUND');
      const slug = peopleNoteIndexById(config.dataDir).get(id) ?? null;
      const note = slug ? readPersonNote(config.dataDir, slug) : null;
      res.json({ astronaut: { ...astronaut, noteSlug: slug }, note });
      return;
    }
    const note = readPersonNote(config.dataDir, key);
    res.json({ astronaut: null, note });
  });

  router.get('/briefings', (_req, res) => {
    res.json(listBriefings(config.dataDir));
  });

  router.get('/briefings/:slug', (req, res) => {
    const slug = p(req, 'slug');
    const briefing = readBriefing(config.dataDir, slug);
    const verifyFlag = verifyFlagFor(config.dataDir, `briefing:${slug}`);
    res.json({ ...briefing, verifyFlag });
  });

  router.get('/vehicles/:id', async (req, res) => {
    const id = Number(p(req, 'id'));
    if (!Number.isInteger(id) || id < 0) {
      throw new StoreError(`Invalid vehicle id "${p(req, 'id')}"`, 'INVALID_ID');
    }
    const vehicle = await vehicles.getVehicle(id);
    const noteSlug = vehicleNoteIndexById(config.dataDir).get(id) ?? null;
    const verifyFlag = verifyFlagFor(config.dataDir, `vehicle:${id}`);
    res.json({ ...vehicle, noteSlug, verifyFlag });
  });

  router.get('/vehicle-notes', (_req, res) => {
    res.json(listVehicleNotes(config.dataDir));
  });

  router.get('/vehicle-notes/:slug', (req, res) => {
    res.json(readVehicleNote(config.dataDir, p(req, 'slug')));
  });

  router.get('/status', (_req, res) => {
    const s = notifier.status();
    res.json({
      providers: config.providers,
      // Email or the Home Assistant webhook (the name is kept for existing clients).
      emailConfigured: emailer.configured(),
      notifications: {
        enabled: s.enabled,
        leadTimesHours: config.notifications.leadTimesHours,
        checkIntervalMinutes: config.notifications.checkIntervalMinutes,
        lastCheckAt: s.lastCheckAt,
        lastError: s.lastError,
        recentSends: s.recentSends,
      },
    });
  });

  // One test email at a time, at most every 30 seconds: the endpoint sends real mail.
  let lastTestAt = 0;
  router.post('/notifications/test', async (_req, res) => {
    const now = Date.now();
    if (now - lastTestAt < TEST_EMAIL_INTERVAL_MS) {
      res.status(429).json({ sent: false, error: 'Wait a little before sending another test email.' });
      return;
    }
    lastTestAt = now;
    const sent = await emailer.sendTest();
    res.status(sent ? 200 : 503).json({ sent });
  });

  return router;
}
