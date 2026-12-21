import { describe, it, expect } from 'vitest';
import { homeAssistantSummary, summarizeLaunch, UPCOMING_LIMIT } from '../src/homeAssistant.js';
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
