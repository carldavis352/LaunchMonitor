import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import type { Astronaut, PersonNoteSummary } from '../core/models';

type AgencyFilter = 'all' | 'nasa' | 'spacex' | 'blue';

/**
 * The People section. A top-level ROLE selector switches between the astronaut
 * roster (Launch Library, default = the US line first-flight→today) and the
 * researched notes on the non-astronauts who made the missions succeed —
 * flight directors, engineers, mathematicians, administrators — grouped by
 * what they were.
 */
@Component({
  selector: 'app-people-list',
  imports: [RouterLink],
  templateUrl: './people-list.html',
  styleUrl: './people-list.css',
})
export class PeopleList {
  private readonly api = inject(ApiService);

  readonly astronauts = signal<Astronaut[] | null>(null);
  readonly extras = signal<PersonNoteSummary[]>([]);
  readonly error = signal<string | null>(null);
  readonly stale = signal(false);

  /** Top-level view: 'Astronauts' or one of the note roles. */
  readonly roleView = signal<string>('Astronauts');

  readonly agency = signal<AgencyFilter>('all');
  readonly usOnly = signal(true);
  readonly flownOnly = signal(true);
  readonly search = signal('');

  /** Role tabs: Astronauts first, then the distinct note roles (sorted). */
  readonly roles = computed(() => {
    const set = new Set<string>();
    for (const n of this.extras()) if (n.meta.role) set.add(n.meta.role);
    return ['Astronauts', ...[...set].sort()];
  });

  readonly showingAstronauts = computed(() => this.roleView() === 'Astronauts');

  /** Non-astronaut people for the selected role. */
  readonly peopleForRole = computed(() => {
    const role = this.roleView();
    if (role === 'Astronauts') return [];
    const q = this.search().trim().toLowerCase();
    return this.extras()
      .filter((n) => n.meta.role === role && (q === '' || n.title.toLowerCase().includes(q)))
      .sort((a, b) => a.title.localeCompare(b.title));
  });

  readonly filtered = computed(() => {
    const list = this.astronauts() ?? [];
    const agency = this.agency();
    const q = this.search().trim().toLowerCase();
    const filtered = list.filter((a) => {
      if (this.usOnly() && !a.nationality.some((n) => n.includes('United States'))) return false;
      if (this.flownOnly() && !a.firstFlight) return false;
      if (agency !== 'all' && this.agencyClass(a) !== agency) return false;
      if (q !== '' && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return filtered.sort((a, b) =>
      (a.firstFlight ?? '9999').localeCompare(b.firstFlight ?? '9999'),
    );
  });

  constructor() {
    this.api.people().subscribe({
      next: (r) => {
        this.astronauts.set(r.astronauts);
        this.extras.set(r.extras);
        this.stale.set(r.stale);
      },
      error: (err) => this.error.set(err?.error?.error ?? 'Could not load people'),
    });
  }

  setRoleView(role: string): void {
    this.roleView.set(role);
    this.search.set('');
  }

  roleCount(role: string): number {
    if (role === 'Astronauts') return -1; // don't show a count (it's ~400+)
    return this.extras().filter((n) => n.meta.role === role).length;
  }

  agencyClass(a: Astronaut): AgencyFilter {
    const n = a.agency.name.toLowerCase();
    if (n.includes('spacex')) return 'spacex';
    if (n.includes('blue origin')) return 'blue';
    if (n.includes('national aeronautics')) return 'nasa';
    return 'all';
  }

  agencyLabel(a: Astronaut): string {
    return a.agency.abbrev || a.agency.name;
  }

  setAgency(v: AgencyFilter): void {
    this.agency.set(this.agency() === v ? 'all' : v);
  }

  setSearch(v: string): void {
    this.search.set(v);
  }

  year(iso: string | null): string {
    return iso ? iso.substring(0, 4) : '';
  }

  flightSpan(a: Astronaut): string {
    if (!a.firstFlight) return 'not yet flown';
    const first = this.year(a.firstFlight);
    const last = this.year(a.lastFlight);
    return first === last || !last ? first : `${first}–${last}`;
  }
}
