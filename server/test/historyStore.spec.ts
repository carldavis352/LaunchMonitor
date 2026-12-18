import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mergeHistory, readHistory } from '../src/historyStore.js';
import { withHistoryArchive } from '../src/archiveClient.js';
import { normalizeLaunch, type Launch, type LaunchClient } from '../src/launchApi.js';
import { StoreError } from '../src/platform/pathSafety.js';

const DATA_DIR = 'data';
let root: string;

function launch(id: string, net: string): Launch {
  return { ...normalizeLaunch({ id, name: `Launch ${id}`, net }), matchedProviders: ['SpaceX'] };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lm-history-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('historyStore', () => {
  it('returns an empty archive for a missing or corrupt file', () => {
    expect(readHistory(join(root, DATA_DIR))).toEqual({ fetchedAt: null, launches: [] });
    mkdirSync(join(join(root, DATA_DIR), 'history'), { recursive: true });
    writeFileSync(join(join(root, DATA_DIR), 'history', 'launches.json'), '{not json', 'utf-8');
    expect(readHistory(join(root, DATA_DIR))).toEqual({ fetchedAt: null, launches: [] });
  });

  it('tolerates a UTF-8 BOM on the archive file', () => {
    mergeHistory(join(root, DATA_DIR), [launch('a', '2020-01-01T00:00:00Z')], '2026-01-01T00:00:00Z');
    const p = join(join(root, DATA_DIR), 'history', 'launches.json');
    writeFileSync(p, '\uFEFF' + readFileSync(p, 'utf-8'), 'utf-8');
    expect(readHistory(join(root, DATA_DIR)).launches).toHaveLength(1);
  });

  it('preserves an unreadable archive aside instead of silently replacing it', () => {
    const dir = join(join(root, DATA_DIR), 'history');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'launches.json'), '{definitely not json', 'utf-8');

    const merged = mergeHistory(
      join(root, DATA_DIR),
      [launch('a', '2020-01-01T00:00:00Z')],
      '2026-01-01T00:00:00Z',
    );
    expect(merged.launches).toHaveLength(1);
    expect(readdirSync(dir).some((f) => f.includes('.corrupt~'))).toBe(true);
  });

  it('merges by id (fresh wins), sorts newest-first, and persists', () => {
    mergeHistory(join(root, DATA_DIR), [launch('a', '2020-01-01T00:00:00Z')], '2026-01-01T00:00:00Z');
    const updatedA = { ...launch('a', '2020-01-01T00:00:00Z'), name: 'Updated A' };
    const merged = mergeHistory(
      join(root, DATA_DIR),
      [updatedA, launch('b', '2024-01-01T00:00:00Z')],
      '2026-02-01T00:00:00Z',
    );

    expect(merged.launches.map((l) => l.id)).toEqual(['b', 'a']); // newest net first
    expect(merged.launches[1]?.name).toBe('Updated A');
    expect(merged.fetchedAt).toBe('2026-02-01T00:00:00Z');

    // Written to disk and re-readable.
    const onDisk = JSON.parse(
      readFileSync(join(join(root, DATA_DIR), 'history', 'launches.json'), 'utf-8'),
    );
    expect(onDisk.launches).toHaveLength(2);
    expect(readHistory(join(root, DATA_DIR)).launches).toHaveLength(2);
  });
});

describe('withHistoryArchive', () => {
  const NOW = Date.parse('2026-07-17T12:00:00Z');

  function innerWith(result: Launch[] | Error): { client: LaunchClient; calls: () => number } {
    const getLaunches = vi.fn().mockImplementation(async () => {
      if (result instanceof Error) throw result;
      return { launches: result, fetchedAt: new Date(NOW).toISOString(), stale: false };
    });
    return { client: { getLaunches }, calls: () => getLaunches.mock.calls.length };
  }

  it('serves a fresh archive without calling upstream', async () => {
    mergeHistory(join(root, DATA_DIR), [launch('a', '2020-01-01T00:00:00Z')], new Date(NOW - 60_000).toISOString());
    const { client: inner, calls } = innerWith([]);
    const client = withHistoryArchive(inner, join(root, DATA_DIR), { now: () => NOW });

    const result = await client.getLaunches('previous');
    expect(result.launches.map((l) => l.id)).toEqual(['a']);
    expect(result.stale).toBe(false);
    expect(calls()).toBe(0);
  });

  it('refreshes a stale archive and merges the result into it', async () => {
    const old = new Date(NOW - 7 * 60 * 60_000).toISOString(); // > 6h TTL
    mergeHistory(join(root, DATA_DIR), [launch('a', '2020-01-01T00:00:00Z')], old);
    const { client: inner } = innerWith([launch('b', '2024-01-01T00:00:00Z')]);
    const client = withHistoryArchive(inner, join(root, DATA_DIR), { now: () => NOW });

    const result = await client.getLaunches('previous');
    expect(result.launches.map((l) => l.id)).toEqual(['b', 'a']); // archive grew
    expect(readHistory(join(root, DATA_DIR)).launches).toHaveLength(2);
  });

  it('serves the archive stale when upstream fails', async () => {
    const old = new Date(NOW - 8 * 60 * 60_000).toISOString();
    mergeHistory(join(root, DATA_DIR), [launch('a', '2020-01-01T00:00:00Z')], old);
    const { client: inner } = innerWith(new StoreError('Launch Library responded 429', 'UPSTREAM'));
    const client = withHistoryArchive(inner, join(root, DATA_DIR), { now: () => NOW });

    const result = await client.getLaunches('previous');
    expect(result.stale).toBe(true);
    expect(result.launches.map((l) => l.id)).toEqual(['a']);
  });

  it('rethrows when upstream fails and the archive is empty', async () => {
    const { client: inner } = innerWith(new StoreError('down', 'UPSTREAM'));
    const client = withHistoryArchive(inner, join(root, DATA_DIR), { now: () => NOW });
    await expect(client.getLaunches('previous')).rejects.toSatisfy(
      (e) => e instanceof StoreError && e.code === 'UPSTREAM',
    );
  });

  it('drops launches before the configured history floor', async () => {
    const old = new Date(NOW - 8 * 60 * 60_000).toISOString();
    mergeHistory(
      join(root, DATA_DIR),
      [launch('ancient', '1948-06-01T00:00:00Z'), launch('ok', '1962-10-03T00:00:00Z')],
      old,
    );
    const { client: inner } = innerWith(new StoreError('down', 'UPSTREAM'));
    const client = withHistoryArchive(inner, join(root, DATA_DIR), { now: () => NOW, minYear: 1957 });

    const result = await client.getLaunches('previous');
    expect(result.launches.map((l) => l.id)).toEqual(['ok']);
  });

  it('passes upcoming straight through', async () => {
    const { client: inner, calls } = innerWith([launch('u', '2026-08-01T00:00:00Z')]);
    const client = withHistoryArchive(inner, join(root, DATA_DIR), { now: () => NOW });
    const result = await client.getLaunches('upcoming');
    expect(result.launches).toHaveLength(1);
    expect(calls()).toBe(1);
  });
});
