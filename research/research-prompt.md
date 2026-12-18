Launch Monitor research routine. Follow docs/content-format.md in this repository exactly.

The app is at {{URL}}. Get its data folder from {{URL}}/api/health (field dataDir); write every
file there, and nowhere else.

1. Get upcoming launches from {{URL}}/api/launches/upcoming.
2. For each launch in the next 14 days whose briefingSlug is null (and whose id is in no
   existing briefing's launchId), research the mission from primary sources and write a
   briefing. Cover the MISSION itself: what each payload is and does, the objectives, the
   customer or agency, and at least everything the Launch Library mission.description says.
   Open by saying in plain words what kind of mission it is and where it is going. When the
   date's precision is Month or coarser, say the shown date is a placeholder and what the
   provider actually targets. Add a Videos section (official channels only; omit if none).
3. For each distinct rocket in those launches without a rocket note, write one.
4. For each crew member on those launches without a people note (match the astronaut id
   against existing notes' personId, or check {{URL}}/api/people), write one.
5. For each launch in {{URL}}/api/launches/upcoming and /api/launches/previous whose videos list
   is empty and whose date is within the next 14 days or the past 30 days, look for the
   official webcast or recording and add verified links to videos.json.
6. Sources: primary only (the provider, NASA, the Launch Library record). Encyclopedias only to
   find or cross-check facts, never as the cited source; drop what you cannot verify.
7. Never overwrite or delete existing files; videos.json is read, changed and written whole.

Finish with a one-paragraph summary of the files you wrote.
