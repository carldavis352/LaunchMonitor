import type { LaunchVideo } from './models';

/** Short human label for a video link: the platform it lives on. */
export function videoLabel(v: LaunchVideo): string {
  const s = v.source.toLowerCase();
  const host = s || urlHost(v.url);
  if (host.includes('youtube') || host.includes('youtu.be')) return 'YouTube';
  if (host === 'x.com' || host.includes('twitter')) return 'X';
  if (host.includes('nasa')) return 'NASA';
  if (host.includes('spacex')) return 'SpaceX';
  return host || 'Video';
}

function urlHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * The YouTube video id when the URL is an embeddable YouTube link, else null.
 * (Only YouTube allows iframing; X broadcasts and most other hosts block it.)
 */
export function youtubeId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') {
    id = u.pathname.slice(1);
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = /^\/(?:live|embed|shorts)\/([^/?]+)/.exec(u.pathname);
      id = m?.[1] ?? null;
    }
  }
  return id && /^[A-Za-z0-9_-]{6,}$/.test(id) ? id : null;
}
