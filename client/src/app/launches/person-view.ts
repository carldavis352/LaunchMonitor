import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AskAi } from '../core/ask-ai';
import { ApiService } from '../core/api.service';
import { renderMarkdown } from '../core/markdown';
import type { Astronaut, PersonNote } from '../core/models';

/** One person: LL2 astronaut record (when they flew) + the research note. */
@Component({
  selector: 'app-person-view',
  imports: [RouterLink, AskAi],
  templateUrl: './person-view.html',
  styleUrl: './person-view.css',
})
export class PersonView {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);

  readonly astronaut = signal<Astronaut | null>(null);
  readonly note = signal<PersonNote | null>(null);
  readonly error = signal<string | null>(null);
  readonly loaded = signal(false);

  readonly noteHtml = computed(() => renderMarkdown(this.note()?.body));

  /** The "Ask an AI about this person" question. */
  readonly aiPrompt = computed(() => {
    const a = this.astronaut();
    const name = a?.name ?? this.note()?.title;
    if (!name) return '';
    const agency = a?.agency.name ? ` of ${a.agency.name}` : '';
    return (
      `Tell me about ${name}${agency} and their role in US spaceflight history: ` +
      `their missions, what they accomplished, and why they matter.`
    );
  });

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const key = params.get('key') ?? '';
      this.astronaut.set(null);
      this.note.set(null);
      this.loaded.set(false);
      this.api.getPerson(key).subscribe({
        next: (r) => {
          this.astronaut.set(r.astronaut);
          this.note.set(r.note);
          this.loaded.set(true);
        },
        error: (err) => this.error.set(err?.error?.error ?? 'Person not found'),
      });
    });
  }

  date(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
  }

  /** "P185DT12H10M5S" → "185d 12h". */
  timeInSpace(a: Astronaut): string {
    const iso = a.timeInSpace;
    if (!iso) return '';
    const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?/.exec(iso);
    if (!m) return iso;
    const days = m[1] ? `${m[1]}d` : '';
    const hours = m[2] ? `${m[2]}h` : '';
    return [days, hours].filter(Boolean).join(' ') || '<1h';
  }

  agencyClass(a: Astronaut): string {
    const n = a.agency.name.toLowerCase();
    if (n.includes('spacex')) return 'spacex';
    if (n.includes('blue origin')) return 'blue';
    if (n.includes('national aeronautics')) return 'nasa';
    return 'other';
  }
}
