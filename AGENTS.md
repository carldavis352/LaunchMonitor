# AGENTS.md

Instructions for any AI agent working in this repository. People: see `CONTRIBUTING.md`.

## What this is

Launch Monitor tracks upcoming and past rocket launches from [Launch Library 2](https://thespacedevs.com/llapi)
for the providers you choose (by default SpaceX, Blue Origin and NASA), emails you before each
launch, and shows researched mission briefings, rocket notes and people notes next to the live data.

- `server/` (Node, Express, TypeScript): the API, the email alert loop, and the readers for the
  data folder. Tests with vitest and supertest.
- `client/` (Angular): the web app. The server serves the built app from one process.
- `installer/` and `scripts/build-installer.ts`: the Windows installer (Inno Setup, bundled
  Node.js, a small tray program).
- `deploy/`: run it as a service from a source checkout (systemd on Linux, a Windows service).
- `Dockerfile`, `compose.yaml`: the Docker image, published to ghcr.io with each release.
- `research/`: optional prompts and scripts for an AI agent to write briefings and notes.

## Commands

```sh
npm install            # also turns on the git hooks in .githooks
npm run build
npm run typecheck
npm test               # no network, no real email
npm run dev            # dev server on port 8791 with data in data/dev
npm run check:private  # personal-data check (see below)
```

Root scripts in `scripts/` and `test/` run directly in Node 24+ (type stripping): erasable
TypeScript only, imports with the `.ts` extension.

## Never touch a live copy

Use port **8791** and the settings and data in `data/dev` (`npm run dev` does). The product's
port is 8790, and the user may be running it. Never read, test with or write to the user's own
data folder, `.env` or email account. Never install, stop or restart services on the user's
machines unless asked.

## Privacy (hard rule)

This repository is public. Nothing personal may appear in tracked files, file names, commit
messages, branch names, pull requests, issues or release notes: no IP addresses, host or device
names, people's names, company or private project names, email addresses, local paths, secrets or
tokens.

- Tests, examples and screenshots use invented values (`Kit Harlow`, `you@example.com`,
  `100.64.0.10`, `C:\Users\you\…`).
- Private context lives in gitignored files (`CLAUDE.local.md`, `AGENTS.local.md`). Read them if
  present; never copy from them.
- Settings and credentials are never committed. Each has a committed example
  (`config.example.json`, `.env.example`) with placeholders only.
- Run `npm run check:private` before every commit (the pre-commit hook does), and
  `node scripts/check-private.ts --stdin < body.md` on a pull request body.

## Rules for the code

- **The data folder is the user's.** Briefings and notes are plain Markdown files with a small
  frontmatter block; the archives are JSON. Every request re-reads them: no database, no cache of
  that content. Writes are atomic (`server/src/platform/atomicWrite.ts`), and every path goes
  through `server/src/platform/pathSafety.ts`.
- The only cache is the short-lived in-memory one of Launch Library responses (the free tier
  allows about 15 requests an hour). Past launches and astronauts also accumulate in archives in
  the data folder, which are served when the API is unreachable.
- Email credentials are read from the environment (`.env`), never logged, never sent to the
  browser.
- It listens on `127.0.0.1` unless the user changes that. There is no sign-in, so beyond loopback
  it may only listen on a Tailscale address (the `"tailscale"` bind); never default to or document
  `0.0.0.0` or a LAN address. The one exception is inside the Docker image (the `"container"`
  bind, used only there), where the published port decides who reaches it: publish it on
  `127.0.0.1` or a Tailscale address only, never a bare port.
- Programs are started with argument lists, never a shell string.
- Keep files under about 400 lines where you can, and dependencies few. A new runtime dependency
  needs a reason in the pull request.
- Tests stub `fetch` and the mail transport: no network, no email.

## Commits

- Conventional commits; they decide version numbers and release notes, which are public. Write
  them for someone who hasn't seen the code.
- AI-written commits end with a `Co-Authored-By: … <noreply@…>` line, and nothing that links to a
  private conversation (the `commit-msg` hook refuses `Claude-Session:` lines).
- One branch and pull request per piece of work, with small focused commits inside it. Pull
  requests are rebase-merged, so those commits land on `master` as they are.
- Don't open a pull request per fix: fixes from a review, and small related fixes, go into the
  open pull request or one grouped pull request. Every merge to `master` can publish a release.
- `master` is protected: no direct pushes, every CI check must pass, and pull requests from
  anyone but the maintainer need the maintainer's approval. An agent merges only when the
  maintainer asks it to.
