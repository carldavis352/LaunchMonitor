import type { LaunchClient, LaunchListResult } from './launchApi.js';
import { PREVIOUS_CACHE_TTL_MS } from './launchApi.js';
import { mergeHistory, readHistory } from './historyStore.js';

/**
 * Wraps the LL2 client so past launches are backed by the data folder's history
 * archive (see historyStore.ts):
 *
 * - archive fresh (fetched within the TTL) → served straight from the data folder,
 *   zero upstream calls — restarts cost nothing against the rate limit;
 * - archive stale → upstream fetch, merged INTO the archive (which therefore
 *   only grows), merged result served;
 * - upstream down/rate-limited → the archive is served marked stale.
 *
 * `upcoming` passes through untouched — it changes constantly and belongs to
 * the in-memory layer.
 */
export function withHistoryArchive(
  inner: LaunchClient,
  dataDir: string,
  opts: { ttlMs?: number; now?: () => number; minYear?: number } = {},
): LaunchClient {
  const ttlMs = opts.ttlMs ?? PREVIOUS_CACHE_TTL_MS;
  const now = opts.now ?? Date.now;
  // Hard history floor: launches before Jan 1 of minYear never enter the app —
  // there is nothing to "search for" in time periods before it.
  const floor = `${opts.minYear ?? 1957}-01-01`;
  const inRange = (launches: LaunchListResult['launches']) => launches.filter((l) => l.net >= floor);

  return {
    async getLaunches(kind): Promise<LaunchListResult> {
      if (kind !== 'previous') return inner.getLaunches(kind);

      const archive = readHistory(dataDir);
      const archiveAge =
        archive.fetchedAt !== null ? now() - Date.parse(archive.fetchedAt) : Number.POSITIVE_INFINITY;
      if (archive.launches.length > 0 && archiveAge < ttlMs) {
        return { launches: inRange(archive.launches), fetchedAt: archive.fetchedAt!, stale: false };
      }

      try {
        const result = await inner.getLaunches('previous');
        // On a stale in-memory result keep the archive's own fetchedAt so the
        // next request still tries upstream.
        const stamp = result.stale ? (archive.fetchedAt ?? result.fetchedAt) : result.fetchedAt;
        const merged = mergeHistory(dataDir, inRange(result.launches), stamp);
        return { launches: inRange(merged.launches), fetchedAt: result.fetchedAt, stale: result.stale };
      } catch (err) {
        if (archive.launches.length > 0) {
          return {
            launches: inRange(archive.launches),
            fetchedAt: archive.fetchedAt ?? new Date(0).toISOString(),
            stale: true,
          };
        }
        throw err;
      }
    },
  };
}
