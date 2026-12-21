/** Mirrors of the server shapes (server/src). */

export interface Launch {
  id: string;
  name: string;
  net: string;
  netPrecision: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  status: { name: string; abbrev: string };
  provider: { name: string; abbrev: string; type: string };
  rocket: string;
  vehicleId: number | null;
  agencies: { name: string; abbrev: string }[];
  matchedProviders: string[];
  mission: { name: string; description: string; type: string; orbit: string } | null;
  pad: { name: string; location: string };
  image: string | null;
  webcastUrl: string | null;
  videos: LaunchVideo[];
  crew: CrewMember[];
  briefingSlug: string | null;
}

export interface LaunchVideo {
  title: string;
  url: string;
  source: string;
}

export interface CrewMember {
  name: string;
  role: string;
  astronautId: number | null;
  agency: string;
}

export interface Astronaut {
  id: number;
  name: string;
  agency: { name: string; abbrev: string };
  status: string;
  nationality: string[];
  dateOfBirth: string | null;
  dateOfDeath: string | null;
  firstFlight: string | null;
  lastFlight: string | null;
  flightsCount: number | null;
  spacewalksCount: number | null;
  timeInSpace: string | null;
  bio: string | null;
  image: string | null;
  wiki: string | null;
  inSpace: boolean;
  noteSlug: string | null;
}

export interface PersonNoteMeta {
  personId: string | null;
  person: string | null;
  role: string | null;
  image: string | null;
  retrieved: string | null;
}

export interface PersonNoteSummary {
  slug: string;
  title: string;
  meta: PersonNoteMeta;
}

export interface PersonNote extends PersonNoteSummary {
  body: string;
}

export interface PeopleResult {
  astronauts: Astronaut[];
  extras: PersonNoteSummary[];
  fetchedAt: string;
  stale: boolean;
}

export interface PersonDetail {
  astronaut: Astronaut | null;
  note: PersonNote | null;
}

export interface RocketSummary {
  vehicleId: number;
  rocket: string;
  launches: number;
  upcoming: number;
  lastNet: string;
  noteSlug: string | null;
}

export interface RocketsResult {
  rockets: RocketSummary[];
  stale: boolean;
}

export interface LaunchListResult {
  launches: Launch[];
  fetchedAt: string;
  stale: boolean;
}

export interface LaunchDetailResult {
  launch: Launch;
  fetchedAt: string;
  stale: boolean;
}

export interface BriefingMeta {
  launchId: string | null;
  launch: string | null;
  provider: string | null;
  net: string | null;
  retrieved: string | null;
}

export interface BriefingSummary {
  slug: string;
  title: string;
  meta: BriefingMeta;
}

export interface Briefing extends BriefingSummary {
  body: string;
  verifyFlag?: string | null;
}

export interface Vehicle {
  id: number;
  name: string;
  fullName: string;
  variant: string | null;
  description: string | null;
  manufacturer: string | null;
  reusable: boolean | null;
  active: boolean | null;
  lengthM: number | null;
  diameterM: number | null;
  launchMassT: number | null;
  thrustKn: number | null;
  leoCapacityKg: number | null;
  gtoCapacityKg: number | null;
  minStage: number | null;
  maxStage: number | null;
  launchCostUsd: number | null;
  maidenFlight: string | null;
  totalLaunches: number | null;
  successfulLaunches: number | null;
  failedLaunches: number | null;
  consecutiveSuccesses: number | null;
  attemptedLandings: number | null;
  successfulLandings: number | null;
  image: string | null;
  infoUrl: string | null;
  wikiUrl: string | null;
  noteSlug: string | null;
  /** One-line human-verify note when a fact here is contested/unsettled. */
  verifyFlag: string | null;
}

export interface VehicleNoteMeta {
  vehicleId: string | null;
  vehicle: string | null;
  retrieved: string | null;
}

export interface VehicleNote {
  slug: string;
  title: string;
  meta: VehicleNoteMeta;
  body: string;
}

export interface SentNotification {
  launchId: string;
  name: string;
  /** Lead-time tier, or null for a new-launch / date-set alert. */
  tierHours: number | null;
  /** Absent for tier alerts. */
  kind?: 'new' | 'date-set';
  sentAt: string;
}

export interface StatusInfo {
  providers: string[];
  /** Whether alerts can go out: email, or a Home Assistant webhook, is set up. */
  emailConfigured: boolean;
  notifications: {
    enabled: boolean;
    leadTimesHours: number[];
    checkIntervalMinutes: number;
    lastCheckAt: string | null;
    lastError: string | null;
    recentSends: SentNotification[];
  };
}
