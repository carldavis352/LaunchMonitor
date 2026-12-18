import { StoreError } from './platform/pathSafety.js';
import { LL2_BASE } from './launchApi.js';

/**
 * Rocket (launcher-configuration) profiles from Launch Library 2 —
 * `/launcher_configurations/{id}/?mode=detailed` has dimensions, thrust,
 * capacities, cost, reliability stats and a description. Vehicle specs change
 * on the timescale of years, so the cache TTL here is much longer than the
 * launch lists'. Same rules: in-memory, upstream data only, never data-folder
 * content.
 */

export interface Vehicle {
  id: number;
  name: string;
  fullName: string;
  variant: string | null;
  description: string | null;
  manufacturer: string | null;
  reusable: boolean | null;
  active: boolean | null;
  lengthM: number | null;
  diameterM: number | null;
  launchMassT: number | null;
  thrustKn: number | null;
  leoCapacityKg: number | null;
  gtoCapacityKg: number | null;
  minStage: number | null;
  maxStage: number | null;
  launchCostUsd: number | null;
  maidenFlight: string | null;
  totalLaunches: number | null;
  successfulLaunches: number | null;
  failedLaunches: number | null;
  consecutiveSuccesses: number | null;
  attemptedLandings: number | null;
  successfulLandings: number | null;
  image: string | null;
  infoUrl: string | null;
  wikiUrl: string | null;
  /** Slug of the vehicle note for this vehicle — filled by the routes layer. */
  noteSlug: string | null;
}

type RawRecord = Record<string, unknown>;

function rec(v: unknown): RawRecord | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as RawRecord) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function bool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null;
}

/** Normalize one raw launcher-configuration record. Defensive: absent → null. */
export function normalizeVehicle(raw: unknown, id: number): Vehicle {
  const r = rec(raw) ?? {};
  const image = rec(r.image);
  return {
    id: num(r.id) ?? id,
    name: str(r.name) ?? 'Unknown vehicle',
    fullName: str(r.full_name) ?? str(r.name) ?? 'Unknown vehicle',
    variant: str(r.variant),
    description: str(r.description),
    manufacturer: str(rec(r.manufacturer)?.name),
    reusable: bool(r.reusable),
    active: bool(r.active),
    lengthM: num(r.length),
    diameterM: num(r.diameter),
    launchMassT: num(r.launch_mass),
    thrustKn: num(r.to_thrust),
    leoCapacityKg: num(r.leo_capacity),
    gtoCapacityKg: num(r.gto_capacity),
    minStage: num(r.min_stage),
    maxStage: num(r.max_stage),
    launchCostUsd: num(r.launch_cost),
    maidenFlight: str(r.maiden_flight),
    totalLaunches: num(r.total_launch_count),
    successfulLaunches: num(r.successful_launches),
    failedLaunches: num(r.failed_launches),
    consecutiveSuccesses: num(r.consecutive_successful_launches),
    attemptedLandings: num(r.attempted_landings),
    successfulLandings: num(r.successful_landings),
    // Thumbnail preferred: LL2 originals can be tens of MB.
    image: str(image?.thumbnail_url) ?? str(image?.image_url) ?? str(r.image as unknown) ?? null,
    infoUrl: str(r.info_url),
    wikiUrl: str(r.wiki_url),
    noteSlug: null,
  };
}

export interface VehicleClient {
  getVehicle(id: number): Promise<Vehicle>;
}

/** Vehicle specs barely change — cache for a day. */
export const VEHICLE_CACHE_TTL_MS = 24 * 60 * 60_000;

export function createVehicleClient(opts: {
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  now?: () => number;
}): VehicleClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? LL2_BASE;
  const cacheTtlMs = opts.cacheTtlMs ?? VEHICLE_CACHE_TTL_MS;
  const now = opts.now ?? Date.now;
  const cache = new Map<number, { vehicle: Vehicle; fetchedAt: number }>();
  const inFlight = new Map<number, Promise<Vehicle>>();

  async function getVehicle(id: number): Promise<Vehicle> {
    const entry = cache.get(id);
    if (entry && now() - entry.fetchedAt < cacheTtlMs) return entry.vehicle;

    const pending = inFlight.get(id);
    if (pending) return pending;

    const p = (async () => {
      try {
        const url = `${baseUrl}/launcher_configurations/${id}/?mode=detailed&format=json`;
        let res: Response;
        try {
          res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
        } catch (err) {
          if (entry) return entry.vehicle; // stale-while-error
          throw new StoreError(
            `Launch Library request failed: ${err instanceof Error ? err.message : String(err)}`,
            'UPSTREAM',
          );
        }
        if (res.status === 404) {
          throw new StoreError(`No vehicle with id ${id}`, 'NOT_FOUND');
        }
        if (!res.ok) {
          if (entry) return entry.vehicle;
          throw new StoreError(`Launch Library responded ${res.status}`, 'UPSTREAM');
        }
        let body: unknown;
        try {
          body = await res.json();
        } catch {
          throw new StoreError('Launch Library returned invalid JSON', 'UPSTREAM');
        }
        const vehicle = normalizeVehicle(body, id);
        cache.set(id, { vehicle, fetchedAt: now() });
        return vehicle;
      } finally {
        inFlight.delete(id);
      }
    })();
    inFlight.set(id, p);
    return p;
  }

  return { getVehicle };
}
