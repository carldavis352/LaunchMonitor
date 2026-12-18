import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  briefingIndexByLaunchId,
  listBriefings,
  listVehicleNotes,
  parseBriefing,
  readBriefing,
  readVehicleNote,
  vehicleNoteIndexById,
} from '../src/briefingStore.js';
import { StoreError } from '../src/platform/pathSafety.js';

const DATA_DIR = 'data';

let root: string;

function writeBriefing(name: string, text: string): void {
  const dir = join(join(root, DATA_DIR), 'briefings');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text, 'utf-8');
}

const SAMPLE = `---
launchId: aaaa-bbbb
launch: Falcon 9 | Starlink Group 11-42
provider: SpaceX
net: 2026-07-20T14:00:00Z
retrieved: 2026-07-17
---

# Starlink Group 11-42

Body text with a [source](https://example.com).
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lm-launches-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('parseBriefing', () => {
  it('parses frontmatter and body', () => {
    const { meta, body } = parseBriefing(SAMPLE);
    expect(meta.launchId).toBe('aaaa-bbbb');
    expect(meta.launch).toBe('Falcon 9 | Starlink Group 11-42');
    expect(meta.provider).toBe('SpaceX');
    expect(meta.net).toBe('2026-07-20T14:00:00Z');
    expect(meta.retrieved).toBe('2026-07-17');
    expect(body.startsWith('# Starlink Group 11-42')).toBe(true);
  });

  it('treats a file without frontmatter as all body', () => {
    const { meta, body } = parseBriefing('Just some text.\n');
    expect(meta.launchId).toBeNull();
    expect(body).toBe('Just some text.\n');
  });

  it('treats an unclosed frontmatter block as all body', () => {
    const text = '---\nlaunchId: x\nno closing line\n';
    const { meta, body } = parseBriefing(text);
    expect(meta.launchId).toBeNull();
    expect(body).toBe(text);
  });

  it('ignores unknown and empty keys, keeps colons in values', () => {
    const { meta } = parseBriefing('---\nnet: 2026-07-20T14:00:00Z\nbogus: x\nlaunch:\n---\nbody');
    expect(meta.net).toBe('2026-07-20T14:00:00Z');
    expect(meta.launch).toBeNull();
  });
});

describe('listBriefings', () => {
  it('returns [] when the folder does not exist', () => {
    expect(listBriefings(join(root, DATA_DIR))).toEqual([]);
  });

  it('lists briefings with titles, newest net first, skipping temp/non-md files', () => {
    writeBriefing('older.md', '---\nlaunchId: id-1\nnet: 2026-01-01T00:00:00Z\n---\n# Older\n');
    writeBriefing('newer.md', '---\nlaunchId: id-2\nnet: 2026-06-01T00:00:00Z\n---\n# Newer\n');
    writeBriefing('junk.md.tmp~123.0', 'partial write');
    writeBriefing('notes.txt', 'not a briefing');

    const list = listBriefings(join(root, DATA_DIR));
    expect(list.map((b) => b.slug)).toEqual(['newer', 'older']);
    expect(list[0]?.title).toBe('Newer');
  });

  it('falls back to launch meta then slug for the title', () => {
    writeBriefing('no-heading.md', '---\nlaunch: Named Launch\n---\nbody only\n');
    writeBriefing('bare.md', 'body only\n');
    const bySlug = new Map(listBriefings(join(root, DATA_DIR)).map((b) => [b.slug, b]));
    expect(bySlug.get('no-heading')?.title).toBe('Named Launch');
    expect(bySlug.get('bare')?.title).toBe('bare');
  });
});

describe('readBriefing', () => {
  it('reads a briefing by slug', () => {
    writeBriefing('starlink.md', SAMPLE);
    const b = readBriefing(join(root, DATA_DIR), 'starlink');
    expect(b.title).toBe('Starlink Group 11-42');
    expect(b.body).toContain('source');
  });

  it('404s on a missing slug', () => {
    expect(() => readBriefing(join(root, DATA_DIR), 'nope')).toThrowError(StoreError);
    try {
      readBriefing(join(root, DATA_DIR), 'nope');
    } catch (err) {
      expect((err as StoreError).code).toBe('NOT_FOUND');
    }
  });

  it('rejects traversal slugs', () => {
    try {
      readBriefing(join(root, DATA_DIR), '../escape');
      expect.unreachable();
    } catch (err) {
      expect((err as StoreError).code).toBe('INVALID_ID');
    }
  });
});

describe('briefingIndexByLaunchId', () => {
  it('maps launchId to slug, ignoring briefings without one', () => {
    writeBriefing('a.md', '---\nlaunchId: id-a\n---\n# A\n');
    writeBriefing('b.md', 'no meta\n');
    const index = briefingIndexByLaunchId(join(root, DATA_DIR));
    expect(index.get('id-a')).toBe('a');
    expect(index.size).toBe(1);
  });
});

describe('vehicle notes', () => {
  function writeVehicleNote(name: string, text: string): void {
    const dir = join(join(root, DATA_DIR), 'vehicles');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), text, 'utf-8');
  }

  const SLS_NOTE = `---
vehicleId: 143
vehicle: Space Launch System Block 1
retrieved: 2026-07-17
---

# How SLS Works

Stages and boosters, with a [source](https://example.com).
`;

  it('lists and reads vehicle notes', () => {
    writeVehicleNote('sls-block-1.md', SLS_NOTE);
    const list = listVehicleNotes(join(root, DATA_DIR));
    expect(list).toHaveLength(1);
    expect(list[0]?.title).toBe('How SLS Works');
    expect(list[0]?.meta.vehicleId).toBe('143');

    const note = readVehicleNote(join(root, DATA_DIR), 'sls-block-1');
    expect(note.body).toContain('Stages and boosters');
  });

  it('returns [] with no folder and 404s on missing slugs', () => {
    expect(listVehicleNotes(join(root, DATA_DIR))).toEqual([]);
    expect(() => readVehicleNote(join(root, DATA_DIR), 'nope')).toThrowError(/No vehicle note/);
  });

  it('indexes notes by numeric vehicle id, skipping non-numeric ids', () => {
    writeVehicleNote('sls-block-1.md', SLS_NOTE);
    writeVehicleNote('bad.md', '---\nvehicleId: not-a-number\n---\n# Bad\n');
    const index = vehicleNoteIndexById(join(root, DATA_DIR));
    expect(index.get(143)).toBe('sls-block-1');
    expect(index.size).toBe(1);
  });
});
