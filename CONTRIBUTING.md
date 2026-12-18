# Contributing

Thanks for helping. A few rules keep this public repository safe and the releases readable.

## Set up

```sh
git clone https://github.com/carldavis352/LaunchMonitor.git
cd LaunchMonitor
npm install          # also points git at the hooks in .githooks
npm run build
npm test
npm run dev          # http://127.0.0.1:8791, data in data/dev
```

Node.js 24 or newer is needed.

## Keep personal details out

Everything here is public, including commit messages and pull requests. The hooks run
`scripts/check-private.ts`, which refuses home-folder paths, private network addresses, tailnet
names and email addresses. You can add your own words (your name, your computer's name) to a
personal denylist that is never committed: create `CLAUDE.local.md` (it is gitignored) with

```markdown
<!-- denylist:start -->
my-computer-name
my real name
<!-- denylist:end -->
```

Commit with GitHub's noreply address (`git config user.email "<id>+<you>@users.noreply.github.com"`);
the pre-commit hook refuses any other unless you opt in with `git config launchmonitor.allowEmail true`.

## Commits and pull requests

- Conventional commits (`feat: …`, `fix: …`, `docs: …`): they make the version number and the
  release notes.
- One pull request per piece of work, with small commits inside it, each one change a reader can
  follow. Pull requests are rebase-merged.
- Every CI check must pass, and the maintainer reviews every pull request from other accounts.
- Update the documentation in `docs/` when you change something people can see.
