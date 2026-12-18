# Security

## Reporting a problem

Please report security problems privately through GitHub: **Security → Report a vulnerability**
on this repository. Don't open a public issue. You'll get an answer within a week.

## What Launch Monitor is designed to do

- It listens on `127.0.0.1` by default. It has no sign-in, so it must only ever be reachable from
  your own computer or your own Tailscale network (the `"tailscale"` bind). Don't expose it on a
  LAN or the internet.
- Your email password (a Gmail app password) lives in a `.env` file beside your settings. It is
  never logged, never sent to the browser, and never written anywhere else.
- Briefings and notes are Markdown files you or an AI agent write. The web app sanitises the HTML
  it renders from them (DOMPurify).
- The Windows installer installs for your account only and needs no administrator. It bundles a
  Node.js whose SHA-256 is pinned in `installer/node.json`, checked before it is used.
- Releases carry `SHA256SUMS` and GitHub build attestations (`gh attestation verify <file> --repo carldavis352/LaunchMonitor`).
