import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Atomic file writes. The data folder may be inside a synced folder (OneDrive,
 * Dropbox, Google Drive), so the writer process can
 * be killed — or the sync client can grab a file — at any instant. Streaming
 * into a sibling temp and renaming means a reader only ever sees complete old
 * bytes or complete new bytes.
 */

/** Infix marker on the temp file a write streams into before the rename. Exposed
 *  so directory listings can ignore a temp left behind by a crashed write. */
export const ATOMIC_TMP_MARKER = '.tmp~';

let counter = 0;

/**
 * Write `data` to `path` atomically: stream into a sibling temp file in the SAME
 * directory (so it shares the target's volume), fsync it, then rename onto the
 * target. The temp is removed on any failure.
 */
export function writeFileAtomic(path: string, data: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}${ATOMIC_TMP_MARKER}${process.pid}.${counter++}`;
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf-8') : data;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, 'w');
    writeSync(fd, buf);
    fsyncSync(fd); // flush the bytes to disk before they become the live file
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, path);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
    }
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* best effort — don't mask the original error */
    }
    throw err;
  }
}
