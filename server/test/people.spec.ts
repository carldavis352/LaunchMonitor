import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createAstronautClient,
  normalizeAstronaut,
  type Astronaut,
} from '../src/astronautApi.js';
import { normalizeLaunch } from '../src/launchApi.js';
import {
  listPeopleNotes,
  mergePeopleArchive,
  peopleNoteIndexById,
  readPeopleArchive,
  withPeopleArchive,
} from '../src/peopleStore.js';
import { StoreError } from '../src/platform/pathSafety.js';

const DATA_DIR = 'data';
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lm-people-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const RAW_ASTRO = (id: number, name: string, firstFlight: string | null = null) => ({
  id,
  name,
  status: { name: 'Retired' },
  agency: { name: 'National Aeronautics and Space Administration', abbrev: 'NASA' },
  nationality: [{ name: 'United States of America' }],
  first_flight: firstFlight,
  flights_count: 2,
  spacewalks_count: 1,
  time_in_space: 'P12DT4H30M',
  in_space: false,
  image: { thumbnail_url: 'https://img/thumb.jpg', image_url: 'https://img/full.jpg' },
  wiki: 'https://en.wikipedia.org/wiki/X',
  bio: 'An astronaut.',
});

function astro(id: number, name: string, firstFlight: string | null = null): Astronaut {
  return normalizeAstronaut(RAW_ASTRO(id, name, firstFlight));
}

describe('normalizeAstronaut', () => {
  it('flattens the record and prefers the thumbnail', () => {
    const a = astro(4, 'Buzz Aldrin', '1966-11-11T20:46:33Z');
    expect(a.name).toBe('Buzz Aldrin');
    expect(a.agency.abbrev).toBe('NASA');
    expect(a.nationality).toEqual(['United States of America']);
    expect(a.image).toBe('https://img/thumb.jpg');
    expect(a.flightsCount).toBe(2);
    expect(a.status).toBe('Retired');
  });

  it('tolerates an empty record', () => {
    const a = normalizeAstronaut({});
    expect(a.id).toBe(0);
    expect(a.name).toBe('Unknown');
    expect(a.nationality).toEqual([]);
  });
});

describe('normalizeLaunch crew', () => {
  it('extracts launch crew from the spacecraft stage', () => {
    const l = normalizeLaunch({
      id: 'x',
      name: 'Crewed',
      net: '2026-01-01T00:00:00Z',
      rocket: {
        configuration: { name: 'Soyuz' },
        spacecraft_stage: {
          launch_crew: [
            {
              role: { role: 'Commander' },
              astronaut: { id: 650, name: 'Pyotr Dubrov', agency: { name: 'ROSCOSMOS' } },
            },
            {
              role: { role: 'Flight Engineer' },
              astronaut: { id: 713, name: 'Anil Menon', agency: { name: 'NASA' } },
            },
          ],
        },
      },
    });
    expect(l.crew).toHaveLength(2);
    expect(l.crew[0]).toEqual({
      name: 'Pyotr Dubrov',
      role: 'Commander',
      astronautId: 650,
      agency: 'ROSCOSMOS',
    });
  });

  it('returns an empty crew for uncrewed launches', () => {
    expect(normalizeLaunch({ id: 'x', name: 'Sat', net: '2026-01-01T00:00:00Z' }).crew).toEqual([]);
  });
});

