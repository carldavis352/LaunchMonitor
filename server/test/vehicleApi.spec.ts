import { describe, it, expect, vi } from 'vitest';
import { createVehicleClient, normalizeVehicle } from '../src/vehicleApi.js';
import { StoreError } from '../src/platform/pathSafety.js';

const RAW_SLS = {
  id: 143,
  name: 'Space Launch System (SLS)',
  full_name: 'Space Launch System Block 1',
  variant: 'Block 1',
  description: 'Super heavy-lift launch vehicle for Artemis.',
  manufacturer: { name: 'National Aeronautics and Space Administration' },
  reusable: false,
  active: true,
  length: 98.0,
  diameter: 8.4,
  launch_mass: 2600.0,
  to_thrust: 39000,
  leo_capacity: 95000,
  maiden_flight: '2022-11-16',
  min_stage: 2,
  max_stage: 2,
  total_launch_count: 2,
  successful_launches: 2,
  failed_launches: 0,
  consecutive_successful_launches: 2,
  image: { image_url: 'https://img.example/sls.jpg' },
  info_url: 'https://www.nasa.gov/sls',
  wiki_url: 'https://en.wikipedia.org/wiki/Space_Launch_System',
};

function okResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('normalizeVehicle', () => {
  it('normalizes a full record', () => {
    const v = normalizeVehicle(RAW_SLS, 143);
    expect(v.id).toBe(143);
    expect(v.fullName).toBe('Space Launch System Block 1');
    expect(v.manufacturer).toContain('National Aeronautics');
    expect(v.lengthM).toBe(98.0);
    expect(v.thrustKn).toBe(39000);
    expect(v.leoCapacityKg).toBe(95000);
    expect(v.gtoCapacityKg).toBeNull();
    expect(v.totalLaunches).toBe(2);
    expect(v.reusable).toBe(false);
    expect(v.image).toBe('https://img.example/sls.jpg');
    expect(v.wikiUrl).toContain('wikipedia');
    expect(v.noteSlug).toBeNull();
  });

  it('tolerates a sparse record', () => {
    const v = normalizeVehicle({ name: 'Mystery Rocket' }, 7);
    expect(v.id).toBe(7);
    expect(v.fullName).toBe('Mystery Rocket');
    expect(v.lengthM).toBeNull();
    expect(v.description).toBeNull();
  });
});

describe('createVehicleClient', () => {
  it('fetches by id and caches within the TTL', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => okResponse(RAW_SLS));
    let clock = 1_000_000;
    const client = createVehicleClient({ fetchImpl, now: () => clock, cacheTtlMs: 60_000 });

    const a = await client.getVehicle(143);
    expect(a.name).toContain('SLS');
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('/launcher_configurations/143/');

    clock += 30_000;
    await client.getVehicle(143);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    clock += 60_000;
    await client.getVehicle(143);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('dedupes concurrent fetches for the same id', async () => {
    let release!: (r: Response) => void;
    const gate = new Promise<Response>((res) => (release = res));
    const fetchImpl = vi.fn().mockReturnValue(gate);
    const client = createVehicleClient({ fetchImpl });

    const a = client.getVehicle(143);
    const b = client.getVehicle(143);
    release(okResponse(RAW_SLS));
    await Promise.all([a, b]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps 404 to NOT_FOUND', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse({ detail: 'Not found.' }, 404));
    const client = createVehicleClient({ fetchImpl });
    await expect(client.getVehicle(999999)).rejects.toSatisfy(
      (e) => e instanceof StoreError && e.code === 'NOT_FOUND',
    );
  });

  it('serves stale on upstream failure, throws UPSTREAM cold', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(okResponse(RAW_SLS))
      .mockRejectedValue(new Error('down'));
    let clock = 1_000_000;
    const client = createVehicleClient({ fetchImpl, now: () => clock, cacheTtlMs: 1_000 });

    const fresh = await client.getVehicle(143);
    clock += 5_000;
    const stale = await client.getVehicle(143);
    expect(stale).toEqual(fresh);

    await expect(client.getVehicle(42)).rejects.toSatisfy(
      (e) => e instanceof StoreError && e.code === 'UPSTREAM',
    );
  });
});
