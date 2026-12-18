import { describe, it, expect, vi } from 'vitest';
import {
  createLaunchClient,
  matchedProviders,
  normalizeLaunch,
} from '../src/launchApi.js';
import { StoreError } from '../src/platform/pathSafety.js';

const RAW_LAUNCH = {
  id: 'uuid-1',
  name: 'Falcon 9 Block 5 | Starlink Group 11-42',
  net: '2026-07-20T14:00:00Z',
  net_precision: { name: 'Second' },
  window_start: '2026-07-20T14:00:00Z',
  window_end: '2026-07-20T18:00:00Z',
  status: { name: 'Go for Launch', abbrev: 'Go' },
  launch_service_provider: { name: 'SpaceX', abbrev: 'SpX', type: { name: 'Commercial' } },
  rocket: { configuration: { name: 'Falcon 9', full_name: 'Falcon 9 Block 5' } },
  mission: {
    name: 'Starlink Group 11-42',
    description: 'A batch of satellites.',
    type: 'Communications',
    orbit: { name: 'Polar Orbit' },
  },
  pad: { name: 'SLC-4E', location: { name: 'Vandenberg SFB, CA, USA' } },
  image: { image_url: 'https://img.example/x.jpg', thumbnail_url: 'https://img.example/t.jpg' },
  vid_urls: [
    { priority: 10, url: 'https://unofficial.example', type: { name: 'Unofficial' } },
    { priority: 0, url: 'https://official.example', type: { name: 'Official Webcast' } },
  ],
};

