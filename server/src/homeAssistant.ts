import { tierLabel, type Emailer } from './email.js';
import type { Launch, LaunchListResult } from './launchApi.js';

/**
 * Home Assistant: a small summary of the upcoming launches for a REST sensor
 * (`GET /api/homeassistant`), and alerts sent to a Home Assistant webhook
 * (`HOME_ASSISTANT_WEBHOOK_URL` in .env). docs/home-assistant.md has the YAML.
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

/** What an alert sent to the webhook is about. */
export type AlertEvent = 'launch_alert' | 'new_launch' | 'date_set' | 'test';

/** The JSON posted to the webhook. `title` and `message` are ready for a notification. */
export interface AlertPayload {
  event: AlertEvent;
  title: string;
  message: string;
  /** For `launch_alert`: the lead time, in hours. */
  tierHours: number | null;
  launch: LaunchSummary | null;
}

export function alertPayload(
  event: AlertEvent,
  launch: Launch | null,
  appBaseUrl: string,
  tierHours: number | null = null,
): AlertPayload {
  const titles: Record<AlertEvent, string> = {
    launch_alert: `${launch?.name} launches in ${tierHours === null ? 'soon' : tierLabel(tierHours)}`,
    new_launch: `New launch: ${launch?.name}`,
    date_set: `Launch date set: ${launch?.name}`,
    test: 'Launch Monitor test alert',
  };
  return {
    event,
    title: titles[event],
    message: launch
      ? `${launch.provider.name} ${launch.rocket} from ${launch.pad.location}`
      : 'Home Assistant alerts from Launch Monitor are set up.',
    tierHours,
    launch: launch ? summarizeLaunch(launch, appBaseUrl) : null,
  };
}

export interface HomeAssistantAlertOptions {
  /** Base URL for links back into the app; a getter is read at send time. */
  appBaseUrl: string | (() => string);
  /** Injectable for tests; defaults to process.env (HOME_ASSISTANT_WEBHOOK_URL). */
  env?: Record<string, string | undefined>;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Alerts that also go to a Home Assistant webhook. With no webhook set this is
 * `emailer` unchanged. With one, each alert is posted as JSON, and emailed too
 * when email is set up; it counts as sent when either took it, so the notifier
 * neither retries nor repeats it. The webhook URL works like a password (anyone
 * who has it can trigger the automation), so it is never logged.
 */
export function withHomeAssistant(emailer: Emailer, opts: HomeAssistantAlertOptions): Emailer {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  let warnedInvalid = false;

  function webhookUrl(): string | null {
    const raw = env.HOME_ASSISTANT_WEBHOOK_URL?.trim();
    if (!raw) return null;
    let url: URL | null = null;
    try {
      url = new URL(raw);
    } catch {
      url = null;
    }
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      if (!warnedInvalid) {
        console.warn('WARNING: HOME_ASSISTANT_WEBHOOK_URL is not an http(s) URL. Home Assistant alerts disabled.');
        warnedInvalid = true;
      }
      return null;
    }
    return url.href;
  }

  const baseUrl = (): string => (typeof opts.appBaseUrl === 'function' ? opts.appBaseUrl() : opts.appBaseUrl);

  async function post(url: string, payload: AlertPayload): Promise<boolean> {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) console.error(`Home Assistant webhook refused "${payload.title}" (HTTP ${res.status})`);
      return res.ok;
    } catch (error) {
      console.error(
        `Failed to send "${payload.title}" to Home Assistant:`,
        error instanceof Error ? error.message : error,
      );
      return false;
    }
  }

  async function send(email: () => Promise<boolean>, payload: () => AlertPayload): Promise<boolean> {
    const url = webhookUrl();
    if (!url) return email();
    const [mailed, posted] = await Promise.all([
      emailer.configured() ? email() : Promise.resolve(false),
      post(url, payload()),
    ]);
    return mailed || posted;
  }

  return {
    configured: () => emailer.configured() || webhookUrl() !== null,
    sendLaunchAlert: (launch, tierHours) =>
      send(
        () => emailer.sendLaunchAlert(launch, tierHours),
        () => alertPayload('launch_alert', launch, baseUrl(), tierHours),
      ),
    sendNewLaunchAlert: (launch) =>
      send(() => emailer.sendNewLaunchAlert(launch), () => alertPayload('new_launch', launch, baseUrl())),
    sendDateSetAlert: (launch) =>
      send(() => emailer.sendDateSetAlert(launch), () => alertPayload('date_set', launch, baseUrl())),
    sendTest: () => send(() => emailer.sendTest(), () => alertPayload('test', null, baseUrl())),
  };
}
