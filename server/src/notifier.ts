import { readFileSync } from 'node:fs';
import { writeFileAtomic } from './platform/atomicWrite.js';
import { safeResolve } from './platform/pathSafety.js';
import type { Emailer } from './email.js';
import type { LaunchClient, Launch } from './launchApi.js';

/**
 * The alert loop: every check interval, look at upcoming launches and email
 * once per configured lead-time tier (e.g. 24h and 1h before `net`), plus an
 * optional one-time alert when a launch first appears on the upcoming list.
 *
 * Sent-state lives in `<dataDir>/notification-state.json` so
 * restarts never re-send. Each record stores the `net` it notified for:
 * when a launch slips by more than the re-arm threshold, the tier fires again
 * with the new time. Short tiers are skipped for launches whose `net` is only
 * known to day precision or coarser — a "NET July" date can't produce a
 * meaningful 1-hour warning.
 *
 * New-launch alerts use the pseudo-tier key "new" in the same state map. The
 * very first check that finds NO "new" records anywhere seeds the current
 * list silently (no emails) — otherwise enabling the feature would announce
 * every launch already on the board.
 */

const STATE_FILE = 'notification-state.json';
/** A tier re-fires when the launch time moved by more than this. */
const REARM_MS = 2 * 60 * 60_000;
/** Tiers under this need a reasonably precise launch time. */
const PRECISION_TIER_HOURS = 24;
const IMPRECISE = new Set(['Day', 'Week', 'Month', 'Quarter', 'Half', 'Year', 'Decade']);
/** Drop state for launches this long past their net. */
const PRUNE_AFTER_MS = 30 * 24 * 60 * 60_000;

interface TierRecord {
  net: string;
  sentAt: string;
}

/** launchId → tierKey ("24h", or "new" for first-seen) → record. */
type NotificationState = Record<string, Record<string, TierRecord>>;

/** Pseudo-tier marking that a launch has been seen (new-launch alert sent or seeded). */
const NEW_KEY = 'new';
/** Pseudo-tier remembering that a launch was last seen with only a vague date. */
const VAGUE_KEY = 'vague';
/** Pseudo-tier marking that the date-set alert fired (cleared if the date goes vague again). */
const DATE_KEY = 'dateSet';
/** Precisions that mean "no real date yet" — placeholder month/quarter/year entries. */
const VAGUE_PRECISIONS = new Set(['Week', 'Month', 'Quarter', 'Half', 'Year', 'Decade']);

export interface SentNotification {
  launchId: string;
  name: string;
  /** Lead-time tier, or null for a new-launch / date-set alert. */
  tierHours: number | null;
  /** Absent for tier alerts. */
  kind?: 'new' | 'date-set';
  sentAt: string;
}

export interface NotifierStatus {
  enabled: boolean;
  lastCheckAt: string | null;
  lastError: string | null;
  recentSends: SentNotification[];
}

export interface Notifier {
  /** Run one check now. Returns the notifications sent. Never throws. */
  checkOnce(): Promise<SentNotification[]>;
  /** Start the interval loop (runs one check immediately). */
  start(): void;
  stop(): void;
  status(): NotifierStatus;
}

export interface NotifierOptions {
  client: LaunchClient;
  emailer: Emailer;
  dataDir: string;
  enabled: boolean;
  /** Also email once when a launch first appears on the upcoming list. */
  alertOnNew: boolean;
  /** Also email when a vague-dated launch (month/year placeholder) gets a firm date. */
  alertOnDateSet: boolean;
  /** Sorted descending by the config loader, e.g. [24, 1]. */
  leadTimesHours: number[];
  checkIntervalMs: number;
  now?: () => number;
}

function statePath(dataDir: string): string {
  return safeResolve(dataDir, STATE_FILE);
}

/** Read state, tolerating a missing or corrupt file. */
export function readState(dataDir: string): NotificationState {
  let text: string;
  try {
    text = readFileSync(statePath(dataDir), 'utf-8');
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as NotificationState)
      : {};
  } catch {
    return {};
  }
}

function writeState(dataDir: string, state: NotificationState): void {
  writeFileAtomic(statePath(dataDir), JSON.stringify(state, null, 2) + '\n');
}

