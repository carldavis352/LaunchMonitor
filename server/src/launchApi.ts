import { StoreError } from './platform/pathSafety.js';

/**
 * Launch Library 2 client (https://ll.thespacedevs.com — the community-run
 * database behind most launch trackers). One upstream request per list kind,
 * results filtered to the configured providers and normalized to a flat shape.
 *
 * CACHING NOTE: the in-memory cache below holds ONLY upstream API responses —
 * never data-folder content. LL2's free tier allows ~15 requests/hour, so serving
 * every page load live is not an option; a short TTL plus single-flight dedup
 * keeps us at ≤2 calls per TTL window. Data-folder files (briefings) is re-read from
 * disk on every request as always.
 */

export const LL2_BASE = 'https://ll.thespacedevs.com/2.3.0';

export type LaunchKind = 'upcoming' | 'previous';

/**
 * LL2 agency ids for the providers we know. Used for the deep-history
 * supplemental queries (`lsp__id=`): the broad "last 100 launches worldwide"
 * feed only reaches back a couple of months, but a per-provider query reaches
 * back years (NASA's own 100 most recent flown launches span SLS → Shuttle).
 */
export const KNOWN_AGENCY_IDS: Record<string, number> = {
  spacex: 121,
  'blue origin': 141,
  nasa: 44,
};

/**
 * Floor for the previous/deep-history feed's TTL. One hour: history itself
 * barely changes, but a just-flown launch should move from upcoming to the
 * past list (and into the data-folder archive) within the hour.
 */
export const PREVIOUS_CACHE_TTL_MS = 60 * 60_000;

export interface Launch {
  id: string;
  name: string;
  /** Launch time (ISO). LL2 "net" = no earlier than. */
  net: string;
  /** How precise `net` is (e.g. "Second", "Hour", "Day", "Month") — null when unknown. */
  netPrecision: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  status: { name: string; abbrev: string };
  provider: { name: string; abbrev: string; type: string };
  rocket: string;
  /** LL2 launcher-configuration id — links to /api/vehicles/:id. */
  vehicleId: number | null;
  /** Agencies behind the MISSION (e.g. NASA on a SpaceX-flown crew flight). */
  agencies: { name: string; abbrev: string }[];
  /** Which configured provider terms this launch matched (chip labels). */
  matchedProviders: string[];
  mission: { name: string; description: string; type: string; orbit: string } | null;
  pad: { name: string; location: string };
  image: string | null;
  /** Highest-priority official webcast, when listed. */
  webcastUrl: string | null;
  /** All listed videos (webcasts, VODs) in priority order — YouTube, X, etc. */
  videos: LaunchVideo[];
  /** People aboard at launch (empty for uncrewed flights). */
  crew: CrewMember[];
  /** Slug of the briefing for this launch — filled by the routes layer. */
  briefingSlug: string | null;
}

export interface LaunchVideo {
  title: string;
  url: string;
  /** Video host, e.g. "youtube.com", "x.com" — '' when unknown. */
  source: string;
}

export interface CrewMember {
  name: string;
  /** e.g. "Commander", "Flight Engineer", "Mission Specialist". */
  role: string;
  /** LL2 astronaut id — links to /api/people/:id. */
  astronautId: number | null;
  agency: string;
}

export interface LaunchListResult {
  launches: Launch[];
  /** When the upstream data was fetched (ISO). */
  fetchedAt: string;
  /** True when upstream failed and this is the last good (expired) data. */
  stale: boolean;
}

type RawRecord = Record<string, unknown>;

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function rec(v: unknown): RawRecord | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as RawRecord) : null;
}

