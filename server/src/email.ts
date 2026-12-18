import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { briefingIndexByLaunchId, readBriefing } from './briefingStore.js';
import type { Launch } from './launchApi.js';
import { mergeVideos, readVideoIndex } from './videoStore.js';

/**
 * Email alerts: Gmail via nodemailer, credentials from the environment (.env — GMAIL_USER,
 * GMAIL_APP_PASSWORD, ALERT_TO_EMAIL), lazy transporter, one warning when
 * unconfigured, send functions return true/false and never throw.
 *
 * Alert bodies pull the launch's briefing (when one exists) so the
 * email says what the MISSION is, not just when the rocket flies. The lookup
 * happens at send time — the notifier's launches come from the raw LL2 client,
 * whose `briefingSlug` is always null (only the routes layer fills it), so the
 * emailer resolves the slug against the data folder itself.
 */

export interface Emailer {
  /** Whether env credentials are present (checked live, not cached). */
  configured(): boolean;
  /** Send a launch alert for the given lead-time tier. */
  sendLaunchAlert(launch: Launch, tierHours: number): Promise<boolean>;
  /** Send an alert for a launch newly appeared on the upcoming list. */
  sendNewLaunchAlert(launch: Launch): Promise<boolean>;
  /** Send an alert for a placeholder launch that just got a firm date. */
  sendDateSetAlert(launch: Launch): Promise<boolean>;
  /** Send a plain test email to verify the .env setup. */
  sendTest(): Promise<boolean>;
}

export interface EmailerOptions {
  /**
   * Base URL for links back into the app (briefings). A getter is resolved at
   * send time, so a tailnet address that only appears after startup still ends
   * up in the links rather than being frozen to loopback.
   */
  appBaseUrl: string | (() => string);
  /** Data folder, for reading the launch's briefing into the alert body. */
  dataDir: string;
  /** Injectable for tests; defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Injectable for tests; defaults to a real Gmail transporter. */
  transportFactory?: (user: string, pass: string) => Transporter;
}

/** The slice of a briefing that goes into an alert email. */
export interface BriefingExtract {
  slug: string;
  /** Summary paragraphs (Markdown) — the body between the title and the first `##`. */
  summary: string;
}