function tierKey(hours: number): string {
  return `${hours}h`;
}

/**
 * The tier that should fire for a launch right now, or null. Only the most
 * urgent applicable tier fires (a launch first seen 30 minutes out sends the
 * 1h alert, not the 24h one as well); the larger tiers are marked covered.
 */
export function dueTier(
  launch: Launch,
  state: NotificationState,
  leadTimesHours: number[],
  nowMs: number,
): number | null {
  const netMs = Date.parse(launch.net);
  if (Number.isNaN(netMs)) return null;
  const untilMs = netMs - nowMs;
  if (untilMs <= 0) return null;

  const applicable = leadTimesHours.filter((h) => untilMs <= h * 60 * 60_000);
  if (applicable.length === 0) return null;
  // leadTimesHours is sorted descending, so the last applicable is the smallest.
  const tier = applicable[applicable.length - 1]!;

  if (tier < PRECISION_TIER_HOURS && launch.netPrecision && IMPRECISE.has(launch.netPrecision)) {
    return null;
  }

  const record = state[launch.id]?.[tierKey(tier)];
  if (record) {
    const recordedNet = Date.parse(record.net);
    const slipped = Number.isNaN(recordedNet) || Math.abs(netMs - recordedNet) > REARM_MS;
    if (!slipped) return null; // already notified for (roughly) this time
  }
  return tier;
}

function prune(state: NotificationState, nowMs: number): void {
  for (const [id, tiers] of Object.entries(state)) {
    const newest = Math.max(
      ...Object.values(tiers).map((t) => Date.parse(t.net)).filter((n) => !Number.isNaN(n)),
    );
    if (Number.isFinite(newest) && nowMs - newest > PRUNE_AFTER_MS) {
      delete state[id];
    }
  }
}

