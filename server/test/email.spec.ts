import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildLaunchAlertHtml,
  buildNewLaunchHtml,
  createEmailer,
  extractBriefingSummary,
  markdownToEmailHtml,
  tierLabel,
} from '../src/email.js';
import { normalizeLaunch } from '../src/launchApi.js';

const LAUNCH = normalizeLaunch({
  id: 'uuid-1',
  name: 'Falcon 9 | Starlink Group 11-42',
  net: '2026-07-20T14:00:00Z',
  status: { name: 'Go for Launch', abbrev: 'Go' },
  launch_service_provider: { name: 'SpaceX', abbrev: 'SpX' },
  rocket: { configuration: { full_name: 'Falcon 9 Block 5' } },
  mission: {
    name: 'Starlink Group 11-42',
    description: 'Satellites <script>alert(1)</script>',
    type: 'Communications',
    orbit: { name: 'Polar Orbit' },
  },
  pad: { name: 'SLC-4E', location: { name: 'Vandenberg SFB, CA, USA' } },
  vid_urls: [{ priority: 0, url: 'https://webcast.example' }],
});

const ENV = {
  GMAIL_USER: 'you@example.com',
  GMAIL_APP_PASSWORD: 'app-pass',
  ALERT_TO_EMAIL: 'you@example.com',
};

