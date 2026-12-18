import { copyFileSync, readFileSync } from 'node:fs';
import type { Astronaut, AstronautClient, AstronautListResult } from './astronautApi.js';
import { parseFrontmatter } from './briefingStore.js';
import { readdirSync } from 'node:fs';
import { ATOMIC_TMP_MARKER } from './platform/atomicWrite.js';
import { writeFileAtomic } from './platform/atomicWrite.js';
import { assertValidKey, safeResolve, StoreError } from './platform/pathSafety.js';

/**
 * People layer, two halves sharing `<dataDir>/people/`:
 *
 * 1. `astronauts.json` — the durable archive of LL2 astronaut records for the
 *    configured agencies (same not-a-cache philosophy as history/launches.json:
 *    merged on every successful fetch, served when upstream is unavailable).
 * 2. `<slug>.md` — AI-researched people notes. `personId` frontmatter joins a
 *    note to an LL2 astronaut; a note WITHOUT personId is a standalone person
 *    (scientists, founders, flight directors — anyone in the history who never
 *    flew), listed alongside astronauts in the People section.
 */

const PEOPLE_DIR = 'people';
const ARCHIVE_FILE = 'astronauts.json';

/** Weekly refresh is plenty — rosters change rarely. */
export const PEOPLE_ARCHIVE_TTL_MS = 7 * 24 * 60 * 60_000;

export interface PeopleArchive {
  fetchedAt: string | null;
  astronauts: Astronaut[];
}

function archivePath(dataDir: string): string {
  return safeResolve(dataDir, PEOPLE_DIR, ARCHIVE_FILE);
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function readInternal(
  dataDir: string,
): { archive: PeopleArchive; corrupt: boolean } {
  const empty: PeopleArchive = { fetchedAt: null, astronauts: [] };
  let text: string;
  try {
    text = readFileSync(archivePath(dataDir), 'utf-8');
  } catch {
    return { archive: empty, corrupt: false };
  }
  try {
    const parsed = JSON.parse(stripBom(text)) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { archive: empty, corrupt: true };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      archive: {
        fetchedAt: typeof obj.fetchedAt === 'string' ? obj.fetchedAt : null,
        astronauts: Array.isArray(obj.astronauts) ? (obj.astronauts as Astronaut[]) : [],
      },
      corrupt: false,
    };
  } catch {
    return { archive: empty, corrupt: true };
  }
}

export function readPeopleArchive(dataDir: string): PeopleArchive {
  return readInternal(dataDir).archive;
}