function okResponse(results: unknown[]): Response {
  return new Response(JSON.stringify({ count: results.length, results }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('normalizeLaunch', () => {
  it('normalizes a full record', () => {
    const l = normalizeLaunch(RAW_LAUNCH);
    expect(l.id).toBe('uuid-1');
    expect(l.netPrecision).toBe('Second');
    expect(l.status.abbrev).toBe('Go');
    expect(l.provider.name).toBe('SpaceX');
    expect(l.rocket).toBe('Falcon 9 Block 5');
    expect(l.mission?.orbit).toBe('Polar Orbit');
    expect(l.pad.location).toBe('Vandenberg SFB, CA, USA');
    expect(l.image).toBe('https://img.example/t.jpg');
    expect(l.webcastUrl).toBe('https://official.example');
    expect(l.briefingSlug).toBeNull();
  });

  it('tolerates missing nests', () => {
    const l = normalizeLaunch({ id: 'x', name: 'Mystery', net: '2026-01-01T00:00:00Z' });
    expect(l.mission).toBeNull();
    expect(l.provider.name).toBe('Unknown provider');
    expect(l.rocket).toBe('Unknown rocket');
    expect(l.image).toBeNull();
    expect(l.webcastUrl).toBeNull();
  });
});

describe('matchedProviders', () => {
  const TERMS = ['SpaceX', 'Blue Origin', 'NASA'];

  const launch = (provider: Record<string, unknown>, agencies?: unknown[]) =>
    normalizeLaunch({
      launch_service_provider: provider,
      mission: agencies ? { name: 'm', agencies } : undefined,
    });

  it('matches the provider by name substring, case-insensitively', () => {
    expect(matchedProviders(launch({ name: 'SpaceX' }), TERMS)).toEqual(['SpaceX']);
    expect(matchedProviders(launch({ name: 'blue origin' }), TERMS)).toEqual(['Blue Origin']);
  });

  it('matches NASA via the provider abbrev (SLS launches)', () => {
    const l = launch({ name: 'National Aeronautics and Space Administration', abbrev: 'NASA' });
    expect(matchedProviders(l, TERMS)).toEqual(['NASA']);
  });

  it('matches mission agencies, so NASA missions on SpaceX rockets get both labels', () => {
    const l = launch({ name: 'SpaceX', abbrev: 'SpX' }, [
      { name: 'National Aeronautics and Space Administration', abbrev: 'NASA' },
    ]);
    expect(matchedProviders(l, TERMS)).toEqual(['SpaceX', 'NASA']);
  });

  it('returns [] for non-configured providers', () => {
    expect(matchedProviders(launch({ name: 'Rocket Lab' }), TERMS)).toEqual([]);
    expect(
      matchedProviders(launch({ name: 'China Aerospace Science and Technology Corporation', abbrev: 'CASC' }), TERMS),
    ).toEqual([]);
  });
});

describe('createLaunchClient', () => {
  const OPTS = { providers: ['SpaceX'], cacheTtlMs: 10 * 60_000 };

  it('fetches, filters and caches within the TTL', async () => {
    const other = { ...RAW_LAUNCH, id: 'uuid-2', launch_service_provider: { name: 'Rocket Lab' } };
    const fetchImpl = vi.fn().mockResolvedValue(okResponse([RAW_LAUNCH, other]));
    let clock = 1_000_000;
    const client = createLaunchClient({ ...OPTS, fetchImpl, now: () => clock });

    const first = await client.getLaunches('upcoming');
    expect(first.launches.map((l) => l.id)).toEqual(['uuid-1']);
    expect(first.launches[0]?.matchedProviders).toEqual(['SpaceX']);
    expect(first.stale).toBe(false);

    clock += 60_000; // 1 minute later: still cached
    const second = await client.getLaunches('upcoming');
    expect(second.fetchedAt).toBe(first.fetchedAt);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('drops already-flown launches from the upcoming feed, keeps them in previous', async () => {
    const flown = {
      ...RAW_LAUNCH,
      id: 'uuid-flown',
      status: { name: 'Launch Successful', abbrev: 'Success' },
    };
    const fetchMock = vi.fn(async () => okResponse([RAW_LAUNCH, flown]));
    const client = createLaunchClient({ fetchImpl: fetchMock, providers: ['SpaceX'] });

    const upcoming = await client.getLaunches('upcoming');
    expect(upcoming.launches.map((l) => l.id)).toEqual(['uuid-1']);

    const previous = await client.getLaunches('previous');
    expect(previous.launches.map((l) => l.id)).toContain('uuid-flown');
  });

  it('refetches after the TTL expires', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse([RAW_LAUNCH]));
    let clock = 1_000_000;
    const client = createLaunchClient({ ...OPTS, fetchImpl, now: () => clock });

    await client.getLaunches('upcoming');
    clock += 11 * 60_000;
    await client.getLaunches('upcoming');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('dedupes concurrent requests (single-flight)', async () => {
    let release!: (r: Response) => void;
    const gate = new Promise<Response>((res) => (release = res));
    const fetchImpl = vi.fn().mockReturnValue(gate);
    const client = createLaunchClient({ ...OPTS, fetchImpl });

    const a = client.getLaunches('upcoming');
    const b = client.getLaunches('upcoming');
    release(okResponse([RAW_LAUNCH]));
    const [ra, rb] = await Promise.all([a, b]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(ra.launches).toEqual(rb.launches);
  });

  it('caches kinds independently; previous adds provider deep-history queries', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => okResponse([RAW_LAUNCH]));
    const client = createLaunchClient({ ...OPTS, fetchImpl });
    await client.getLaunches('upcoming');
    await client.getLaunches('previous');
    // upcoming = 1 broad call; previous = broad + lsp__id=121 (SpaceX).
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain('/launches/upcoming/');
    expect(urls[1]).toContain('/launches/previous/');
    expect(urls.some((u) => u.includes('lsp__id=121'))).toBe(true);
  });

  it('merges and dedupes deep-history results, tolerating supplemental failures', async () => {
    const old = {
      ...RAW_LAUNCH,
      id: 'uuid-old',
      name: 'Falcon 1 | Flight 4',
      net: '2008-09-28T23:15:00Z',
    };
    const fetchImpl = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('lsp__id=121')) return okResponse([RAW_LAUNCH, old]);
      return okResponse([RAW_LAUNCH]);
    });
    const client = createLaunchClient({ ...OPTS, fetchImpl });
    const result = await client.getLaunches('previous');
    expect(result.launches.map((l) => l.id).sort()).toEqual(['uuid-1', 'uuid-old']);

    // Supplemental failure → broad results still served.
    const flaky = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('lsp__id=')) throw new Error('supplemental down');
      return okResponse([RAW_LAUNCH]);
    });
    const client2 = createLaunchClient({ ...OPTS, fetchImpl: flaky });
    const partial = await client2.getLaunches('previous');
    expect(partial.launches.map((l) => l.id)).toEqual(['uuid-1']);
    expect(partial.stale).toBe(false);
  });

  it('serves stale data when upstream fails after a successful fetch', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(okResponse([RAW_LAUNCH]))
      .mockRejectedValue(new Error('network down'));
    let clock = 1_000_000;
    const client = createLaunchClient({ ...OPTS, fetchImpl, now: () => clock });

    const fresh = await client.getLaunches('upcoming');
    clock += 11 * 60_000; // expire the cache
    const stale = await client.getLaunches('upcoming');
    expect(stale.stale).toBe(true);
    expect(stale.launches).toEqual(fresh.launches);
  });

  it('throws UPSTREAM on a cold-cache failure', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('refused'));
    const client = createLaunchClient({ ...OPTS, fetchImpl });
    await expect(client.getLaunches('upcoming')).rejects.toSatisfy(
      (e) => e instanceof StoreError && e.code === 'UPSTREAM',
    );
  });

  it('throws UPSTREAM on a non-2xx response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('nope', { status: 500 }));
    const client = createLaunchClient({ ...OPTS, fetchImpl });
    await expect(client.getLaunches('upcoming')).rejects.toSatisfy(
      (e) => e instanceof StoreError && e.code === 'UPSTREAM',
    );
  });
});