const DATA_DIR = 'data';
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'email-spec-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeBriefing(slug: string, launchId: string, body: string): void {
  const dir = join(join(root, DATA_DIR), 'briefings');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${slug}.md`),
    `---\nlaunchId: ${launchId}\nlaunch: ${slug}\n---\n\n${body}`,
  );
}

function mockTransport() {
  const sendMail = vi.fn().mockResolvedValue({});
  return { sendMail } as unknown as import('nodemailer').Transporter & { sendMail: typeof sendMail };
}

function emailer(
  transport: ReturnType<typeof mockTransport>,
  env: Record<string, string | undefined> = ENV,
) {
  return createEmailer({
    appBaseUrl: 'http://x',
    dataDir: join(join(root, DATA_DIR)),
    env,
    transportFactory: () => transport,
  });
}

describe('tierLabel', () => {
  it('pluralizes correctly', () => {
    expect(tierLabel(24)).toBe('~24 hours');
    expect(tierLabel(1)).toBe('~1 hour');
  });
});

describe('buildLaunchAlertHtml', () => {
  it('includes the key facts, escaped, with webcast and briefing links', () => {
    const withBriefing = { ...LAUNCH, briefingSlug: 'starlink-group-11-42' };
    const html = buildLaunchAlertHtml(withBriefing, 24, 'http://127.0.0.1:8790');
    expect(html).toContain('Falcon 9 | Starlink Group 11-42');
    expect(html).toContain('~24 hours');
    expect(html).toContain('SpaceX');
    expect(html).toContain('Vandenberg');
    expect(html).toContain('https://webcast.example');
    expect(html).toContain('http://127.0.0.1:8790/briefings/starlink-group-11-42');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('omits link row when there is no webcast or briefing', () => {
    const bare = { ...LAUNCH, webcastUrl: null, briefingSlug: null };
    const html = buildLaunchAlertHtml(bare, 1, 'http://x');
    expect(html).not.toContain('Watch the webcast');
    expect(html).not.toContain('mission briefing');
  });
});

describe('videos section', () => {
  it('lists the launch videos with their hosts, X included', () => {
    const withVideos = {
      ...LAUNCH,
      videos: [
        { title: 'Starship Flight Test', url: 'https://x.com/i/broadcasts/1abc', source: 'x.com' },
        { title: 'Live coverage', url: 'https://www.youtube.com/watch?v=xyz', source: 'youtube.com' },
      ],
    };
    const html = buildLaunchAlertHtml(withVideos, 1, 'http://x');
    expect(html).toContain('Videos');
    expect(html).toContain('https://x.com/i/broadcasts/1abc');
    expect(html).toContain('(x.com)');
    expect(html).toContain('https://www.youtube.com/watch?v=xyz');
  });

  it('omits the section when there are no videos', () => {
    const html = buildLaunchAlertHtml({ ...LAUNCH, videos: [] }, 1, 'http://x');
    expect(html).not.toContain('Videos');
  });
});

describe('buildNewLaunchHtml', () => {
  it('uses the new-launch headline with the same launch facts', () => {
    const html = buildNewLaunchHtml(LAUNCH, 'http://127.0.0.1:8790');
    expect(html).toContain('New launch on the schedule');
    expect(html).not.toContain('Launches in ~');
    expect(html).toContain('Falcon 9 | Starlink Group 11-42');
    expect(html).toContain('SpaceX');
  });
});

describe('extractBriefingSummary', () => {
  it('takes the body between the title and the first section heading', () => {
    const body = '# Griffin Mission One\n\nFirst para.\n\nSecond para.\n\n## Mission\n\nDetails.';
    expect(extractBriefingSummary(body)).toBe('First para.\n\nSecond para.');
  });

  it('takes everything before the first section when there is no title', () => {
    expect(extractBriefingSummary('Just a summary.\n\n## Mission\nx')).toBe('Just a summary.');
  });
});

describe('markdownToEmailHtml', () => {
  it('renders paragraphs, links, and bold with everything else escaped', () => {
    const html = markdownToEmailHtml(
      '**This is a Moon-landing mission.** See [NASA](https://nasa.gov/a?b=1&c=2).\n\n<script>alert(1)</script>',
    );
    expect(html).toContain('<strong>This is a Moon-landing mission.</strong>');
    expect(html).toContain('<a href="https://nasa.gov/a?b=1&amp;c=2"');
    expect(html).toContain('>NASA</a>');
    expect(html).not.toContain('<script>');
    expect((html.match(/<p /g) ?? []).length).toBe(2);
  });
});

describe('escaping', () => {
  it('keeps quotes in URLs and names from breaking out of an attribute', () => {
    const evil = 'https://example.com/"onmouseover="alert(1)';
    const html = buildLaunchAlertHtml(
      { ...LAUNCH, name: 'A "quoted" <name>', videos: [{ url: evil, title: 'x', source: 'y' }] },
      1,
      'http://x',
    );
    expect(html).not.toContain('"onmouseover');
    expect(html).toContain('&quot;onmouseover=&quot;');
    expect(html).toContain('A &quot;quoted&quot; &lt;name&gt;');
  });
});

describe('createEmailer', () => {
  it('sends a launch alert through the transport, mission type in the subject', async () => {
    const transport = mockTransport();
    const mailer = emailer(transport);
    expect(mailer.configured()).toBe(true);
    expect(await mailer.sendLaunchAlert(LAUNCH, 24)).toBe(true);
    const call = transport.sendMail.mock.calls[0]?.[0];
    expect(call.to).toBe('you@example.com');
    expect(call.subject).toBe(
      '[SpaceX] Falcon 9 | Starlink Group 11-42 — launches in ~24 hours · Communications',
    );
    expect(call.html).toContain('Mission type');
    expect(call.html).toContain('Communications');
  });

  it('pulls the briefing summary into the alert body by launch id', async () => {
    writeBriefing(
      'starlink-group-11-42',
      LAUNCH.id,
      '# Starlink 11-42\n\n**A rideshare like no other** — see [SpaceX](https://spacex.com/x).\n\n## Mission\n\nDeep detail.',
    );
    const transport = mockTransport();
    expect(await emailer(transport).sendLaunchAlert(LAUNCH, 24)).toBe(true);
    const call = transport.sendMail.mock.calls[0]?.[0];
    expect(call.html).toContain('From the mission briefing');
    expect(call.html).toContain('<strong>A rideshare like no other</strong>');
    expect(call.html).toContain('http://x/briefings/starlink-group-11-42');
    expect(call.html).not.toContain('Deep detail');
  });

  it('merges root-overlay videos into the alert body', async () => {
    mkdirSync(join(join(root, DATA_DIR)), { recursive: true });
    writeFileSync(
      join(join(root, DATA_DIR), 'videos.json'),
      JSON.stringify({
        [LAUNCH.id]: [{ title: 'Official replay', url: 'https://x.com/i/broadcasts/2def', source: 'x.com' }],
      }),
    );
    const transport = mockTransport();
    expect(await emailer(transport).sendLaunchAlert(LAUNCH, 24)).toBe(true);
    const call = transport.sendMail.mock.calls[0]?.[0];
    expect(call.html).toContain('https://x.com/i/broadcasts/2def');
    expect(call.html).toContain('https://webcast.example'); // LL2's own link kept first
  });

  it('sends a plain alert when no briefing exists for the launch', async () => {
    const transport = mockTransport();
    expect(await emailer(transport).sendNewLaunchAlert(LAUNCH)).toBe(true);
    const call = transport.sendMail.mock.calls[0]?.[0];
    expect(call.subject).toBe('[SpaceX] New launch: Falcon 9 | Starlink Group 11-42 · Communications');
    expect(call.html).not.toContain('From the mission briefing');
  });

  it('sends a date-set alert with its own subject and headline', async () => {
    const transport = mockTransport();
    expect(await emailer(transport).sendDateSetAlert(LAUNCH)).toBe(true);
    const call = transport.sendMail.mock.calls[0]?.[0];
    expect(call.subject).toBe('[SpaceX] Date set: Falcon 9 | Starlink Group 11-42 · Communications');
    expect(call.html).toContain('Launch date set');
  });

  it('returns false without creds and never constructs a transport', async () => {
    const factory = vi.fn();
    const mailer = createEmailer({
      appBaseUrl: 'http://x',
      dataDir: join(join(root, DATA_DIR)),
      env: {},
      transportFactory: factory,
    });
    expect(mailer.configured()).toBe(false);
    expect(await mailer.sendLaunchAlert(LAUNCH, 24)).toBe(false);
    expect(factory).not.toHaveBeenCalled();
  });

  it('returns false when ALERT_TO_EMAIL is missing', async () => {
    const mailer = emailer(mockTransport(), { GMAIL_USER: 'u', GMAIL_APP_PASSWORD: 'p' });
    expect(mailer.configured()).toBe(false);
    expect(await mailer.sendTest()).toBe(false);
  });

  it('returns false (never throws) when sendMail rejects', async () => {
    const transport = mockTransport();
    transport.sendMail.mockRejectedValue(new Error('smtp down'));
    expect(await emailer(transport).sendTest()).toBe(false);
  });
});