function escapeHtml(s: string): string {
  // Quotes too: escaped text also goes into href="…" attributes (URLs from Launch Library or
  // videos.json), where an unescaped quote would end the attribute.
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Human lead-time label: 24 → "~24 hours", 1 → "~1 hour". */
export function tierLabel(tierHours: number): string {
  const n = tierHours;
  const unit = n === 1 ? 'hour' : 'hours';
  return `~${n} ${unit}`;
}

/**
 * The briefing's summary: body text between the `# ` title line and the first
 * `## ` section heading (the whole body when there is no title). Exported for
 * tests.
 */
export function extractBriefingSummary(body: string): string {
  const lines = body.split(/\r?\n/);
  const h1 = lines.findIndex((l) => /^#\s+/.test(l.trim()));
  const out: string[] = [];
  for (const line of lines.slice(h1 === -1 ? 0 : h1 + 1)) {
    if (/^##\s+/.test(line.trim())) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

/**
 * Minimal Markdown → email HTML: escaped paragraphs with `[text](url)` links
 * and `**bold**` preserved. Briefings are trusted data-folder content, but they
 * quote external sources — escape everything first. Exported for tests.
 */
export function markdownToEmailHtml(md: string): string {
  return md
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      let html = escapeHtml(p);
      html = html.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, text: string, url: string) => {
        return `<a href="${url}" style="color: #2f6fed;">${text}</a>`;
      });
      html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      return `<p style="margin: 0 0 10px; line-height: 1.5;">${html}</p>`;
    })
    .join('\n');
}

/** Subject tail carrying the mission type, e.g. " · Lunar Exploration". */
function subjectSuffix(launch: Launch): string {
  const type = launch.mission?.type;
  return type ? ` · ${type}` : '';
}

/** Build the HTML alert body. Exported for tests. */
export function buildLaunchAlertHtml(
  launch: Launch,
  tierHours: number,
  appBaseUrl: string,
  briefing: BriefingExtract | null = null,
): string {
  return buildLaunchHtml(launch, `Launches in ${tierLabel(tierHours)}`, appBaseUrl, briefing);
}

/** Build the HTML body for a new-launch alert. Exported for tests. */
export function buildNewLaunchHtml(
  launch: Launch,
  appBaseUrl: string,
  briefing: BriefingExtract | null = null,
): string {
  return buildLaunchHtml(launch, 'New launch on the schedule', appBaseUrl, briefing);
}

/** Build the HTML body for a date-set alert. Exported for tests. */
export function buildDateSetHtml(
  launch: Launch,
  appBaseUrl: string,
  briefing: BriefingExtract | null = null,
): string {
  return buildLaunchHtml(launch, 'Launch date set', appBaseUrl, briefing);
}

function buildLaunchHtml(
  launch: Launch,
  headline: string,
  appBaseUrl: string,
  briefing: BriefingExtract | null,
): string {
  const netDate = new Date(launch.net);
  const utc = netDate.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  const local = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(netDate);

  const rows: Array<[string, string]> = [
    ['Launch time', `${escapeHtml(local)} (${escapeHtml(utc)})`],
    ['Provider', escapeHtml(launch.provider.name)],
    ['Rocket', escapeHtml(launch.rocket)],
    ['Pad', escapeHtml([launch.pad.name, launch.pad.location].filter(Boolean).join(' — '))],
    ['Status', escapeHtml(launch.status.name)],
  ];
  if (launch.mission?.type) rows.push(['Mission type', escapeHtml(launch.mission.type)]);
  if (launch.mission?.orbit) rows.push(['Orbit', escapeHtml(launch.mission.orbit)]);
  if (launch.agencies.length > 0) {
    rows.push(['Agencies', escapeHtml(launch.agencies.map((a) => a.name).join(', '))]);
  }

  const rowsHtml = rows
    .map(
      ([k, v]) => `
        <tr>
          <td style="padding: 4px 10px 4px 0; color: #666; white-space: nowrap;">${k}</td>
          <td style="padding: 4px 0;"><strong>${v}</strong></td>
        </tr>`,
    )
    .join('');

  const missionHtml = launch.mission?.description
    ? `<h3 style="margin: 18px 0 6px;">Mission</h3>
       <p style="margin: 0; line-height: 1.5;">${escapeHtml(launch.mission.description)}</p>`
    : '';

  const briefingHtml =
    briefing && briefing.summary
      ? `<h3 style="margin: 18px 0 6px;">From the mission briefing</h3>
       ${markdownToEmailHtml(briefing.summary)}`
      : '';

  const videosHtml = launch.videos.length
    ? `<h3 style="margin: 18px 0 6px;">Videos</h3>
       <ul style="margin: 0; padding-left: 18px; line-height: 1.6;">
         ${launch.videos
           .slice(0, 5)
           .map(
             (v) =>
               `<li><a href="${escapeHtml(v.url)}" style="color: #2f6fed;">${escapeHtml(v.title || v.url)}</a>${
                 v.source ? ` <span style="color: #999;">(${escapeHtml(v.source)})</span>` : ''
               }</li>`,
           )
           .join('\n         ')}
       </ul>`
    : '';

  const briefingSlug = briefing?.slug ?? launch.briefingSlug;
  const links: string[] = [];
  if (launch.webcastUrl) {
    links.push(`<a href="${escapeHtml(launch.webcastUrl)}" style="color: #2f6fed;">Watch the webcast</a>`);
  }
  if (briefingSlug) {
    links.push(
      `<a href="${escapeHtml(`${appBaseUrl}/briefings/${briefingSlug}`)}" style="color: #2f6fed;">Read the full mission briefing</a>`,
    );
  }
  const linksHtml = links.length
    ? `<p style="margin: 16px 0 0;">${links.join(' &nbsp;·&nbsp; ')}</p>`
    : '';

  return `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 640px; color: #23262e;">
      <p style="color: #666; margin: 0 0 4px;">${escapeHtml(headline)}</p>
      <h2 style="margin: 0 0 14px;">${escapeHtml(launch.name)}</h2>
      <table style="border-collapse: collapse; font-size: 14px;">${rowsHtml}</table>
      ${missionHtml}
      ${briefingHtml}
      ${videosHtml}
      ${linksHtml}
      <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0 8px;">
      <p style="color: #999; font-size: 12px; margin: 0;">
        Launch Monitor · data from <a href="https://thespacedevs.com" style="color: #999;">Launch Library 2</a>
      </p>
    </div>
  `;
}

export function createEmailer(opts: EmailerOptions): Emailer {
  const env = opts.env ?? process.env;
  const transportFactory =
    opts.transportFactory ??
    ((user: string, pass: string) =>
      nodemailer.createTransport({ service: 'gmail', auth: { user, pass } }));

  let transporter: Transporter | null = null;
  let initWarningLogged = false;

  function getTransporter(): Transporter | null {
    if (transporter) return transporter;
    const user = env.GMAIL_USER;
    const pass = env.GMAIL_APP_PASSWORD;
    if (!user || !pass) {
      if (!initWarningLogged) {
        console.warn('WARNING: GMAIL_USER or GMAIL_APP_PASSWORD not set. Email alerts disabled.');
        initWarningLogged = true;
      }
      return null;
    }
    transporter = transportFactory(user, pass);
    return transporter;
  }

  function recipient(): string | null {
    const to = env.ALERT_TO_EMAIL;
    if (!to) {
      console.warn('WARNING: ALERT_TO_EMAIL not set. Cannot send email.');
      return null;
    }
    return to;
  }

  /**
   * The launch's briefing, freshly read at send time (the data folder is the
   * source of truth; an agent may have just written it). Any failure → null:
   * the alert still goes out, just without the summary.
   */
  function briefingFor(launch: Launch): BriefingExtract | null {
    try {
      const slug =
        launch.briefingSlug ??
        briefingIndexByLaunchId(opts.dataDir).get(launch.id) ??
        null;
      if (!slug) return null;
      const { body } = readBriefing(opts.dataDir, slug);
      return { slug, summary: extractBriefingSummary(body) };
    } catch {
      return null;
    }
  }

  /**
   * The launch with overlay videos merged in (the notifier's launches
   * carry only LL2's own links, like `briefingSlug` — the routes layer isn't
   * in this path). Failure → the launch unchanged.
   */
  function withOverlayVideos(launch: Launch): Launch {
    try {
      return { ...launch, videos: mergeVideos(launch, readVideoIndex(opts.dataDir)) };
    } catch {
      return launch;
    }
  }

  async function send(subject: string, html: string): Promise<boolean> {
    const transport = getTransporter();
    if (!transport) return false;
    const to = recipient();
    if (!to) return false;
    try {
      await transport.sendMail({ from: env.GMAIL_USER, to, subject, html });
      return true;
    } catch (error) {
      console.error(
        `Failed to send email "${subject}":`,
        error instanceof Error ? error.message : error,
      );
      return false;
    }
  }

  const baseUrl = (): string =>
    typeof opts.appBaseUrl === 'function' ? opts.appBaseUrl() : opts.appBaseUrl;

  return {
    configured() {
      return Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD && env.ALERT_TO_EMAIL);
    },

    async sendLaunchAlert(launch: Launch, tierHours: number): Promise<boolean> {
      const subject = `[${launch.provider.name}] ${launch.name} — launches in ${tierLabel(tierHours)}${subjectSuffix(launch)}`;
      return send(
        subject,
        buildLaunchAlertHtml(withOverlayVideos(launch), tierHours, baseUrl(), briefingFor(launch)),
      );
    },

    async sendNewLaunchAlert(launch: Launch): Promise<boolean> {
      const subject = `[${launch.provider.name}] New launch: ${launch.name}${subjectSuffix(launch)}`;
      return send(subject, buildNewLaunchHtml(withOverlayVideos(launch), baseUrl(), briefingFor(launch)));
    },

    async sendDateSetAlert(launch: Launch): Promise<boolean> {
      const subject = `[${launch.provider.name}] Date set: ${launch.name}${subjectSuffix(launch)}`;
      return send(subject, buildDateSetHtml(withOverlayVideos(launch), baseUrl(), briefingFor(launch)));
    },

    async sendTest(): Promise<boolean> {
      const html = `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #23262e;">
          <h2 style="margin: 0 0 8px;">Launch Monitor test email</h2>
          <p style="margin: 0;">Email alerts are configured correctly. 🚀</p>
        </div>`;
      return send('Launch Monitor — test email', html);
    },
  };
}
