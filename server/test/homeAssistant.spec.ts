import { describe, it, expect, vi } from 'vitest';
import type { Emailer } from '../src/email.js';
import { alertPayload, homeAssistantSummary, summarizeLaunch, UPCOMING_LIMIT, withHomeAssistant } from '../src/homeAssistant.js';
import type { Launch, LaunchListResult } from '../src/launchApi.js';

function launch(id: string, name: string, net: string, extra: Partial<Launch> = {}): Launch {
  return {
    id,
    name,
    net,
    netPrecision: 'Second',
    windowStart: null,
    windowEnd: null,
    status: { name: 'Go for Launch', abbrev: 'Go' },
    provider: { name: 'SpaceX', abbrev: 'SpX', type: 'Commercial' },
    rocket: 'Falcon 9 Block 5',
    vehicleId: 164,
    agencies: [],
    matchedProviders: ['SpaceX'],
    mission: { name: 'Test Mission', description: '', type: 'Communications', orbit: 'LEO' },
    pad: { name: 'SLC-4E', location: 'Vandenberg SFB, CA, USA' },
    image: null,
    webcastUrl: null,
    videos: [],
    crew: [],
    briefingSlug: null,
    ...extra,
  };
}

const NOW = Date.parse('2026-07-20T12:00:00Z');
const BASE = 'http://127.0.0.1:8790';

function list(launches: Launch[], stale = false): LaunchListResult {
  return { launches, fetchedAt: '2026-07-20T11:55:00.000Z', stale };
}

describe('homeAssistantSummary', () => {
  it('puts the soonest launch first, with a countdown and a link to its page', () => {
    const s = homeAssistantSummary(
      list([
        launch('b', 'Later', '2026-07-22T00:00:00Z'),
        launch('a', 'Sooner', '2026-07-20T13:00:00Z', { webcastUrl: 'https://example.com/live' }),
      ]),
      BASE,
      NOW,
    );
    expect(s.state).toBe('Sooner');
    expect(s.next).toMatchObject({
      id: 'a',
      provider: 'SpaceX',
      rocket: 'Falcon 9 Block 5',
      net: '2026-07-20T13:00:00Z',
      status: 'Go for Launch',
      mission: 'Test Mission',
      location: 'Vandenberg SFB, CA, USA',
      webcastUrl: 'https://example.com/live',
      url: `${BASE}/launches/a`,
      secondsUntil: 3600,
    });
    expect(s.upcoming.map((l) => l.id)).toEqual(['b']);
    expect(s.upcomingCount).toBe(2);
    expect(s.fetchedAt).toBe('2026-07-20T11:55:00.000Z');
    expect(s.stale).toBe(false);
  });

  it('keeps a launch that is just past its time (a hold, or in flight), but not one long gone', () => {
    const s = homeAssistantSummary(
      list([
        launch('old', 'Long gone', '2026-07-20T10:00:00Z'),
        launch('hold', 'On hold', '2026-07-20T11:30:00Z'),
        launch('bad', 'No date', 'not a date'),
      ]),
      BASE,
      NOW,
    );
    expect(s.next?.id).toBe('hold');
    expect(s.next?.secondsUntil).toBe(-1800);
    expect(s.upcomingCount).toBe(1);
  });

  it(`lists at most ${UPCOMING_LIMIT} launches after the next one`, () => {
    const launches = Array.from({ length: 9 }, (_, i) => launch(`l${i}`, `Launch ${i}`, `2026-08-0${i + 1}T00:00:00Z`));
    const s = homeAssistantSummary(list(launches, true), BASE, NOW);
    expect(s.next?.id).toBe('l0');
    expect(s.upcoming).toHaveLength(UPCOMING_LIMIT);
    expect(s.upcomingCount).toBe(9);
    expect(s.stale).toBe(true);
  });

  it('says "none" when nothing is coming up', () => {
    const s = homeAssistantSummary(list([]), BASE, NOW);
    expect(s).toMatchObject({ state: 'none', next: null, upcoming: [], upcomingCount: 0 });
  });

  it('keeps the state within the 255 characters Home Assistant allows', () => {
    const s = homeAssistantSummary(list([launch('x', 'N'.repeat(300), '2026-07-21T00:00:00Z')]), BASE, NOW);
    expect(s.state).toHaveLength(255);
    expect(s.next?.name).toHaveLength(300);
  });
});

describe('summarizeLaunch', () => {
  it('escapes the launch id in the link', () => {
    expect(summarizeLaunch(launch('a/b c', 'X', '2026-07-21T00:00:00Z'), BASE).url).toBe(`${BASE}/launches/a%2Fb%20c`);
  });
});

