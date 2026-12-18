import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createNotifier, dueTier, readState } from '../src/notifier.js';
import { normalizeLaunch, type LaunchClient, type Launch } from '../src/launchApi.js';
import type { Emailer } from '../src/email.js';

const DATA_DIR = 'data';
const HOUR = 60 * 60_000;
const NOW = Date.parse('2026-07-17T12:00:00Z');

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lm-notify-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function launchAt(net: string, extra: Record<string, unknown> = {}): Launch {
  return normalizeLaunch({
    id: (extra.id as string) ?? 'launch-1',
    name: 'Test Launch',
    net,
    net_precision: { name: 'Second' },
    launch_service_provider: { name: 'SpaceX' },
    ...extra,
  });
}

function clientWith(launches: Launch[]): LaunchClient {
  return {
    getLaunches: vi.fn().mockResolvedValue({
      launches,
      fetchedAt: new Date(NOW).toISOString(),
      stale: false,
    }),
  };
}

function mockEmailer(sendResult = true) {
  const sendLaunchAlert = vi.fn().mockResolvedValue(sendResult);
  const sendNewLaunchAlert = vi.fn().mockResolvedValue(sendResult);
  const sendDateSetAlert = vi.fn().mockResolvedValue(sendResult);
  const emailer: Emailer = {
    configured: () => true,
    sendLaunchAlert,
    sendNewLaunchAlert,
    sendDateSetAlert,
    sendTest: vi.fn().mockResolvedValue(true),
  };
  return { emailer, sendLaunchAlert, sendNewLaunchAlert, sendDateSetAlert };
}

function makeNotifier(
  launches: Launch[],
  emailer: Emailer,
  nowMs = NOW,
  alertOnNew = false,
  alertOnDateSet = false,
) {
  return createNotifier({
    client: clientWith(launches),
    emailer,
    dataDir: join(join(root, DATA_DIR)),
    enabled: true,
    alertOnNew,
    alertOnDateSet,
    leadTimesHours: [24, 1],
    checkIntervalMs: 15 * 60_000,
    now: () => nowMs,
  });
}

describe('dueTier', () => {
  it('picks the largest tier crossing its window and only when inside it', () => {
    const l = launchAt(new Date(NOW + 20 * HOUR).toISOString());
    expect(dueTier(l, {}, [24, 1], NOW)).toBe(24);
    const far = launchAt(new Date(NOW + 30 * HOUR).toISOString());
    expect(dueTier(far, {}, [24, 1], NOW)).toBeNull();
  });

  it('picks the most urgent applicable tier when several match', () => {
    const l = launchAt(new Date(NOW + 0.5 * HOUR).toISOString());
    expect(dueTier(l, {}, [24, 1], NOW)).toBe(1);
  });

  it('returns null for past or unparseable nets', () => {
    expect(dueTier(launchAt(new Date(NOW - HOUR).toISOString()), {}, [24, 1], NOW)).toBeNull();
    expect(dueTier(launchAt(''), {}, [24, 1], NOW)).toBeNull();
  });

  it('skips short tiers for imprecise dates but keeps the day tier', () => {
    const fuzzy = launchAt(new Date(NOW + 0.5 * HOUR).toISOString(), {
      net_precision: { name: 'Month' },
    });
    expect(dueTier(fuzzy, {}, [24, 1], NOW)).toBeNull();
    const fuzzyDayOut = launchAt(new Date(NOW + 20 * HOUR).toISOString(), {
      net_precision: { name: 'Day' },
    });
    expect(dueTier(fuzzyDayOut, {}, [24, 1], NOW)).toBe(24);
  });

  it('does not re-fire an already-notified tier unless the net slipped >2h', () => {
    const net = new Date(NOW + 20 * HOUR).toISOString();
    const l = launchAt(net);
    const state = { 'launch-1': { '24h': { net, sentAt: 'x' } } };
    expect(dueTier(l, state, [24, 1], NOW)).toBeNull();

    const slipped = launchAt(new Date(NOW + 23 * HOUR).toISOString());
    expect(dueTier(slipped, state, [24, 1], NOW)).toBe(24);
  });
});

