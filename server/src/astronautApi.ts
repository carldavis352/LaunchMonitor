import { StoreError } from './platform/pathSafety.js';

/**
 * Launch Library 2 astronaut client. Pulls everyone registered under the
 * configured agencies (NASA, SpaceX, Blue Origin by default) — the data
 * behind the People section. Same caching discipline as launchApi: in-memory
 * TTL + single-flight + stale-while-error, and the durable copy lives in the
 * data-folder archive (peopleStore.ts), so upstream is touched rarely.
 */

export const LL2_BASE = 'https://ll.thespacedevs.com/2.3.0';

/** LL2 agency ids to pull astronauts for (see launchApi.KNOWN_AGENCY_IDS). */
export const DEFAULT_ASTRONAUT_AGENCY_IDS = [44, 121, 141]; // NASA, SpaceX, Blue Origin

/** People change rarely — a day of in-memory freshness is plenty. */
export const ASTRONAUT_CACHE_TTL_MS = 24 * 60 * 60_000;

export interface Astronaut {
  id: number;
  name: string;
  agency: { name: string; abbrev: string };
  /** "Active", "Retired", "Deceased", ... */
  status: string;
  /** Country names, e.g. ["United States of America"]. */
  nationality: string[];
  dateOfBirth: string | null;
  dateOfDeath: string | null;
  firstFlight: string | null;
  lastFlight: string | null;
  flightsCount: number | null;
  spacewalksCount: number | null;
  /** ISO-8601 duration, e.g. "P185DT12H10M5S". */
  timeInSpace: string | null;
  bio: string | null;
  image: string | null;
  wiki: string | null;
  inSpace: boolean;
  /** Slug of the people note — filled by the routes layer. */
  noteSlug: string | null;
}

export interface AstronautListResult {
  astronauts: Astronaut[];
  fetchedAt: string;
  stale: boolean;
  /** False when the roster fetch was cut short (e.g. rate-limited mid-paging). */
  complete: boolean;
}

type RawRecord = Record<string, unknown>;

function rec(v: unknown): RawRecord | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as RawRecord) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' ? v : null;
}

/** Normalize one raw LL2 astronaut record. Defensive throughout. */
export function normalizeAstronaut(raw: unknown): Astronaut {
  const r = rec(raw) ?? {};
  const agency = rec(r.agency);
  const image = rec(r.image);
  const nationality = Array.isArray(r.nationality)
    ? r.nationality
        .map(rec)
        .filter((n): n is RawRecord => n !== null)
        .map((n) => str(n.name) ?? '')
        .filter((n) => n !== '')
    : [];
  return {
    id: num(r.id) ?? 0,
    name: str(r.name) ?? 'Unknown',
    agency: { name: str(agency?.name) ?? '', abbrev: str(agency?.abbrev) ?? '' },
    status: str(rec(r.status)?.name) ?? '',
    nationality,
    dateOfBirth: str(r.date_of_birth),
    dateOfDeath: str(r.date_of_death),
    firstFlight: str(r.first_flight),
    lastFlight: str(r.last_flight),
    flightsCount: num(r.flights_count),
    spacewalksCount: num(r.spacewalks_count),
    timeInSpace: str(r.time_in_space),
    bio: str(r.bio),
    image: str(image?.thumbnail_url) ?? str(image?.image_url) ?? null,
    wiki: str(r.wiki),
    inSpace: r.in_space === true,
    noteSlug: null,
  };
}

export interface AstronautClient {
  getAstronauts(): Promise<AstronautListResult>;
}

export function createAstronautClient(opts: {
  agencyIds?: number[];
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  now?: () => number;
}): AstronautClient {
  const agencyIds = opts.agencyIds ?? DEFAULT_ASTRONAUT_AGENCY_IDS;
  const ttl = opts.cacheTtlMs ?? ASTRONAUT_CACHE_TTL_MS;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? LL2_BASE;
  const now = opts.now ?? Date.now;

  let cache: { astronauts: Astronaut[]; fetchedAt: number } | null = null;
  let inFlight: Promise<AstronautListResult> | null = null;

  async function fetchPage(url: string): Promise<{ results: unknown[]; next: boolean }> {
    let res: Response;
    try {
      res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw new StoreError(
        `Launch Library astronaut request failed: ${err instanceof Error ? err.message : String(err)}`,
        'UPSTREAM',
      );
    }
    if (!res.ok) throw new StoreError(`Launch Library responded ${res.status}`, 'UPSTREAM');
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new StoreError('Launch Library returned invalid JSON', 'UPSTREAM');
    }
    const b = rec(body);
    const results = Array.isArray(b?.results) ? b.results : [];
    return { results, next: str(b?.next) !== null };
  }

  /**
   * Page through every configured agency's roster. Tolerant of a mid-paging
   * failure (the roster is ~24 requests but LL2 allows only 15/hour): if a
   * page 429s after we already have some people, return what we've got and
   * mark the result incomplete rather than throwing it all away. The caller
   * merges partials into the data-folder archive, so the roster accumulates across
   * attempts and self-heals — only a total failure (zero people) propagates.
   */
  async function fetchAll(): Promise<{ astronauts: Astronaut[]; complete: boolean }> {
    const byId = new Map<number, Astronaut>();
    try {
      for (const agencyId of agencyIds) {
        for (let offset = 0; offset < 800; offset += 100) {
          const url = `${baseUrl}/astronauts/?format=json&limit=100&offset=${offset}&agency_ids=${agencyId}`;
          const { results, next } = await fetchPage(url);
          for (const raw of results) {
            const a = normalizeAstronaut(raw);
            if (a.id !== 0) byId.set(a.id, a);
          }
          if (!next || results.length === 0) break;
        }
      }
    } catch (err) {
      if (byId.size === 0) throw err; // nothing yet — real failure
      return { astronauts: [...byId.values()], complete: false };
    }
    return { astronauts: [...byId.values()], complete: true };
  }

  async function getAstronauts(): Promise<AstronautListResult> {
    if (cache && now() - cache.fetchedAt < ttl) {
      return {
        astronauts: cache.astronauts,
        fetchedAt: new Date(cache.fetchedAt).toISOString(),
        stale: false,
        complete: true,
      };
    }
    if (inFlight) return inFlight;
    const prev = cache;
    const p = (async () => {
      try {
        const { astronauts, complete } = await fetchAll();
        const fetchedAt = now();
        // Only cache a COMPLETE roster as fresh; a partial (rate-limited) fetch
        // is returned but not cached, so the next request keeps filling it in.
        if (complete) cache = { astronauts, fetchedAt };
        return { astronauts, fetchedAt: new Date(fetchedAt).toISOString(), stale: !complete, complete };
      } catch (err) {
        if (prev) {
          return {
            astronauts: prev.astronauts,
            fetchedAt: new Date(prev.fetchedAt).toISOString(),
            stale: true,
            complete: true,
          };
        }
        throw err;
      } finally {
        inFlight = null;
      }
    })();
    inFlight = p;
    return p;
  }

  return { getAstronauts };
}