const HOOK = 'http://homeassistant.local:8123/api/webhook/launch-monitor-example';

function stubEmailer(configured: boolean, result = true): Emailer {
  return {
    configured: () => configured,
    sendLaunchAlert: vi.fn().mockResolvedValue(result),
    sendNewLaunchAlert: vi.fn().mockResolvedValue(result),
    sendDateSetAlert: vi.fn().mockResolvedValue(result),
    sendTest: vi.fn().mockResolvedValue(result),
  };
}

function hookFetch(status = 200) {
  return vi.fn().mockImplementation(async () => new Response('', { status }));
}

const L = launch('a', 'Starlink Group 10-5', '2026-07-20T13:00:00Z');

describe('alertPayload', () => {
  it('has a ready-made title and message, and the launch', () => {
    expect(alertPayload('launch_alert', L, BASE, 1)).toMatchObject({
      event: 'launch_alert',
      title: 'Starlink Group 10-5 launches in ~1 hour',
      message: 'SpaceX Falcon 9 Block 5 from Vandenberg SFB, CA, USA',
      tierHours: 1,
      launch: { id: 'a', url: `${BASE}/launches/a` },
    });
    expect(alertPayload('new_launch', L, BASE).title).toBe('New launch: Starlink Group 10-5');
    expect(alertPayload('date_set', L, BASE).title).toBe('Launch date set: Starlink Group 10-5');
    expect(alertPayload('test', null, BASE)).toMatchObject({ event: 'test', launch: null, tierHours: null });
  });
});

describe('withHomeAssistant', () => {
  it('is the emailer unchanged when no webhook is set', async () => {
    const emailer = stubEmailer(true);
    const fetchImpl = hookFetch();
    const alerts = withHomeAssistant(emailer, { appBaseUrl: BASE, env: {}, fetchImpl });
    expect(await alerts.sendLaunchAlert(L, 24)).toBe(true);
    expect(emailer.sendLaunchAlert).toHaveBeenCalledWith(L, 24);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(alerts.configured()).toBe(true);
  });

  it('posts each alert as JSON to the webhook, and emails it too', async () => {
    const emailer = stubEmailer(true);
    const fetchImpl = hookFetch();
    const alerts = withHomeAssistant(emailer, { appBaseUrl: BASE, env: { HOME_ASSISTANT_WEBHOOK_URL: HOOK }, fetchImpl });
    expect(await alerts.sendLaunchAlert(L, 1)).toBe(true);
    expect(emailer.sendLaunchAlert).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(HOOK);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toMatchObject({ event: 'launch_alert', tierHours: 1, launch: { id: 'a' } });

    await alerts.sendNewLaunchAlert(L);
    await alerts.sendDateSetAlert(L);
    await alerts.sendTest();
    expect(fetchImpl.mock.calls.map(([, i]) => JSON.parse(i.body).event)).toEqual(['launch_alert', 'new_launch', 'date_set', 'test']);
  });

  it('works without email, and does not try to send mail then', async () => {
    const emailer = stubEmailer(false, false);
    const alerts = withHomeAssistant(emailer, { appBaseUrl: BASE, env: { HOME_ASSISTANT_WEBHOOK_URL: HOOK }, fetchImpl: hookFetch() });
    expect(alerts.configured()).toBe(true);
    expect(await alerts.sendNewLaunchAlert(L)).toBe(true);
    expect(emailer.sendNewLaunchAlert).not.toHaveBeenCalled();
  });

  it('counts an alert as sent when either way took it, and as not sent when neither did', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failing = withHomeAssistant(stubEmailer(true, true), { appBaseUrl: BASE, env: { HOME_ASSISTANT_WEBHOOK_URL: HOOK }, fetchImpl: hookFetch(500) });
      expect(await failing.sendDateSetAlert(L)).toBe(true);
      const down = vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
      const neither = withHomeAssistant(stubEmailer(true, false), { appBaseUrl: BASE, env: { HOME_ASSISTANT_WEBHOOK_URL: HOOK }, fetchImpl: down });
      expect(await neither.sendDateSetAlert(L)).toBe(false);
      // The webhook URL is a secret: it is never logged.
      expect(error.mock.calls.flat().join(' ')).not.toContain('launch-monitor-example');
    } finally {
      error.mockRestore();
    }
  });

  it('ignores a webhook that is not an http(s) URL, with one warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fetchImpl = hookFetch();
      const alerts = withHomeAssistant(stubEmailer(false, false), { appBaseUrl: BASE, env: { HOME_ASSISTANT_WEBHOOK_URL: 'file:///etc/passwd' }, fetchImpl });
      expect(alerts.configured()).toBe(false);
      expect(await alerts.sendTest()).toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});
