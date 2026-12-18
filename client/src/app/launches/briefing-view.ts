import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { renderMarkdown } from '../core/markdown';
import type { Briefing } from '../core/models';

/** One researched briefing, rendered from its Markdown file. */
@Component({
  selector: 'app-briefing-view',
  imports: [RouterLink],
  templateUrl: './briefing-view.html',
  styleUrl: './briefing-view.css',
})
export class BriefingView {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);

  readonly briefing = signal<Briefing | null>(null);
  readonly error = signal<string | null>(null);

  readonly html = computed(() => renderMarkdown(this.briefing()?.body));

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const slug = params.get('slug') ?? '';
      this.api.getBriefing(slug).subscribe({
        next: (b) => this.briefing.set(b),
        error: (err) => this.error.set(err?.error?.error ?? 'Briefing not found'),
      });
    });
  }

  netLabel(): string {
    const net = this.briefing()?.meta.net;
    if (!net) return '';
    const d = new Date(net);
    if (Number.isNaN(d.getTime())) return net;
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  }
}