/** Normalize one raw LL2 launch record. Defensive: missing nests become nulls. */
export function normalizeLaunch(raw: unknown): Launch {
  const r = rec(raw) ?? {};
  const status = rec(r.status);
  const lsp = rec(r.launch_service_provider);
  const rocketRec = rec(r.rocket);
  const rocketCfg = rec(rocketRec?.configuration);
  const mission = rec(r.mission);
  const orbit = rec(mission?.orbit);
  const agencies = Array.isArray(mission?.agencies)
    ? mission.agencies
        .map(rec)
        .filter((a): a is RawRecord => a !== null)
        .map((a) => ({ name: str(a.name) ?? '', abbrev: str(a.abbrev) ?? '' }))
        .filter((a) => a.name !== '')
    : [];
  const pad = rec(r.pad);
  const location = rec(pad?.location);
  const image = rec(r.image);
  const netPrecision = rec(r.net_precision);

  let videos: LaunchVideo[] = [];
  if (Array.isArray(r.vid_urls)) {
    const vids = r.vid_urls
      .map(rec)
      .filter((v): v is RawRecord => v !== null && typeof v.url === 'string');
    vids.sort((a, b) => Number(a.priority ?? 99) - Number(b.priority ?? 99));
    videos = vids.map((v) => ({
      title: str(v.title) ?? 'Video',
      url: v.url as string,
      source: str(v.source) ?? '',
    }));
  }

  // Crew rides on rocket.spacecraft_stage (an object in LL2 2.3, but be
  // tolerant of an array) → launch_crew[] with role + astronaut records.
  const stageVal = rocketRec?.spacecraft_stage;
  const stage = rec(Array.isArray(stageVal) ? stageVal[0] : stageVal);
  const crew: CrewMember[] = Array.isArray(stage?.launch_crew)
    ? stage.launch_crew
        .map(rec)
        .filter((c): c is RawRecord => c !== null)
        .map((c) => {
          const astro = rec(c.astronaut);
          return {
            name: str(astro?.name) ?? '',
            role: str(rec(c.role)?.role) ?? '',
            astronautId: typeof astro?.id === 'number' ? astro.id : null,
            agency: str(rec(astro?.agency)?.name) ?? '',
          };
        })
        .filter((c) => c.name !== '')
    : [];

  return {
    id: str(r.id) ?? '',
    name: str(r.name) ?? 'Unknown launch',
    net: str(r.net) ?? '',
    netPrecision: str(netPrecision?.name),
    windowStart: str(r.window_start),
    windowEnd: str(r.window_end),
    status: {
      name: str(status?.name) ?? 'Unknown',
      abbrev: str(status?.abbrev) ?? '?',
    },
    provider: {
      name: str(lsp?.name) ?? 'Unknown provider',
      abbrev: str(lsp?.abbrev) ?? '',
      type: str(lsp?.type) ?? str(rec(lsp?.type)?.name) ?? '',
    },
    rocket: str(rocketCfg?.full_name) ?? str(rocketCfg?.name) ?? 'Unknown rocket',
    vehicleId: typeof rocketCfg?.id === 'number' ? rocketCfg.id : null,
    agencies,
    matchedProviders: [],
    mission: mission
      ? {
          name: str(mission.name) ?? '',
          description: str(mission.description) ?? '',
          type: str(mission.type) ?? '',
          orbit: str(orbit?.name) ?? '',
        }
      : null,
    pad: {
      name: str(pad?.name) ?? '',
      location: str(location?.name) ?? '',
    },
    // Thumbnail preferred: LL2 originals can be tens of MB.
    image: str(image?.thumbnail_url) ?? str(image?.image_url) ?? str(r.image as unknown) ?? null,
    webcastUrl: videos[0]?.url ?? null,
    videos,
    crew,
    briefingSlug: null,
  };
}

function termMatches(term: string, name: string, abbrev: string): boolean {
  const t = term.toLowerCase();
  return name.toLowerCase().includes(t) || (abbrev !== '' && abbrev.toLowerCase().includes(t));
}

/**
 * The configured provider terms this launch matches — against the launch
 * service provider AND the mission's agencies, so a NASA crew flight on a
 * SpaceX rocket matches both "SpaceX" and "NASA". Case-insensitive substring
 * on names and abbrevs. The matched terms become the UI's filter-chip labels.
 */
export function matchedProviders(launch: Launch, terms: string[]): string[] {
  return terms.filter(
    (term) =>
      termMatches(term, launch.provider.name, launch.provider.abbrev) ||
      launch.agencies.some((a) => termMatches(term, a.name, a.abbrev)),
  );
}

export interface LaunchClient {
  getLaunches(kind: LaunchKind): Promise<LaunchListResult>;
}

interface CacheEntry {
  launches: Launch[];
  fetchedAt: number;
}

/**
 * Create the LL2 client with its per-kind TTL cache and single-flight dedup.
 * One instance is shared by the HTTP routes AND the notifier loop so the whole
 * process stays within the upstream rate limit.
 */
