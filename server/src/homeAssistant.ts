import type { Launch, LaunchListResult } from './launchApi.js';

/**
 * Home Assistant: a small summary of the upcoming launches for a REST sensor
 * (`GET /api/homeassistant`). docs/home-assistant.md has the sensor YAML.
 *
 * Everything is plain JSON with ISO 8601 times, so Home Assistant templates
 * can format them in the user's own time zone.
 */

/** A launch whose time passed less than this long ago is still "next" (on hold, in flight). */
export const STILL_NEXT_MS = 60 * 60_000;
/** How many launches the summary lists after the next one. */
export const UPCOMING_LIMIT = 5;

/** The fields of a launch that a sensor or an automation needs. */
export interface LaunchSummary {
  id: string;
  name: string;
  provider: string;
  rocket: string;
  /** Launch time, ISO 8601 UTC. */
  net: string;
  /** How exact `net` is: "Second", "Hour", "Day", "Month", … (null when unknown). */
  netPrecision: string | null;
  status: string;
  mission: string | null;
  pad: string;
  location: string;
  image: string | null;
  webcastUrl: string | null;
  /** This launch's page in Launch Monitor. */
  url: string;
}

export interface HomeAssistantSummary {
  /** The sensor state: the next launch's name, or "none". */
  state: string;
  next: (LaunchSummary & { secondsUntil: number }) | null;
  upcoming: LaunchSummary[];
  upcomingCount: number;
  /** When Launch Library was last asked, ISO 8601. */
  fetchedAt: string;
  /** True when Launch Library could not be reached and older data is shown. */
  stale: boolean;
}

export function summarizeLaunch(launch: Launch, appBaseUrl: string): LaunchSummary {
  return {
    id: launch.id,
    name: launch.name,
    provider: launch.provider.name,
    rocket: launch.rocket,
    net: launch.net,
    netPrecision: launch.netPrecision,
    status: launch.status.name,
    mission: launch.mission?.name ?? null,
    pad: launch.pad.name,
    location: launch.pad.location,
    image: launch.image,
    webcastUrl: launch.webcastUrl,
    url: `${appBaseUrl}/launches/${encodeURIComponent(launch.id)}`,
  };
}

/** The summary of an upcoming-launches list, as of `nowMs`. */
export function homeAssistantSummary(
  result: LaunchListResult,
  appBaseUrl: string,
  nowMs: number,
): HomeAssistantSummary {
  const launches = result.launches
    .filter((l) => {
      const t = Date.parse(l.net);
      return Number.isFinite(t) && t >= nowMs - STILL_NEXT_MS;
    })
    .sort((a, b) => Date.parse(a.net) - Date.parse(b.net));
  const [first, ...rest] = launches;
  const next = first
    ? { ...summarizeLaunch(first, appBaseUrl), secondsUntil: Math.round((Date.parse(first.net) - nowMs) / 1000) }
    : null;
  return {
    state: (next?.name ?? 'none').slice(0, 255), // Home Assistant's limit for a state
    next,
    upcoming: rest.slice(0, UPCOMING_LIMIT).map((l) => summarizeLaunch(l, appBaseUrl)),
    upcomingCount: launches.length,
    fetchedAt: result.fetchedAt,
    stale: result.stale,
  };
}
