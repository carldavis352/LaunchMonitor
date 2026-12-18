import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  Briefing,
  BriefingSummary,
  LaunchDetailResult,
  LaunchListResult,
  PeopleResult,
  PersonDetail,
  RocketsResult,
  StatusInfo,
  Vehicle,
  VehicleNote,
} from './models';

/**
 * Thin typed wrapper over the Launch Monitor API. Same-origin in prod
 * (Express serves the app); proxied to :8791 in dev (npm run dev).
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api';

  upcoming(): Observable<LaunchListResult> {
    return this.http.get<LaunchListResult>(`${this.base}/launches/upcoming`);
  }

  previous(): Observable<LaunchListResult> {
    return this.http.get<LaunchListResult>(`${this.base}/launches/previous`);
  }

  getLaunch(id: string): Observable<LaunchDetailResult> {
    return this.http.get<LaunchDetailResult>(`${this.base}/launches/${id}`);
  }

  listBriefings(): Observable<BriefingSummary[]> {
    return this.http.get<BriefingSummary[]>(`${this.base}/briefings`);
  }

  getBriefing(slug: string): Observable<Briefing> {
    return this.http.get<Briefing>(`${this.base}/briefings/${slug}`);
  }

  listRockets(): Observable<RocketsResult> {
    return this.http.get<RocketsResult>(`${this.base}/vehicles`);
  }

  getVehicle(id: number): Observable<Vehicle> {
    return this.http.get<Vehicle>(`${this.base}/vehicles/${id}`);
  }

  people(): Observable<PeopleResult> {
    return this.http.get<PeopleResult>(`${this.base}/people`);
  }

  getPerson(key: string): Observable<PersonDetail> {
    return this.http.get<PersonDetail>(`${this.base}/people/${key}`);
  }

  getVehicleNote(slug: string): Observable<VehicleNote> {
    return this.http.get<VehicleNote>(`${this.base}/vehicle-notes/${slug}`);
  }

  status(): Observable<StatusInfo> {
    return this.http.get<StatusInfo>(`${this.base}/status`);
  }

  sendTestEmail(): Observable<{ sent: boolean }> {
    return this.http.post<{ sent: boolean }>(`${this.base}/notifications/test`, {});
  }
}