export function createLaunchClient(opts: {
  providers: string[];
  cacheTtlMs: number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  now?: () => number;
}): LaunchClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? LL2_BASE;
  const now = opts.now ?? Date.now;
  const cache = new Map<LaunchKind, CacheEntry>();
  const inFlight = new Map<LaunchKind, Promise<LaunchListResult>>();

  async function fetchOne(url: string): Promise<unknown[]> {
    let res: Response;
    try {
      // mode=detailed payloads for 100 launches run to several MB — allow 30s.
      res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw new StoreError(
        `Launch Library request failed: ${err instanceof Error ? err.message : String(err)}`,
        'UPSTREAM',
      );
    }
    if (!res.ok) {
      throw new StoreError(`Launch Library responded ${res.status}`, 'UPSTREAM');
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new StoreError('Launch Library returned invalid JSON', 'UPSTREAM');
    }
    const results = rec(body)?.results;
    if (!Array.isArray(results)) {
      throw new StoreError('Launch Library response missing "results"', 'UPSTREAM');
    }
    return results;
  }

  /** The provider-specific deep-history queries for the configured terms. */
  function agencyUrls(kind: LaunchKind): string[] {
    if (kind !== 'previous') return []; // the broad feed covers upcoming well
    return opts.providers
      .map((term) => KNOWN_AGENCY_IDS[term.toLowerCase()])
      .filter((id): id is number => id !== undefined)
      .map((id) => `${baseUrl}/launches/previous/?limit=100&lsp__id=${id}&mode=detailed&format=json`);
  }

  /**
   * Statuses meaning the launch already flew. LL2's upcoming feed keeps
   * just-flown launches around for a day or so — they belong on the previous
   * list only, so the upcoming feed drops them the moment the status turns
   * terminal. Holds and slips (Go/TBD/TBC with a stale net) are NOT dropped.
   */
  const FLOWN_STATUSES = new Set(['success', 'failure', 'partial failure']);

  async function fetchKind(kind: LaunchKind): Promise<Launch[]> {
    // mode=detailed: heavier payloads, same request count — it's the only
    // mode whose list results include vid_urls (webcast/VOD links).
    const urls = [`${baseUrl}/launches/${kind}/?limit=100&mode=detailed&format=json`, ...agencyUrls(kind)];
    const settled = await Promise.allSettled(urls.map(fetchOne));
    const ok = settled.filter((s): s is PromiseFulfilledResult<unknown[]> => s.status === 'fulfilled');
    if (ok.length === 0) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }
    for (const s of settled) {
      if (s.status === 'rejected') {
        console.warn('[launchApi] supplemental query failed:', (s.reason as Error)?.message);
      }
    }
    const seen = new Set<string>();
    const merged: Launch[] = [];
    for (const results of ok.map((s) => s.value)) {
      for (const raw of results) {
        const launch = normalizeLaunch(raw);
        if (launch.id === '' || seen.has(launch.id)) continue;
        if (kind === 'upcoming' && FLOWN_STATUSES.has(launch.status.abbrev.toLowerCase())) continue;
        seen.add(launch.id);
        const matched = matchedProviders(launch, opts.providers);
        if (matched.length === 0) continue;
        merged.push({ ...launch, matchedProviders: matched });
      }
    }
    return merged;
  }

  async function getLaunches(kind: LaunchKind): Promise<LaunchListResult> {
    // Upcoming needs freshness (dates slip); history barely changes.
    const ttl = kind === 'previous' ? Math.max(opts.cacheTtlMs, PREVIOUS_CACHE_TTL_MS) : opts.cacheTtlMs;
    const entry = cache.get(kind);
    if (entry && now() - entry.fetchedAt < ttl) {
      return { launches: entry.launches, fetchedAt: new Date(entry.fetchedAt).toISOString(), stale: false };
    }

    const pending = inFlight.get(kind);
    if (pending) return pending;

    const p = (async () => {
      try {
        const launches = await fetchKind(kind);
        const fetchedAt = now();
        cache.set(kind, { launches, fetchedAt });
        return { launches, fetchedAt: new Date(fetchedAt).toISOString(), stale: false };
      } catch (err) {
        // Stale-while-error: an expired entry beats a hard failure.
        if (entry) {
          return {
            launches: entry.launches,
            fetchedAt: new Date(entry.fetchedAt).toISOString(),
            stale: true,
          };
        }
        throw err;
      } finally {
        inFlight.delete(kind);
      }
    })();
    inFlight.set(kind, p);
    return p;
  }

  return { getLaunches };
}