export function createNotifier(opts: NotifierOptions): Notifier {
  const now = opts.now ?? Date.now;
  let timer: NodeJS.Timeout | null = null;
  let lastCheckAt: string | null = null;
  let lastError: string | null = null;
  const recentSends: SentNotification[] = [];

  async function checkOnce(): Promise<SentNotification[]> {
    const sent: SentNotification[] = [];
    // Touch the previous/history feed on the loop's clock (TTL-bounded
    // upstream) so a flown launch moves to the past list and data-folder archive
    // automatically, not on the next page view. Independent of alerting;
    // failures are non-fatal — the next check or a page view retries.
    try {
      await opts.client.getLaunches('previous');
    } catch {
      /* upstream hiccup */
    }
    if (!opts.enabled) return sent;
    try {
      const { launches } = await opts.client.getLaunches('upcoming');
      const state = readState(opts.dataDir);
      const nowMs = now();
      let dirty = false;
      /** Launches whose tier alert went out this check (suppresses duplicate announcements). */
      const sentTierIds = new Set<string>();
      // Computed before this check marks anything, so a tier send mid-check
      // can't make a first run look already-seeded.
      const seeded = Object.values(state).some((tiers) => NEW_KEY in tiers);

      for (const launch of launches) {
        const tier = dueTier(launch, state, opts.leadTimesHours, nowMs);
        if (tier === null) continue;

        const ok = await opts.emailer.sendLaunchAlert(launch, tier);
        if (!ok) continue; // unconfigured or transient failure — retry next check

        const tiers = (state[launch.id] ??= {});
        const record: TierRecord = { net: launch.net, sentAt: new Date(nowMs).toISOString() };
        // Mark this tier and every larger one, so a launch first seen inside a
        // small window doesn't also fire the big-window alert next check.
        for (const h of opts.leadTimesHours) {
          if (h >= tier) tiers[tierKey(h)] = record;
        }
        // A tier alert already announced this launch — count it as seen.
        if (opts.alertOnNew) tiers[NEW_KEY] ??= record;
        sentTierIds.add(launch.id);
        dirty = true;

        const notification: SentNotification = {
          launchId: launch.id,
          name: launch.name,
          tierHours: tier,
          sentAt: record.sentAt,
        };
        sent.push(notification);
        recentSends.unshift(notification);
        if (recentSends.length > 20) recentSends.pop();
        console.log(`[notifier] alert sent: ${launch.name} (~${tier}h)`);
      }

      if (opts.alertOnNew && !seeded) {
        // First run with the feature: mark everything currently listed as
        // known, silently, so only launches added AFTER this point alert.
        for (const launch of launches) {
          const tiers = (state[launch.id] ??= {});
          tiers[NEW_KEY] ??= { net: launch.net, sentAt: new Date(nowMs).toISOString() };
          dirty = true;
        }
        if (launches.length > 0) {
          console.log(`[notifier] seeded ${launches.length} known launches; new-launch alerts armed`);
        }
      } else if (opts.alertOnNew) {
        for (const launch of launches) {
          if (state[launch.id]?.[NEW_KEY]) continue;
          // A pending (or just-failed) tier alert covers the announcement;
          // don't double-email a launch that's already inside a tier window.
          if (dueTier(launch, state, opts.leadTimesHours, nowMs) !== null) continue;

          const ok = await opts.emailer.sendNewLaunchAlert(launch);
          if (!ok) continue; // unconfigured or transient failure — retry next check

          const tiers = (state[launch.id] ??= {});
          const record: TierRecord = { net: launch.net, sentAt: new Date(nowMs).toISOString() };
          tiers[NEW_KEY] = record;
          dirty = true;

          const notification: SentNotification = {
            launchId: launch.id,
            name: launch.name,
            tierHours: null,
            kind: 'new',
            sentAt: record.sentAt,
          };
          sent.push(notification);
          recentSends.unshift(notification);
          if (recentSends.length > 20) recentSends.pop();
          console.log(`[notifier] new-launch alert sent: ${launch.name}`);
        }
      }

      if (opts.alertOnDateSet) {
        for (const launch of launches) {
          const tiers = state[launch.id];
          const vague = launch.netPrecision !== null && VAGUE_PRECISIONS.has(launch.netPrecision);

          if (vague) {
            // Remember the placeholder; re-arm if a firm date slipped back.
            if (tiers?.[DATE_KEY]) {
              delete tiers[DATE_KEY];
              dirty = true;
            }
            const prev = tiers?.[VAGUE_KEY];
            if (!prev || prev.net !== launch.net) {
              (state[launch.id] ??= {})[VAGUE_KEY] = {
                net: launch.net,
                sentAt: new Date(nowMs).toISOString(),
              };
              dirty = true;
            }
            continue;
          }

          // Firm date now — alert only launches we previously saw as vague.
          if (!tiers?.[VAGUE_KEY] || tiers[DATE_KEY]) continue;

          const record: TierRecord = { net: launch.net, sentAt: new Date(nowMs).toISOString() };
          if (sentTierIds.has(launch.id)) {
            // The tier alert this check already announced the time.
            tiers[DATE_KEY] = record;
            dirty = true;
            continue;
          }
          // A pending (or just-failed) tier alert will announce it — hold off.
          if (dueTier(launch, state, opts.leadTimesHours, nowMs) !== null) continue;

          const ok = await opts.emailer.sendDateSetAlert(launch);
          if (!ok) continue; // unconfigured or transient failure — retry next check

          tiers[DATE_KEY] = record;
          dirty = true;

          const notification: SentNotification = {
            launchId: launch.id,
            name: launch.name,
            tierHours: null,
            kind: 'date-set',
            sentAt: record.sentAt,
          };
          sent.push(notification);
          recentSends.unshift(notification);
          if (recentSends.length > 20) recentSends.pop();
          console.log(`[notifier] date-set alert sent: ${launch.name} (${launch.net})`);
        }
      }

      prune(state, nowMs);
      if (dirty) writeState(opts.dataDir, state);
      lastError = null;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.error('[notifier] check failed:', lastError);
    } finally {
      lastCheckAt = new Date(now()).toISOString();
    }
    return sent;
  }

  return {
    checkOnce,

    start() {
      if (timer) return;
      void checkOnce();
      timer = setInterval(() => void checkOnce(), opts.checkIntervalMs);
      timer.unref?.(); // never hold the process open
    },

    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },

    status(): NotifierStatus {
      return {
        enabled: opts.enabled,
        lastCheckAt,
        lastError,
        recentSends: [...recentSends],
      };
    },
  };
}
