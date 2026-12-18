import { readdirSync, readFileSync } from 'node:fs';
import { ATOMIC_TMP_MARKER } from './platform/atomicWrite.js';
import { assertValidKey, safeResolve, StoreError } from './platform/pathSafety.js';

/**
 * Mission briefings: one Markdown file per launch under
 * `<dataDir>/briefings/<slug>.md`. The files are written by AI
 * agents (or by hand) directly into the data folder — the file format
 * IS the write interface, so this store is read-only and re-reads the
 * filesystem on every call (no caching of data-folder content, ever).
 *
 * File format: minimal frontmatter between two `---` lines (plain `key: value`,
 * no YAML dependency), then a Markdown body. A file without frontmatter is
 * still a valid briefing (meta fields null, whole file = body) — malformed is
 * never fatal.
 */

const BRIEFINGS_DIR = 'briefings';

export interface BriefingMeta {
  /** Launch Library 2 launch id — the join key to the timeline. */
  launchId: string | null;
  launch: string | null;
  provider: string | null;
  net: string | null;
  retrieved: string | null;
}

export interface BriefingSummary {
  slug: string;
  title: string;
  meta: BriefingMeta;
}

export interface Briefing extends BriefingSummary {
  body: string;
}

const EMPTY_META: BriefingMeta = {
  launchId: null,
  launch: null,
  provider: null,
  net: null,
  retrieved: null,
};

/** Generic tolerant frontmatter parse: `key: value` lines between `---` fences. */
export function parseFrontmatter(text: string): { fields: Record<string, string>; body: string } {
  const fields: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { fields, body: text };

  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === '---') {
      close = i;
      break;
    }
  }
  if (close === -1) return { fields, body: text };

  for (const line of lines.slice(1, close)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key !== '' && value !== '') fields[key] = value;
  }
  const body = lines
    .slice(close + 1)
    .join('\n')
    .replace(/^\n+/, '');
  return { fields, body };
}

/** Parse a briefing file into meta + body. Tolerant: never throws. */
export function parseBriefing(text: string): { meta: BriefingMeta; body: string } {
  const { fields, body } = parseFrontmatter(text);
  const meta: BriefingMeta = { ...EMPTY_META };
  for (const key of ['launchId', 'launch', 'provider', 'net', 'retrieved'] as const) {
    if (fields[key] != null) meta[key] = fields[key];
  }
  return { meta, body };
}

/** First `# ` heading in a Markdown body, if any. */
function firstHeading(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const m = /^#\s+(.+)$/.exec(line.trim());
    if (m?.[1]) return m[1].trim();
  }
  return null;
}

/** First `# ` heading in the body, else the `launch` meta, else the slug. */
function briefingTitle(slug: string, meta: BriefingMeta, body: string): string {
  return firstHeading(body) ?? meta.launch ?? slug;
}

function briefingsRoot(dataDir: string): string {
  return safeResolve(dataDir, BRIEFINGS_DIR);
}

/** All briefings, missing folder → empty list. */
export function listBriefings(dataDir: string): BriefingSummary[] {
  const root = briefingsRoot(dataDir);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return []; // folder not created yet — nothing researched
  }
  const out: BriefingSummary[] = [];
  for (const name of names) {
    if (!name.endsWith('.md') || name.includes(ATOMIC_TMP_MARKER)) continue;
    const slug = name.slice(0, -3);
    let text: string;
    try {
      text = readFileSync(safeResolve(root, name), 'utf-8');
    } catch {
      continue; // unreadable file (mid-sync?) — skip, never fatal
    }
    const { meta, body } = parseBriefing(text);
    out.push({ slug, title: briefingTitle(slug, meta, body), meta });
  }
  // Most recent launch first; undated briefings last.
  out.sort((a, b) => (b.meta.net ?? '').localeCompare(a.meta.net ?? ''));
  return out;
}

/** Read one briefing by slug. */
export function readBriefing(dataDir: string, slug: string): Briefing {
  assertValidKey(slug);
  const path = safeResolve(briefingsRoot(dataDir), `${slug}.md`);
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch {
    throw new StoreError(`No briefing "${slug}"`, 'NOT_FOUND');
  }
  const { meta, body } = parseBriefing(text);
  return { slug, title: briefingTitle(slug, meta, body), meta, body };
}

/** Map of launchId → briefing slug, for annotating the timeline. */
export function briefingIndexByLaunchId(dataDir: string): Map<string, string> {
  const index = new Map<string, string>();
  for (const b of listBriefings(dataDir)) {
    if (b.meta.launchId && !index.has(b.meta.launchId)) {
      index.set(b.meta.launchId, b.slug);
    }
  }
  return index;
}

/*
 * Vehicle notes — the same file-format-is-the-interface idea, but about
 * the ROCKET rather than one launch: `<dataDir>/vehicles/<slug>.md`
 * with a `vehicleId` frontmatter key holding the LL2 launcher-configuration id
 * (e.g. 143 for SLS Block 1). Shown on the vehicle page under the live specs.
 */

const VEHICLES_DIR = 'vehicles';

export interface VehicleNoteMeta {
  /** LL2 launcher-configuration id — the join key to the vehicle page. */
  vehicleId: string | null;
  vehicle: string | null;
  retrieved: string | null;
}

export interface VehicleNoteSummary {
  slug: string;
  title: string;
  meta: VehicleNoteMeta;
}

export interface VehicleNote extends VehicleNoteSummary {
  body: string;
}

function vehicleMeta(fields: Record<string, string>): VehicleNoteMeta {
  return {
    vehicleId: fields.vehicleId ?? null,
    vehicle: fields.vehicle ?? null,
    retrieved: fields.retrieved ?? null,
  };
}

/** All vehicle notes, missing folder → empty list. */
export function listVehicleNotes(dataDir: string): VehicleNoteSummary[] {
  const root = safeResolve(dataDir, VEHICLES_DIR);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const out: VehicleNoteSummary[] = [];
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
    const meta = vehicleMeta(fields);
    out.push({ slug, title: firstHeading(body) ?? meta.vehicle ?? slug, meta });
  }
  out.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}

/** Read one vehicle note by slug. */
export function readVehicleNote(dataDir: string, slug: string): VehicleNote {
  assertValidKey(slug);
  const path = safeResolve(dataDir, VEHICLES_DIR, `${slug}.md`);
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch {
    throw new StoreError(`No vehicle note "${slug}"`, 'NOT_FOUND');
  }
  const { fields, body } = parseFrontmatter(text);
  const meta = vehicleMeta(fields);
  return { slug, title: firstHeading(body) ?? meta.vehicle ?? slug, meta, body };
}

/** Map of numeric vehicleId → note slug. */
export function vehicleNoteIndexById(dataDir: string): Map<number, string> {
  const index = new Map<number, string>();
  for (const n of listVehicleNotes(dataDir)) {
    const id = Number(n.meta.vehicleId);
    if (Number.isInteger(id) && !index.has(id)) index.set(id, n.slug);
  }
  return index;
}
