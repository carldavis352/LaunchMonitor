import { readFileSync } from 'node:fs';
import type { Launch, LaunchVideo } from './launchApi.js';
import { safeResolve } from './platform/pathSafety.js';

/**
 * AI-researched video links: `<dataDir>/videos.json`, a map of
 * LL2 launch id → array of {title, url, source}. This is the OVERLAY
 * for launches Launch Library lists no video for — an agent finds the
 * official webcast/VOD (YouTube, X, nasa.gov) and adds it here; the UI merges
 * it with LL2's own vid_urls at serve time. Re-read per request, like every
 * data-folder file.
 */

const VIDEOS_FILE = 'videos.json';

export type VideoIndex = Map<string, LaunchVideo[]>;

/** Read the overlay, tolerating a missing or malformed file. */
export function readVideoIndex(dataDir: string): VideoIndex {
  const index: VideoIndex = new Map();
  let text: string;
  try {
    text = readFileSync(safeResolve(dataDir, VIDEOS_FILE), 'utf-8');
  } catch {
    return index;
  }
  let parsed: unknown;
  try {
    // BOM-tolerant: agents/editors sometimes save JSON with a UTF-8 BOM.
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return index;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return index;
  for (const [launchId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const videos: LaunchVideo[] = [];
    for (const entry of value) {
      if (typeof entry !== 'object' || entry === null) continue;
      const e = entry as Record<string, unknown>;
      if (typeof e.url !== 'string' || e.url === '') continue;
      videos.push({
        url: e.url,
        title: typeof e.title === 'string' && e.title !== '' ? e.title : 'Video',
        source: typeof e.source === 'string' ? e.source : '',
      });
    }
    if (videos.length > 0) index.set(launchId, videos);
  }
  return index;
}

/** LL2 videos first, then researched extras; deduped by URL. */
export function mergeVideos(launch: Launch, index: VideoIndex): LaunchVideo[] {
  const extras = index.get(launch.id) ?? [];
  const seen = new Set<string>();
  const merged: LaunchVideo[] = [];
  for (const v of [...(launch.videos ?? []), ...extras]) {
    if (seen.has(v.url)) continue;
    seen.add(v.url);
    merged.push(v);
  }
  return merged;
}