/** Merge fresh records (fresh wins by id), write atomically, return merged. */
export function mergePeopleArchive(
  dataDir: string,
  fresh: Astronaut[],
  fetchedAt: string,
): PeopleArchive {
  const { archive: existing, corrupt } = readInternal(dataDir);
  if (corrupt) {
    const aside =
      archivePath(dataDir) + `.corrupt~${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try {
      copyFileSync(archivePath(dataDir), aside);
      console.error(`[peopleStore] archive was unreadable — preserved a copy at ${aside}`);
    } catch {
      /* best effort */
    }
  }
  const byId = new Map<number, Astronaut>();
  for (const a of existing.astronauts) if (a && typeof a.id === 'number') byId.set(a.id, a);
  for (const a of fresh) if (a.id !== 0) byId.set(a.id, a);
  const astronauts = [...byId.values()].sort((a, b) =>
    (a.firstFlight ?? '9999').localeCompare(b.firstFlight ?? '9999'),
  );
  const archive: PeopleArchive = { fetchedAt, astronauts };
  writeFileAtomic(archivePath(dataDir), JSON.stringify(archive, null, 2) + '\n');
  return archive;
}

/**
 * Wrap the astronaut client with the data-folder archive: fresh archive serves with
 * zero upstream calls; stale archive triggers a refresh+merge; upstream
 * failure falls back to the archive (stale: true).
 */
export function withPeopleArchive(
  inner: AstronautClient,
  dataDir: string,
  opts: { ttlMs?: number; now?: () => number } = {},
): AstronautClient {
  const ttl = opts.ttlMs ?? PEOPLE_ARCHIVE_TTL_MS;
  const now = opts.now ?? Date.now;

  return {
    async getAstronauts(): Promise<AstronautListResult> {
      const archive = readPeopleArchive(dataDir);
      const fresh =
        archive.fetchedAt !== null && now() - Date.parse(archive.fetchedAt) < ttl;
      if (fresh) {
        return {
          astronauts: archive.astronauts,
          fetchedAt: archive.fetchedAt!,
          stale: false,
          complete: true,
        };
      }
      try {
        const result = await inner.getAstronauts();
        // Always merge what we got (partial fetches accumulate the roster).
        // Only stamp the archive fresh on a COMPLETE fetch — a partial keeps
        // the archive's timestamp old so the next request refreshes again and
        // fills in the rest, exactly like the launch-history archive.
        const stampAt = result.complete
          ? result.fetchedAt
          : (archive.fetchedAt ?? new Date(0).toISOString());
        const merged = mergePeopleArchive(dataDir, result.astronauts, stampAt);
        return {
          astronauts: merged.astronauts,
          fetchedAt: result.fetchedAt,
          stale: !result.complete,
          complete: result.complete,
        };
      } catch (err) {
        // Upstream unreachable and nothing fetched — serve the archive if we
        // have anything at all rather than erroring the whole section.
        if (archive.astronauts.length > 0) {
          return {
            astronauts: archive.astronauts,
            fetchedAt: archive.fetchedAt ?? '',
            stale: true,
            complete: true,
          };
        }
        throw err;
      }
    },
  };
}

/* ---------------- People notes (Markdown notes) ---------------- */

export interface PersonNoteMeta {
  /** LL2 astronaut id — joins the note to an astronaut; null = standalone person. */
  personId: string | null;
  person: string | null;
  /** What they were, e.g. "Flight Director", "Engineer" — for the role filter. */
  role: string | null;
  /** Portrait URL (public-domain NASA/Wikimedia); null falls back to a placeholder. */
  image: string | null;
  retrieved: string | null;
}

export interface PersonNoteSummary {
  slug: string;
  title: string;
  meta: PersonNoteMeta;
}

export interface PersonNote extends PersonNoteSummary {
  body: string;
}

function firstHeading(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const m = /^#\s+(.+)$/.exec(line.trim());
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

function noteMeta(fields: Record<string, string>): PersonNoteMeta {
  return {
    personId: fields.personId ?? null,
    person: fields.person ?? null,
    role: fields.role ?? null,
    image: fields.image ?? null,
    retrieved: fields.retrieved ?? null,
  };
}

export function listPeopleNotes(dataDir: string): PersonNoteSummary[] {
  const root = safeResolve(dataDir, PEOPLE_DIR);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const out: PersonNoteSummary[] = [];
  for (const name of names) {
    if (!name.endsWith('.md') || name.includes(ATOMIC_TMP_MARKER)) continue;
    const slug = name.slice(0, -3);
    let text: string;
    try {
      text = readFileSync(safeResolve(root, name), 'utf-8');
    } catch {
      continue;
    }
    const { fields, body } = parseFrontmatter(text);
    const meta = noteMeta(fields);
    out.push({ slug, title: firstHeading(body) ?? meta.person ?? slug, meta });
  }
  out.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}

export function readPersonNote(dataDir: string, slug: string): PersonNote {
  assertValidKey(slug);
  const path = safeResolve(dataDir, PEOPLE_DIR, `${slug}.md`);
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch {
    throw new StoreError(`No person note "${slug}"`, 'NOT_FOUND');
  }
  const { fields, body } = parseFrontmatter(text);
  const meta = noteMeta(fields);
  return { slug, title: firstHeading(body) ?? meta.person ?? slug, meta, body };
}

/** Map of numeric LL2 astronaut id → note slug. */
export function peopleNoteIndexById(dataDir: string): Map<number, string> {
  const index = new Map<number, string>();
  for (const n of listPeopleNotes(dataDir)) {
    const id = Number(n.meta.personId);
    if (Number.isInteger(id) && id > 0 && !index.has(id)) index.set(id, n.slug);
  }
  return index;
}
