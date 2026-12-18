import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { normalizeLaunch } from '../src/launchApi.js';
import { mergeVideos, readVideoIndex } from '../src/videoStore.js';

const DATA_DIR = 'data';
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lm-videos-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeIndex(content: string): void {
  mkdirSync(join(root, DATA_DIR), { recursive: true });
  writeFileSync(join(root, DATA_DIR, 'videos.json'), content, 'utf-8');
}

describe('normalizeLaunch videos', () => {
  it('captures all vid_urls in priority order and derives webcastUrl', () => {
    const launch = normalizeLaunch({
      id: 'x',
      name: 'X',
      net: '2026-01-01T00:00:00Z',
      vid_urls: [
        { url: 'https://x.com/i/broadcasts/2', title: 'X stream', source: 'x.com', priority: 20 },
        { url: 'https://youtube.com/watch?v=1', title: 'YT stream', source: 'youtube.com', priority: 10 },
      ],
    });
    expect(launch.videos.map((v) => v.source)).toEqual(['youtube.com', 'x.com']);
    expect(launch.webcastUrl).toBe('https://youtube.com/watch?v=1');
  });
});

describe('videoStore', () => {
  it('returns an empty index for a missing or corrupt file', () => {
    expect(readVideoIndex(join(root, DATA_DIR)).size).toBe(0);
    writeIndex('{oops');
    expect(readVideoIndex(join(root, DATA_DIR)).size).toBe(0);
  });

  it('reads the overlay and merges after LL2 videos, deduped by url', () => {
    writeIndex(
      JSON.stringify({
        'launch-1': [
          { title: 'NASA recap', url: 'https://www.nasa.gov/recap', source: 'nasa.gov' },
          { url: 'https://youtube.com/watch?v=1' }, // duplicate of the LL2 one
          { title: 'no url — dropped' },
        ],
      }),
    );
    const index = readVideoIndex(join(root, DATA_DIR));
    const launch = {
      ...normalizeLaunch({ id: 'launch-1', name: 'L', net: '2026-01-01T00:00:00Z' }),
      videos: [{ title: 'YT', url: 'https://youtube.com/watch?v=1', source: 'youtube.com' }],
    };
    const merged = mergeVideos(launch, index);
    expect(merged.map((v) => v.url)).toEqual([
      'https://youtube.com/watch?v=1',
      'https://www.nasa.gov/recap',
    ]);
  });
});