describe('createNotifier.checkOnce', () => {
  it('sends one alert per due launch and persists state', async () => {
    const due = launchAt(new Date(NOW + 20 * HOUR).toISOString());
    const notDue = launchAt(new Date(NOW + 48 * HOUR).toISOString(), { id: 'launch-2' });
    const { emailer, sendLaunchAlert } = mockEmailer();
    const notifier = makeNotifier([due, notDue], emailer);

    const sent = await notifier.checkOnce();
    expect(sent).toHaveLength(1);
    expect(sendLaunchAlert).toHaveBeenCalledWith(due, 24);

    const state = readState(join(root, DATA_DIR));
    expect(state['launch-1']?.['24h']?.net).toBe(due.net);
    // State file is real JSON on disk in the data dir.
    const onDisk = JSON.parse(
      readFileSync(join(join(root, DATA_DIR), 'notification-state.json'), 'utf-8'),
    );
    expect(onDisk['launch-1']).toBeDefined();
  });

  it('does not send twice for the same tier across checks', async () => {
    const due = launchAt(new Date(NOW + 20 * HOUR).toISOString());
    const { emailer, sendLaunchAlert } = mockEmailer();
    const notifier = makeNotifier([due], emailer);

    await notifier.checkOnce();
    await notifier.checkOnce();
    expect(sendLaunchAlert).toHaveBeenCalledTimes(1);
  });

  it('marks larger tiers covered when a small tier fires first', async () => {
    const imminent = launchAt(new Date(NOW + 0.5 * HOUR).toISOString());
    const { emailer, sendLaunchAlert } = mockEmailer();
    const notifier = makeNotifier([imminent], emailer);

    await notifier.checkOnce();
    expect(sendLaunchAlert).toHaveBeenCalledWith(imminent, 1);
    const state = readState(join(root, DATA_DIR));
    expect(state['launch-1']?.['1h']).toBeDefined();
    expect(state['launch-1']?.['24h']).toBeDefined();
  });

  it('keeps state unmarked when the email fails, so the next check retries', async () => {
    const due = launchAt(new Date(NOW + 20 * HOUR).toISOString());
    const { emailer, sendLaunchAlert } = mockEmailer(false);
    const notifier = makeNotifier([due], emailer);

    const sent = await notifier.checkOnce();
    expect(sent).toHaveLength(0);
    expect(readState(join(root, DATA_DIR))).toEqual({});

    await notifier.checkOnce();
    expect(sendLaunchAlert).toHaveBeenCalledTimes(2);
  });

  it('records upstream failures in status and never throws', async () => {
    const client: LaunchClient = {
      getLaunches: vi.fn().mockRejectedValue(new Error('LL2 down')),
    };
    const { emailer } = mockEmailer();
    const notifier = createNotifier({
      client,
      emailer,
      dataDir: join(join(root, DATA_DIR)),
      enabled: true,
      alertOnNew: false,
      alertOnDateSet: false,
      leadTimesHours: [24, 1],
      checkIntervalMs: 60_000,
      now: () => NOW,
    });

    const sent = await notifier.checkOnce();
    expect(sent).toEqual([]);
    expect(notifier.status().lastError).toContain('LL2 down');
    expect(notifier.status().lastCheckAt).not.toBeNull();
  });

  it('does nothing when disabled', async () => {
    const due = launchAt(new Date(NOW + 20 * HOUR).toISOString());
    const { emailer, sendLaunchAlert } = mockEmailer();
    const notifier = createNotifier({
      client: clientWith([due]),
      emailer,
      dataDir: join(join(root, DATA_DIR)),
      enabled: false,
      alertOnNew: true,
      alertOnDateSet: true,
      leadTimesHours: [24, 1],
      checkIntervalMs: 60_000,
      now: () => NOW,
    });
    expect(await notifier.checkOnce()).toEqual([]);
    expect(sendLaunchAlert).not.toHaveBeenCalled();
  });
});

