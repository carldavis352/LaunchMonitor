# Briefings, notes and other files in the data folder

Launch Monitor shows live data from Launch Library 2, and beside it whatever is in your **data
folder**: mission briefings, rocket notes, people notes, extra video links and "verify" flags.
**The file format is the interface.** You, or an AI agent, write a file, and the app shows it on
the next page load: no restart, no import.

Find the data folder in the settings ([configuration.md](configuration.md)), or ask the server:

```sh
curl http://127.0.0.1:8790/api/health      # → { "ok": true, "version": "…", "dataDir": "…" }
```

```text
<data folder>/
  briefings/<slug>.md          one per launch
  vehicles/<slug>.md           one per rocket
  people/<slug>.md             one per person
  people/astronauts.json       the astronaut archive (written by the app; never edit)
  history/launches.json        the past-launch archive (written by the app; never edit)
  notification-state.json      which alerts were sent (written by the app)
  videos.json                  extra video links, by launch id
  verify-flags.json            "a person should check this" notes
```

Rules for every file:

- **Slugs** are lowercase `a-z`, `0-9` and dashes, made from the name (`-2` on a collision).
- **Never overwrite** an existing briefing or note unless asked. JSON files are read, changed and
  written back whole, keeping every entry you didn't add.
- **Frontmatter** is a block of `key: value` lines between two `---` lines at the very top. Only
  that first block is read; a `---` further down is a horizontal rule.
- **Every factual claim carries an inline source link.** Prefer primary sources: the provider's
  own site, NASA, the Launch Library record. Encyclopedias (Wikipedia and the like) are for
  finding and cross-checking facts only, never the cited source; if a claim can't be verified
  beyond an encyclopedia, leave it out.
- These are research files. Keep personal notes out of them.

## Mission briefings (`briefings/<slug>.md`)

![A briefing shown on its launch page](images/launch.png)

A briefing attaches to a launch by its Launch Library id (`launchId`), which you can find in
`GET /api/launches/upcoming` (or `/previous`), field `id`, or on the launch's page in the app.
Skip any launch whose id is already in an existing briefing.

```markdown
---
launchId: 0f6b1e5c-0000-4000-8000-000000000000
launch: Falcon 9 | Example Mission
provider: SpaceX
net: 2026-07-20T14:00:00Z
retrieved: 2026-07-17
---

# Example Mission

One-paragraph summary that opens by saying, in plain words, what kind of mission this is and
where it is going ("This is a Moon-landing mission…").

## Mission
What the flight is FOR: each payload (what it is, what it does once deployed, who it is for),
the objectives, the customer or agency, what the spacecraft does on its own after separation.
Then the logistics: vehicle, pad, window.

## Why it matters
Program context and backstory: predecessors, earlier failures, what this flight proves. When the
date is only known to the month or coarser (`netPrecision` Month, Quarter…), say the shown date
is a placeholder and what the provider is actually aiming for.

## Videos
- [Official webcast](https://example.com/…) — the provider's stream for this launch.

## Sources
- [Launch Library 2 — launch record](https://ll.thespacedevs.com/2.3.0/launches/<id>/)
- [Provider's mission page](https://example.com/…)
```

- `launchId` is required: without it the briefing won't attach to a launch.
- A briefing is about the **mission**, not the rocket: rocket internals go in the vehicle note.
  It covers at least everything the Launch Library `mission.description` mentions.
- The summary (the text between the title and the first `##`) is also put into alert emails.
- Videos: the Launch Library `vid_urls` first, then the provider's official stream and any
  provider or NASA video about the mission. Official or reputable channels only; leave the
  section out if there is nothing trustworthy.

## Rocket notes (`vehicles/<slug>.md`)

Shown on the rocket's page under the live specs. "How it works": stages, engines, propellants,
reuse, what to compare it with.

```markdown
---
vehicleId: 164
vehicle: Falcon 9 Block 5
retrieved: 2026-07-17
---

# Falcon 9 Block 5
…
```

`vehicleId` (required) is the Launch Library launcher-configuration id: the number in the rocket
page's address (`/vehicles/164`), or `vehicleId` in the launch lists.

## People notes (`people/<slug>.md`)

Shown on the person's page. Astronauts, and anyone else in the history: flight directors,
engineers, founders, scientists.

```markdown
---
personId: 4
person: Kit Harlow
role: Flight Director
image: https://example.com/portrait.jpg
retrieved: 2026-07-17
---

# Kit Harlow
Who they are and what they did, every claim with its source.
```

- `personId` is the Launch Library astronaut id (from `GET /api/people`, field `id`). **Leave it
  out** for someone who never flew: the note then appears as its own entry in the People list.
- `role` drives the People tabs. Use consistent labels: `Flight Director`, `Engineer`,
  `Program Manager`, `Mathematician & Programmer`, `Administrator`, `Scientist`, `Executive`.
- `image` is optional: a portrait whose licence allows it (public domain, or Creative Commons).

## Extra videos (`videos.json`)

For a launch Launch Library lists no video for: a map from the launch id to a list of links,
shown after Launch Library's own.

```json
{
  "0f6b1e5c-0000-4000-8000-000000000000": [
    { "title": "Launch webcast", "url": "https://www.youtube.com/watch?v=…", "source": "youtube.com" }
  ]
}
```

Official or reputable channels only, and only after checking the video is of **that** launch
(mission name and date both match).

## Verify flags (`verify-flags.json`)

When a fact is genuinely contested (primary sources disagree, a spec isn't final), leave a
one-line flag instead of guessing; the app shows "⚠ Verify" on that page. Keys are
`briefing:<slug>`, `vehicle:<id>` or `person:<id-or-slug>`. Keep them rare, and remove one once a
person has checked it.

```json
{ "vehicle:164": "Sources give two different payload masses to LEO; confirm which applies." }
```
