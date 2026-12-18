import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { briefingSummary, renderMarkdown } from '../core/markdown';
import type { Launch, LaunchVideo } from '../core/models';
import { videoLabel } from '../core/video-label';

/**
 * The timeline: upcoming launches (soonest first) and recent launches, with
 * provider filter chips, expandable mission descriptions, and briefing links.
 */
@Component({
  selector: 'app-launch-list',
  imports: [RouterLink],
  templateUrl: './launch-list.html',
  styleUrl: './launch-list.css',
})
export class LaunchList {
  private readonly api = inject(ApiService);

  readonly upcoming = signal<Launch[] | null>(null);
  readonly previous = signal<Launch[] | null>(null);
  readonly fetchedAt = signal<string | null>(null);
  readonly stale = signal(false);
  readonly error = signal<string | null>(null);
  readonly expandedId = signal<string | null>(null);
  /** launchId → rendered briefing-summary HTML, fetched lazily on expand. */
  readonly summaries = signal<ReadonlyMap<string, string>>(new Map());
  /** Selected provider names; empty set = show all. */
  readonly active = signal<ReadonlySet<string>>(new Set());
  /** Selected rocket name; '' = all rockets. */
  readonly rocketFilter = signal('');
  /** Free-text search across name, mission, provider, rocket, pad, crew. */
  readonly query = signal('');
  /** Sort order for the history section. */
  readonly sortOrder = signal<'newest' | 'oldest'>('newest');

  /** Chip list: the configured provider labels present in the loaded data
   *  (a NASA mission flown on a Falcon 9 carries both SpaceX and NASA). */
  readonly providerNames = computed(() => {
    const names = new Set<string>();
    for (const l of [...(this.upcoming() ?? []), ...(this.previous() ?? [])]) {
      for (const label of l.matchedProviders) names.add(label);
    }
    return [...names].sort();
  });

  /** Rocket dropdown options: every rocket present in the loaded data. */
  readonly rocketNames = computed(() => {
    const names = new Set<string>();
    for (const l of [...(this.upcoming() ?? []), ...(this.previous() ?? [])]) {
      names.add(l.rocket);
    }
    return [...names].sort();
  });

  readonly filteredUpcoming = computed(() => this.filter(this.upcoming()));
  readonly filteredPrevious = computed(() => {
    const list = this.filter(this.previous());
    // The API sends history newest-first; flip for oldest-first reading.
    return this.sortOrder() === 'oldest' ? [...list].reverse() : list;
  });

  constructor() {
    this.api.upcoming().subscribe({
      next: (r) => {
        this.upcoming.set(r.launches);
        this.fetchedAt.set(r.fetchedAt);
        if (r.stale) this.stale.set(true);
      },
      error: (err) => this.error.set(err?.error?.error ?? 'Could not load upcoming launches'),
    });
    this.api.previous().subscribe({
      next: (r) => {
        this.previous.set(r.launches);
        if (r.stale) this.stale.set(true);
      },
      error: (err) => this.error.set(err?.error?.error ?? 'Could not load past launches'),
    });
  }

  private filter(list: Launch[] | null): Launch[] {
    if (!list) return [];
    const active = this.active();
    const rocket = this.rocketFilter();
    const q = this.query().trim().toLowerCase();
    return list.filter(
      (l) =>
        (active.size === 0 || l.matchedProviders.some((label) => active.has(label))) &&
        (rocket === '' || l.rocket === rocket) &&
        (q === '' || this.matchesQuery(l, q)),
    );
  }

  /** True if the free-text query hits any searchable field of a launch. */
  private matchesQuery(l: Launch, q: string): boolean {
    const haystack = [
      l.name,
      l.rocket,
      l.provider.name,
      l.provider.abbrev,
      l.pad.name,
      l.pad.location,
      l.mission?.name ?? '',
      l.mission?.description ?? '',
      l.mission?.orbit ?? '',
      ...l.crew.map((c) => c.name),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  }

  jumpTo(id: string): void {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  setRocket(name: string): void {
    this.rocketFilter.set(name);
  }

  setQuery(v: string): void {
    this.query.set(v);
  }

  setSort(order: string): void {
    this.sortOrder.set(order === 'oldest' ? 'oldest' : 'newest');
  }

  toggleProvider(name: string): void {
    const next = new Set(this.active());
    if (next.has(name)) next.delete(name);
    else next.add(name);
    this.active.set(next);
  }

  showAll(): void {
    this.active.set(new Set());
  }

  toggleExpand(l: Launch): void {
    const next = this.expandedId() === l.id ? null : l.id;
    this.expandedId.set(next);
    // Lazily pull the researched briefing so the expanded row leads with what
    // the mission IS, not the terse Launch Library blurb.
    if (next && l.briefingSlug && !this.summaries().has(l.id)) {
      this.api.getBriefing(l.briefingSlug).subscribe({
        next: (b) => {
          const map = new Map(this.summaries());
          map.set(l.id, renderMarkdown(briefingSummary(b.body)));
          this.summaries.set(map);
        },
        error: () => {}, // briefing vanished between calls — LL2 text still shows
      });
    }
  }

  summaryHtml(id: string): string {
    return this.summaries().get(id) ?? '';
  }

  videoLabel(v: LaunchVideo): string {
    return videoLabel(v);
  }

  crewNames(l: Launch): string {
    return l.crew.map((c) => c.name).join(', ');
  }

  /** CSS class bucket for a provider badge color. */
  providerClass(label: string): string {
    const n = label.toLowerCase();
    if (n.includes('spacex')) return 'spacex';
    if (n.includes('blue origin')) return 'blue';
    if (n.includes('nasa') || n.includes('national aeronautics')) return 'nasa';
    return 'other';
  }

  statusClass(l: Launch): string {
    const a = l.status.abbrev.toLowerCase();
    if (a === 'success' || a === 'go') return 'good';
    if (a === 'failure' || a === 'partial failure') return 'bad';
    return 'neutral';
  }

  /** "TBD" / "NET Aug 2026" / "Jul 20 · 9:00 AM" depending on precision. */
  when(l: Launch): string {
    if (!l.net) return 'TBD';
    const d = new Date(l.net);
    if (Number.isNaN(d.getTime())) return 'TBD';
    const p = l.netPrecision;
    if (p === 'Month' || p === 'Quarter' || p === 'Half' || p === 'Year' || p === 'Decade') {
      return `NET ${new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(d)}`;
    }
    if (p === 'Day' || p === 'Week') {
      return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
    }
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  }

  fetchedAtLabel(): string {
    const at = this.fetchedAt();
    if (!at) return '';
    const d = new Date(at);
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(d);
  }
}
