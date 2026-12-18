import { describe, it, expect } from 'vitest';
import {
  isValidKey,
  safeResolve,
  slugify,
  StoreError,
  storeErrorStatus,
} from '../src/platform/pathSafety.js';

describe('storeErrorStatus', () => {
  it('maps every code, including the launch-monitor UPSTREAM addition', () => {
    expect(storeErrorStatus('NOT_FOUND')).toBe(404);
    expect(storeErrorStatus('EXISTS')).toBe(409);
    expect(storeErrorStatus('FORBIDDEN')).toBe(403);
    expect(storeErrorStatus('INVALID_ID')).toBe(400);
    expect(storeErrorStatus('BAD_PATH')).toBe(400);
    expect(storeErrorStatus('UPSTREAM')).toBe(502);
  });
});

describe('isValidKey', () => {
  it('accepts simple slugs and rejects traversal/separators', () => {
    expect(isValidKey('starlink-group-11-42')).toBe(true);
    expect(isValidKey('../x')).toBe(false);
    expect(isValidKey('a/b')).toBe(false);
    expect(isValidKey('')).toBe(false);
  });
});

describe('slugify', () => {
  it('produces filesystem-safe slugs', () => {
    expect(slugify('Falcon 9 | Starlink Group 11-42')).toBe('falcon-9-starlink-group-11-42');
    expect(slugify('___')).toBe('entry');
  });
});

describe('safeResolve', () => {
  it('refuses escapes', () => {
    expect(() => safeResolve('C:\\root', '..', 'outside')).toThrowError(StoreError);
  });
});
