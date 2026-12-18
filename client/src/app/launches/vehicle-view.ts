import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AskAi } from '../core/ask-ai';
import { ApiService } from '../core/api.service';
import { renderMarkdown } from '../core/markdown';
import type { Vehicle, VehicleNote } from '../core/models';

/**
 * A rocket's profile: live specs and reliability stats from Launch Library,
 * plus the researched "how it works" research note from the data folder when one
 * exists.
 */
@Component({
  selector: 'app-vehicle-view',
  imports: [RouterLink, AskAi],
  templateUrl: './vehicle-view.html',
  styleUrl: './vehicle-view.css',
})
export class VehicleView {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);

  readonly vehicle = signal<Vehicle | null>(null);
  readonly note = signal<VehicleNote | null>(null);
  readonly error = signal<string | null>(null);

  readonly noteHtml = computed(() => renderMarkdown(this.note()?.body));

  /** The "Ask an AI about this rocket" question. */
  readonly aiPrompt = computed(() => {
    const v = this.vehicle();
    if (!v) return '';
    const maker = v.manufacturer ? ` by ${v.manufacturer}` : '';
    return (
      `Explain how the ${v.fullName} rocket${maker} works: its stages, engines, ` +
      `propellants, reuse approach (if any), payload capability, notable missions, ` +
      `and how it compares to other rockets in its class.`
    );
  });

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const id = Number(params.get('id'));
      this.vehicle.set(null);
      this.note.set(null);
      this.api.getVehicle(id).subscribe({
        next: (v) => {
          this.vehicle.set(v);
          if (v.noteSlug) {
            this.api.getVehicleNote(v.noteSlug).subscribe({
              next: (n) => this.note.set(n),
              error: () => this.note.set(null),
            });
          }
        },
        error: (err) => this.error.set(err?.error?.error ?? 'Could not load this vehicle'),
      });
    });
  }

  /** Spec rows: label + formatted value, nulls omitted. */
  specs(): Array<{ label: string; value: string }> {
    const v = this.vehicle();
    if (!v) return [];
    const fmt = new Intl.NumberFormat('en-US');
    const rows: Array<{ label: string; value: string | null }> = [
      { label: 'Manufacturer', value: v.manufacturer },
      { label: 'Height', value: v.lengthM !== null ? `${v.lengthM} m` : null },
      { label: 'Diameter', value: v.diameterM !== null ? `${v.diameterM} m` : null },
      { label: 'Launch mass', value: v.launchMassT !== null ? `${fmt.format(v.launchMassT)} t` : null },
      { label: 'Liftoff thrust', value: v.thrustKn !== null ? `${fmt.format(v.thrustKn)} kN` : null },
      { label: 'Payload to LEO', value: v.leoCapacityKg !== null ? `${fmt.format(v.leoCapacityKg)} kg` : null },
      { label: 'Payload to GTO', value: v.gtoCapacityKg !== null ? `${fmt.format(v.gtoCapacityKg)} kg` : null },
      {
        label: 'Stages',
        value:
          v.maxStage !== null
            ? v.minStage !== null && v.minStage !== v.maxStage
              ? `${v.minStage}–${v.maxStage}`
              : `${v.maxStage}`
            : null,
      },
      { label: 'Launch cost', value: v.launchCostUsd !== null ? `$${fmt.format(v.launchCostUsd)}` : null },
      { label: 'Maiden flight', value: v.maidenFlight },
      { label: 'Reusable', value: v.reusable === null ? null : v.reusable ? 'Yes' : 'No' },
    ];
    return rows.filter((r): r is { label: string; value: string } => r.value !== null);
  }

  /** Grokipedia link derived from the Wikipedia URL's article title. */
  grokipediaUrl(): string | null {
    const wiki = this.vehicle()?.wikiUrl;
    if (!wiki) return null;
    const m = /\/wiki\/([^#?]+)/.exec(wiki);
    return m ? `https://grokipedia.com/page/${m[1]}` : null;
  }

  successRate(): string | null {
    const v = this.vehicle();
    if (!v || v.totalLaunches === null || v.successfulLaunches === null || v.totalLaunches === 0) {
      return null;
    }
    return `${((v.successfulLaunches / v.totalLaunches) * 100).toFixed(1)}%`;
  }
}
