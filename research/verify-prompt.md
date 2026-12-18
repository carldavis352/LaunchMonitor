Launch Monitor verification pass. Follow docs/content-format.md in this repository.

The app is at {{URL}}. Get its data folder from {{URL}}/api/health (field dataDir). Check the
briefings/, vehicles/ and people/ notes there{{SCOPE}}, and videos.json.

For every factual claim:
1. Fetch the cited source and confirm it supports the claim as written.
2. For dates, masses, thrust figures, engine names and counts, payloads and outcomes, also
   check at least one independent primary source (the provider, NASA, the Launch Library
   record). Encyclopedias may cross-check, never be the cited source of a fix.
3. For every video link, confirm it is of that exact launch (mission name AND date).

Fix wrong facts, dead links and mismatched videos in place, keeping each file's structure and
style. Remove a claim no primary source supports. Don't restructure files or delete whole files.

Where a fact is genuinely contested and you cannot settle it from primary sources, add a
one-line flag to verify-flags.json (read it, add, write it back whole) instead of guessing.

Finally write verification/report-<today, YYYY-MM-DD>.md in the data folder: files checked,
claims confirmed, each correction (before → after, with the source), each removal and why, dead
links, and anything left for a person to judge.
