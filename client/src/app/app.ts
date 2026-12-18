import { Component, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService } from './core/api.service';
import { ThemeService } from './core/theme.service';
import type { StatusInfo } from './core/models';

/**
 * Shell: brand, Timeline/Briefings nav, the email-alerts indicator (fed by
 * /api/status) and the theme toggle.
 */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly theme = inject(ThemeService);
  private readonly api = inject(ApiService);

  readonly status = signal<StatusInfo | null>(null);

  constructor() {
    this.api.status().subscribe({
      next: (s) => this.status.set(s),
      error: () => this.status.set(null), // server unreachable — hide the indicator
    });
  }

  alertsOn(): boolean {
    const s = this.status();
    return Boolean(s && s.emailConfigured && s.notifications.enabled);
  }

  alertsLabel(): string {
    const s = this.status();
    if (!s) return '';
    if (!this.alertsOn()) return '✉ alerts off';
    const tiers = s.notifications.leadTimesHours.map((h) => `${h}h`).join(' + ');
    return `✉ alerts on · ${tiers}`;
  }
}
