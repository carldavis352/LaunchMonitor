import { copyFileSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from './platform/atomicWrite.js';
import { safeResolve } from './platform/pathSafety.js';
import type { Launch } from './launchApi.js';

/**
 * The launch-history archive: `<dataDir>/history/launches.json`.
 *
 * This is NOT a cache — it's an accumulating archive and the durable source
 * of truth for past launches. Every successful upstream fetch merges into it
 * (keyed by LL2 launch id, newest data wins), so the archive only grows:
 * restarts don't lose it, rate-limited hours are served from it, and over
 * time it reaches further back than any single API page. Being a plain file,
 * it also rides along in the Drive sync and git history.
 */

const HISTORY_DIR = 'history';
const HISTORY_FILE = 'launches.json';

export interface HistoryArchive {
  /** When the archive last merged a successful upstream fetch (ISO), or null. */
  fetchedAt: string | null;
  launches: Launch[];
}

function historyPath(dataDir: string): string {
  return safeResolve(dataDir, HISTORY_DIR, HISTORY_FILE);
}

/** Tolerate a UTF-8 BOM (editors and some tools prepend one; JSON.parse rejects it). */
function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function readInternal(
  dataDir: string,
): { archive: HistoryArchive; corrupt: boolean } {
  const empty: HistoryArchive = { fetchedAt: null, launches: [] };
  let text: string;
  try {
    text = readFileSync(historyPath(dataDir), 'utf-8');
  } catch {
    return { archive: empty, corrupt: false }; // missing file: a fresh data folder, not corruption
  }
  try {
    const parsed = JSON.parse(stripBom(text)) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { archive: empty, corrupt: true };
    }
    const obj = parsed as Record<string, unknown>;
    const launches = Array.isArray(obj.launches)
      ? (obj.launches as Launch[]).map((l) => ({ ...l, videos: l.videos ?? [], crew: l.crew ?? [] }))
      : [];
    const fetchedAt = typeof obj.fetchedAt === 'string' ? obj.fetchedAt : null;
    return { archive: { fetchedAt, launches }, corrupt: false };
  } catch {
    return { archive: empty, corrupt: true };
  }
}

/** Read the archive, tolerating a missing or corrupt file. */
export function readHistory(dataDir: string): HistoryArchive {
  return readInternal(dataDir).archive;
}

/**
 * Merge freshly fetched launches into the archive (new data wins per id),
 * write it atomically, and return the merged archive sorted newest-first.
 */
export function mergeHistory(
  dataDir: string,
  fresh: Launch[],
  fetchedAt: string,
): HistoryArchive {
  const { archive: existing, corrupt } = readInternal(dataDir);
  if (corrupt) {
    // The archive is the ONLY durable copy of deep history — an unreadable
    // file must never be silently replaced. Preserve it for manual recovery.
    const aside =
      historyPath(dataDir) +
      `.corrupt~${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try {
      copyFileSync(historyPath(dataDir), aside);
      console.error(`[historyStore] archive was unreadable — preserved a copy at ${aside}`);
    } catch {
      /* best effort */
    }
  }
  const byId = new Map<string, Launch>();
  for (const l of existing.launches) {
    if (l && typeof l.id === 'string' && l.id !== '') byId.set(l.id, l);
  }
  for (const l of fresh) {
    if (l.id !== '') byId.set(l.id, l); // fresh wins — statuses/dates get corrected
  }
  const launches = [...byId.values()].sort((a, b) => (b.net ?? '').localeCompare(a.net ?? ''));
  const archive: HistoryArchive = { fetchedAt, launches };
  writeFileAtomic(
    historyPath(dataDir),
    JSON.stringify(archive, null, 2) + '\n',
  );
  return archive;
}
