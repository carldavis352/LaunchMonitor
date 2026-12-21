import { describe, it, expect, vi } from 'vitest';
import { inContainer, isTailscaleAddress, resolveBinds } from '../src/platform/net.js';

describe('resolveBinds', () => {
  it('keeps plain addresses and drops duplicates', () => {
    expect(resolveBinds(['127.0.0.1', '127.0.0.1', '::1'], {})).toEqual(['127.0.0.1', '::1']);
  });

  it('listens on the container interfaces only inside the image', () => {
    expect(resolveBinds(['container'], { LAUNCH_MONITOR_CONTAINER: '1' })).toEqual(['0.0.0.0']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(resolveBinds(['container', '127.0.0.1'], {})).toEqual(['127.0.0.1']);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('inContainer', () => {
  it('is set by the image only', () => {
    expect(inContainer({ LAUNCH_MONITOR_CONTAINER: '1' })).toBe(true);
    expect(inContainer({ LAUNCH_MONITOR_CONTAINER: 'yes' })).toBe(false);
    expect(inContainer({})).toBe(false);
  });
});

describe('isTailscaleAddress', () => {
  it('matches 100.64.0.0/10 only', () => {
    expect(isTailscaleAddress('100.64.0.10')).toBe(true);
    expect(isTailscaleAddress('100.128.0.1')).toBe(false);
    expect(isTailscaleAddress('203.0.113.5')).toBe(false);
  });
});