describe('new-launch alerts', () => {
  const FAR_OUT = new Date(NOW + 200 * HOUR).toISOString();

  it('seeds silently on the first check, then alerts for launches added later', async () => {
    const existing = launchAt(FAR_OUT);
    const { emailer, sendNewLaunchAlert } = mockEmailer();

    await makeNotifier([existing], emailer, NOW, true).checkOnce();
    expect(sendNewLaunchAlert).not.toHaveBeenCalled();
    expect(readState(join(root, DATA_DIR))['launch-1']?.['new']).toBeDefined();

    const added = launchAt(FAR_OUT, { id: 'launch-2' });
    const sent = await makeNotifier([existing, added], emailer, NOW, true).checkOnce();
    expect(sendNewLaunchAlert).toHaveBeenCalledTimes(1);
    expect(sendNewLaunchAlert).toHaveBeenCalledWith(added);
    expect(sent).toEqual([
      expect.objectContaining({ launchId: 'launch-2', tierHours: null }),
    ]);
    expect(readState(join(root, DATA_DIR))['launch-2']?.['new']).toBeDefined();
  });

  it('does not re-alert a launch already marked seen', async () => {
    const existing = launchAt(FAR_OUT);
    const { emailer, sendNewLaunchAlert } = mockEmailer();
    const notifier = makeNotifier([existing], emailer, NOW, true);

    await notifier.checkOnce(); // seed
    await notifier.checkOnce();
    await notifier.checkOnce();
    expect(sendNewLaunchAlert).not.toHaveBeenCalled();
  });

  it('suppresses the new-launch email when a tier alert covers the same launch', async () => {
    const existing = launchAt(FAR_OUT);
    const { emailer, sendLaunchAlert, sendNewLaunchAlert } = mockEmailer();

    await makeNotifier([existing], emailer, NOW, true).checkOnce(); // seed

    const imminent = launchAt(new Date(NOW + 20 * HOUR).toISOString(), { id: 'launch-2' });
    await makeNotifier([existing, imminent], emailer, NOW, true).checkOnce();
    expect(sendLaunchAlert).toHaveBeenCalledWith(imminent, 24);
    expect(sendNewLaunchAlert).not.toHaveBeenCalled();
    // The tier send also marks it seen, so it never new-alerts later.
    expect(readState(join(root, DATA_DIR))['launch-2']?.['new']).toBeDefined();
  });

  it('emails when a vague-dated launch gets a firm date, once', async () => {
    const vague = launchAt(new Date(NOW + 60 * 24 * HOUR).toISOString(), {
      net_precision: { name: 'Month' },
    });
    const { emailer, sendDateSetAlert } = mockEmailer();

    await makeNotifier([vague], emailer, NOW, false, true).checkOnce();
    expect(sendDateSetAlert).not.toHaveBeenCalled();
    expect(readState(join(root, DATA_DIR))['launch-1']?.['vague']).toBeDefined();

    const dated = launchAt(new Date(NOW + 50 * 24 * HOUR).toISOString());
    const notifier = makeNotifier([dated], emailer, NOW, false, true);
    const sent = await notifier.checkOnce();
    expect(sendDateSetAlert).toHaveBeenCalledTimes(1);
    expect(sendDateSetAlert).toHaveBeenCalledWith(dated);
    expect(sent).toEqual([
      expect.objectContaining({ launchId: 'launch-1', tierHours: null, kind: 'date-set' }),
    ]);

    await notifier.checkOnce();
    expect(sendDateSetAlert).toHaveBeenCalledTimes(1);
  });

  it('does not date-set alert a launch that was never seen vague', async () => {
    const dated = launchAt(new Date(NOW + 50 * 24 * HOUR).toISOString());
    const { emailer, sendDateSetAlert } = mockEmailer();
    await makeNotifier([dated], emailer, NOW, false, true).checkOnce();
    expect(sendDateSetAlert).not.toHaveBeenCalled();
  });

  it('suppresses the date-set email when the firm date lands inside a tier window', async () => {
    const vague = launchAt(new Date(NOW + 60 * 24 * HOUR).toISOString(), {
      net_precision: { name: 'Month' },
    });
    const { emailer, sendLaunchAlert, sendDateSetAlert } = mockEmailer();
    await makeNotifier([vague], emailer, NOW, false, true).checkOnce();

    const imminent = launchAt(new Date(NOW + 20 * HOUR).toISOString());
    await makeNotifier([imminent], emailer, NOW, false, true).checkOnce();
    expect(sendLaunchAlert).toHaveBeenCalledWith(imminent, 24);
    expect(sendDateSetAlert).not.toHaveBeenCalled();
    expect(readState(join(root, DATA_DIR))['launch-1']?.['dateSet']).toBeDefined();
  });

  it('re-arms when a firm date slips back to a placeholder', async () => {
    const vague = launchAt(new Date(NOW + 60 * 24 * HOUR).toISOString(), {
      net_precision: { name: 'Month' },
    });
    const dated = launchAt(new Date(NOW + 50 * 24 * HOUR).toISOString());
    const { emailer, sendDateSetAlert } = mockEmailer();

    await makeNotifier([vague], emailer, NOW, false, true).checkOnce();
    await makeNotifier([dated], emailer, NOW, false, true).checkOnce();
    expect(sendDateSetAlert).toHaveBeenCalledTimes(1);

    // Slips back to "sometime next quarter", then gets a new firm date.
    await makeNotifier([vague], emailer, NOW, false, true).checkOnce();
    expect(readState(join(root, DATA_DIR))['launch-1']?.['dateSet']).toBeUndefined();
    await makeNotifier([dated], emailer, NOW, false, true).checkOnce();
    expect(sendDateSetAlert).toHaveBeenCalledTimes(2);
  });

  it('retries a failed new-launch email on the next check', async () => {
    const existing = launchAt(FAR_OUT);
    const { emailer: seeder } = mockEmailer();
    await makeNotifier([existing], seeder, NOW, true).checkOnce(); // seed

    const added = launchAt(FAR_OUT, { id: 'launch-2' });
    const { emailer, sendNewLaunchAlert } = mockEmailer(false);
    const notifier = makeNotifier([existing, added], emailer, NOW, true);

    expect(await notifier.checkOnce()).toEqual([]);
    expect(readState(join(root, DATA_DIR))['launch-2']?.['new']).toBeUndefined();

    await notifier.checkOnce();
    expect(sendNewLaunchAlert).toHaveBeenCalledTimes(2);
  });
});
