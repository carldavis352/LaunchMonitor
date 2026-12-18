import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import type { RocketSummary } from '../core/models';

/** The rockets library: every vehicle seen across the feeds, most-flown first. */
@Component({
  selector: 'app-rocket-list',
  imports: [RouterLink],
  templateUrl: './rocket-list.html',
  styleUrl: './rocket-list.css',
})
export class RocketList {
  private readonly api = inject(ApiService);

  readonly rockets = signal<RocketSummary[] | null>(null);
  readonly error = signal<string | null>(null);
  readonly search = signal('');

  readonly filtered = computed(() => {
    const list = this.rockets() ?? [];
    const q = this.search().trim().toLowerCase();
    if (q === '') return list;
    return list.filter((r) => r.rocket.toLowerCase().includes(q));
  });

  constructor() {
    this.api.listRockets().subscribe({
      next: (r) => this.rockets.set(r.rockets),
      error: (err) => this.error.set(err?.error?.error ?? 'Could not load rockets'),
    });
  }

  setSearch(v: string): void {
    this.search.set(v);
  }

  lastLabel(r: RocketSummary): string {
    if (!r.lastNet) return '';
    const d = new Date(r.lastNet);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
  }
}
