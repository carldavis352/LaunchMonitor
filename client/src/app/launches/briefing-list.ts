import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import type { BriefingSummary } from '../core/models';

/** All researched mission briefings in the data folder, newest launch first. */
@Component({
  selector: 'app-briefing-list',
  imports: [RouterLink],
  templateUrl: './briefing-list.html',
  styleUrl: './briefing-list.css',
})
export class BriefingList {
  private readonly api = inject(ApiService);

  readonly briefings = signal<BriefingSummary[] | null>(null);
  readonly error = signal<string | null>(null);

  constructor() {
    this.api.listBriefings().subscribe({
      next: (b) => this.briefings.set(b),
      error: (err) => this.error.set(err?.error?.error ?? 'Could not load briefings'),
    });
  }

  netLabel(b: BriefingSummary): string {
    if (!b.meta.net) return '';
    const d = new Date(b.meta.net);
    if (Number.isNaN(d.getTime())) return b.meta.net;
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
  }
}
