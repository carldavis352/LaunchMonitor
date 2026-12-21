import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { ConfigError, loadConfig, normalizeConfig } from '../src/config.js';

const BASE = resolve(tmpdir(), 'launch-monitor-settings');

describe('normalizeConfig', () => {
  it('applies defaults to an empty config, with data beside the settings', () => {
    const c = normalizeConfig({}, BASE);
    expect(c.dataDir).toBe(join(BASE, 'data'));
    expect(c.port).toBe(8790);
    expect(c.bind).toEqual(['127.0.0.1']);
    expect(c.providers).toContain('SpaceX');
    expect(c.cacheTtlMinutes).toBe(60);
    expect(c.historyMinYear).toBe(1957);
    expect(c.notifications.enabled).toBe(true);
    expect(c.notifications.leadTimesHours).toEqual([24, 1]);
    expect(c.notifications.checkIntervalMinutes).toBe(15);
  });

  it('keeps an absolute dataDir and resolves a relative one against the settings folder', () => {
    const elsewhere = resolve(tmpdir(), 'Synced', 'Launch Monitor');
    expect(normalizeConfig({ dataDir: elsewhere }, BASE).dataDir).toBe(elsewhere);
    expect(normalizeConfig({ dataDir: 'launches' }, BASE).dataDir).toBe(join(BASE, 'launches'));
  });

  it('sorts lead times descending and strips trailing slash from appBaseUrl', () => {
    const c = normalizeConfig(
      { notifications: { leadTimesHours: [1, 72, 24], appBaseUrl: 'http://x:1/' } },
      BASE,
    );
    expect(c.notifications.leadTimesHours).toEqual([72, 24, 1]);
    expect(c.notifications.appBaseUrl).toBe('http://x:1');
  });

  it('rejects a config that is not an object, and an empty dataDir', () => {
    expect(() => normalizeConfig([], BASE)).toThrowError(ConfigError);
    expect(() => normalizeConfig('x', BASE)).toThrowError(ConfigError);
    expect(() => normalizeConfig({ dataDir: ' ' }, BASE)).toThrowError(ConfigError);
  });

  it('rejects an empty providers array', () => {
    expect(() => normalizeConfig({ providers: [] }, BASE)).toThrowError(ConfigError);
  });

  it('rejects an out-of-range historyMinYear', () => {
    expect(() => normalizeConfig({ historyMinYear: 1492 }, BASE)).toThrowError(ConfigError);
    expect(() => normalizeConfig({ historyMinYear: 1980.5 }, BASE)).toThrowError(ConfigError);
  });

  it('rejects bad lead times', () => {
    expect(() => normalizeConfig({ notifications: { leadTimesHours: [0] } }, BASE)).toThrowError(
      ConfigError,
    );
  });

  it('accepts a bare-string bind', () => {
    const c = normalizeConfig({ bind: 'tailscale' }, BASE);
    expect(c.bind).toEqual(['tailscale']);
  });
});

describe('loadConfig', () => {
  it('uses the defaults when there is no config.json, and reads one with a byte order mark', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lm-config-'));
    try {
      expect(loadConfig(dir).dataDir).toBe(join(dir, 'data'));
      writeFileSync(join(dir, 'config.json'), '\uFEFF{ "port": 9001 }', 'utf-8');
      expect(loadConfig(dir).port).toBe(9001);
      writeFileSync(join(dir, 'config.json'), '{ nope', 'utf-8');
      expect(() => loadConfig(dir)).toThrowError(/not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('takes the bind addresses from LAUNCH_MONITOR_BIND when it is set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lm-config-'));
    try {
      writeFileSync(join(dir, 'config.json'), '{ "bind": ["127.0.0.1"] }', 'utf-8');
      expect(loadConfig(dir, { LAUNCH_MONITOR_BIND: 'container' }).bind).toEqual(['container']);
      expect(loadConfig(dir, { LAUNCH_MONITOR_BIND: ' 127.0.0.1 , tailscale ' }).bind).toEqual(['127.0.0.1', 'tailscale']);
      expect(loadConfig(dir, { LAUNCH_MONITOR_BIND: ' , ' }).bind).toEqual(['127.0.0.1']);
      expect(loadConfig(dir, {}).bind).toEqual(['127.0.0.1']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
