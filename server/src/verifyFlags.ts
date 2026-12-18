import { readFileSync } from 'node:fs';
import { safeResolve } from './platform/pathSafety.js';

/**
 * Human-verification flags: `<dataDir>/verify-flags.json`.
 *
 * The verification routine RESOLVES what it can against primary sources and
 * fixes it. Where a fact is genuinely contested or unsettled (sources
 * disagree, a spec isn't final), it leaves a one-line flag here instead of
 * dumping the disagreement — the UI shows a small "⚠ Verify" note on that
 * page so a human knows to check. Clear an entry once you've verified it.
 *
 * Shape: a JSON object mapping a target key to a one-line reason:
 *   {
 *     "vehicle:143": "NASA cites both ~70 t and >95 t to LEO — confirm which.",
 *     "briefing:starship-flight-13": "Payload count may change before flight."
 *   }
 * Keys: "vehicle:<LL2 id>", "briefing:<slug>", "person:<id-or-slug>".
 */

const FLAGS_FILE = 'verify-flags.json';

export type VerifyFlags = Map<string, string>;

export function readVerifyFlags(dataDir: string): VerifyFlags {
  const flags: VerifyFlags = new Map();
  let text: string;
  try {
    text = readFileSync(safeResolve(dataDir, FLAGS_FILE), 'utf-8');
  } catch {
    return flags;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return flags;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return flags;
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim() !== '') flags.set(key, value.trim());
  }
  return flags;
}

/** The flag reason for one target key, or null. */
export function verifyFlagFor(
  dataDir: string,
  key: string,
): string | null {
  return readVerifyFlags(dataDir).get(key) ?? null;
}