describe('astronaut client', () => {
  it('pages through each agency and merges by id', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => RAW_ASTRO(i + 1, `A${i + 1}`));
    const page2 = [RAW_ASTRO(101, 'A101')];
    const responses = [
      { count: 101, next: 'yes', results: page1 },
      { count: 101, next: null, results: page2 },
      { count: 1, next: null, results: [RAW_ASTRO(101, 'A101 again'), RAW_ASTRO(500, 'B1')] },
    ];
    let call = 0;
    const fetchImpl = vi.fn().mockImplementation(async () => {
      const body = responses[Math.min(call++, responses.length - 1)];
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const client = createAstronautClient({ agencyIds: [44, 121], fetchImpl });
    const result = await client.getAstronauts();
    expect(result.astronauts).toHaveLength(102); // 101 unique + B1; dup id 101 merged
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('serves stale on upstream failure after a good fetch', async () => {
    let fail = false;
    const fetchImpl = vi.fn().mockImplementation(async () => {
      if (fail) throw new Error('down');
      return new Response(
        JSON.stringify({ count: 1, next: null, results: [RAW_ASTRO(1, 'A')] }),
        { status: 200 },
      );
    });
    let t = 0;
    const client = createAstronautClient({ agencyIds: [44], fetchImpl, cacheTtlMs: 10, now: () => t });
    await client.getAstronauts();
    fail = true;
    t = 100; // expire
    const result = await client.getAstronauts();
    expect(result.stale).toBe(true);
    expect(result.astronauts).toHaveLength(1);
  });

  it('returns a partial roster (not an error) when paging is rate-limited', async () => {
    // First agency's page returns 100 with more to come, then a 429 mid-paging.
    const page = Array.from({ length: 100 }, (_, i) => RAW_ASTRO(i + 1, `A${i + 1}`));
    let call = 0;
    const fetchImpl = vi.fn().mockImplementation(async () => {
      call += 1;
      if (call === 1) return new Response(JSON.stringify({ next: 'more', results: page }), { status: 200 });
      return new Response('rate limited', { status: 429 });
    });
    const client = createAstronautClient({ agencyIds: [44], fetchImpl });
    const result = await client.getAstronauts();
    expect(result.complete).toBe(false);
    expect(result.stale).toBe(true);
    expect(result.astronauts).toHaveLength(100); // what we got, not an exception
  });

  it('throws only when the very first page fails', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('nope', { status: 429 }));
    const client = createAstronautClient({ agencyIds: [44], fetchImpl });
    await expect(client.getAstronauts()).rejects.toThrow();
  });
});

describe('people archive', () => {
  it('merges by id sorted by first flight and persists', () => {
    mergePeopleArchive(join(root, DATA_DIR), [astro(2, 'Later', '1998-01-01T00:00:00Z')], '2026-01-01T00:00:00Z');
    const merged = mergePeopleArchive(
      join(root, DATA_DIR),
      [astro(1, 'Earlier', '1961-05-05T00:00:00Z'), astro(3, 'Unflown', null)],
      '2026-02-01T00:00:00Z',
    );
    expect(merged.astronauts.map((a) => a.name)).toEqual(['Earlier', 'Later', 'Unflown']);
    expect(readPeopleArchive(join(root, DATA_DIR)).astronauts).toHaveLength(3);
  });

  it('withPeopleArchive serves a fresh archive without upstream calls', async () => {
    const NOW = Date.parse('2026-07-18T12:00:00Z');
    mergePeopleArchive(join(root, DATA_DIR), [astro(1, 'A')], new Date(NOW - 1000).toISOString());
    const inner = { getAstronauts: vi.fn() };
    const client = withPeopleArchive(inner, join(root, DATA_DIR), { now: () => NOW });
    const result = await client.getAstronauts();
    expect(result.astronauts).toHaveLength(1);
    expect(inner.getAstronauts).not.toHaveBeenCalled();
  });

  it('withPeopleArchive falls back to the archive when upstream fails', async () => {
    const NOW = Date.parse('2026-07-18T12:00:00Z');
    const old = new Date(NOW - 30 * 24 * 60 * 60_000).toISOString();
    mergePeopleArchive(join(root, DATA_DIR), [astro(1, 'A')], old);
    const inner = {
      getAstronauts: vi.fn().mockRejectedValue(new StoreError('429', 'UPSTREAM')),
    };
    const client = withPeopleArchive(inner, join(root, DATA_DIR), { now: () => NOW });
    const result = await client.getAstronauts();
    expect(result.stale).toBe(true);
    expect(result.astronauts).toHaveLength(1);
  });
});

describe('people notes', () => {
  it('lists notes and indexes them by personId', () => {
    const dir = join(join(root, DATA_DIR), 'people');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'buzz-aldrin.md'), '---\npersonId: 4\n---\n# Buzz Aldrin\n\nBody.\n', 'utf-8');
    writeFileSync(join(dir, 'gene-kranz.md'), '---\nperson: Gene Kranz\n---\n# Gene Kranz\n', 'utf-8');
    // The astronauts.json archive must not appear as a note.
    writeFileSync(join(dir, 'astronauts.json'), '{"fetchedAt":null,"astronauts":[]}', 'utf-8');

    const notes = listPeopleNotes(join(root, DATA_DIR));
    expect(notes.map((n) => n.slug).sort()).toEqual(['buzz-aldrin', 'gene-kranz']);
    const index = peopleNoteIndexById(join(root, DATA_DIR));
    expect(index.get(4)).toBe('buzz-aldrin');
    expect(index.size).toBe(1); // Kranz has no personId
  });
});
