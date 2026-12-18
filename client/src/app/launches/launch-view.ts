import { Component, computed, inject, signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AskAi } from '../core/ask-ai';
import { ApiService } from '../core/api.service';
import { renderMarkdown } from '../core/markdown';
import type { Briefing, Launch, LaunchVideo } from '../core/models';
import { videoLabel, youtubeId } from '../core/video-label';

/**
 * The mission page: everything about ONE launch — full mission description
 * and metadata from Launch Library, flight logistics, webcast, and the
 * researched briefing rendered inline when one exists in the data folder.
 */
@Component({
  selector: 'app-launch-view',
  imports: [RouterLink, AskAi],
  templateUrl: './launch-view.html',
  styleUrl: './launch-view.css',
})
export class LaunchView {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly sanitizer = inject(DomSanitizer);

  readonly launch = signal<Launch | null>(null);
  readonly briefing = signal<Briefing | null>(null);
  readonly error = signal<string | null>(null);

  readonly briefingHtml = computed(() => renderMarkdown(this.briefing()?.body));

  /** The "Ask an AI about this mission" question. */
  readonly aiPrompt = computed(() => {
    const l = this.launch();
    if (!l) return '';
    const date = l.net ? l.net.substring(0, 10) : 'date TBD';
    const mission = l.mission?.name && l.mission.name !== l.name ? ` (mission: ${l.mission.name})` : '';
    return (
      `Tell me about the rocket launch "${l.name}"${mission} by ${l.provider.name} on ${date}, ` +
      `flown on a ${l.rocket} from ${l.pad.name}. What is the mission and payload, ` +
      `why does it matter, and what was (or is expected to be) the outcome?`
    );
  });

  /** Embedded player for the first YouTube video, when there is one. */
  readonly embedUrl = computed<SafeResourceUrl | null>(() => {
    for (const v of this.launch()?.videos ?? []) {
      const id = youtubeId(v.url);
      if (id) {
        return this.sanitizer.bypassSecurityTrustResourceUrl(
          `https://www.youtube-nocookie.com/embed/${id}`,
        );
      }
    }
    return null;
  });

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const id = params.get('id') ?? '';
      this.launch.set(null);
      this.briefing.set(null);
      this.api.getLaunch(id).subscribe({
        next: (r) => {
          this.launch.set(r.launch);
          if (r.launch.briefingSlug) {
            this.api.getBriefing(r.launch.briefingSlug).subscribe({
              next: (b) => this.briefing.set(b),
              error: () => {}, // briefing vanished between calls — page still works
            });
          }
        },
        error: (err) => this.error.set(err?.error?.error ?? 'Launch not found'),
      });
    });
  }

  statusClass(l: Launch): string {
    const a = l.status.abbrev.toLowerCase();
    if (a === 'success' || a === 'go') return 'good';
    if (a === 'failure' || a === 'partial failure') return 'bad';
    return 'neutral';
  }

  providerClass(label: string): string {
    const n = label.toLowerCase();
    if (n.includes('spacex')) return 'spacex';
    if (n.includes('blue origin')) return 'blue';
    if (n.includes('nasa') || n.includes('national aeronautics')) return 'nasa';
    return 'other';
  }

  whenFull(l: Launch): string {
    if (!l.net) return 'TBD';
    const d = new Date(l.net);
    if (Number.isNaN(d.getTime())) return 'TBD';
    const p = l.netPrecision;
    if (p === 'Month' || p === 'Quarter' || p === 'Half' || p === 'Year' || p === 'Decade') {
      return `NET ${new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(d)}`;
    }
    if (p === 'Day' || p === 'Week') {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(d);
    }
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(d);
  }

  videoLabel(v: LaunchVideo): string {
    return videoLabel(v);
  }

  agencyNames(l: Launch): string {
    return l.agencies.map((a) => a.name).join(', ');
  }

  windowLabel(l: Launch): string {
    if (!l.windowStart || !l.windowEnd || l.windowStart === l.windowEnd) return '';
    const fmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
    return `${fmt.format(new Date(l.windowStart))} – ${fmt.format(new Date(l.windowEnd))}`;
  }
}
