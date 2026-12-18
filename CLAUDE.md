# CLAUDE.md

@AGENTS.md

## Claude Code specifics

- `CLAUDE.local.md` (gitignored) may hold private context and the personal-data denylist. Use it;
  never repeat it in tracked files, commits or pull requests.
- Commit trailer: `Co-Authored-By: Claude <model> <noreply@anthropic.com>` only, without session
  links. The `commit-msg` hook refuses `Claude-Session:` lines.
- Pull request bodies: no session links either. Check one with
  `node scripts/check-private.ts --stdin`.
- Writing briefings or notes into a data folder: follow [docs/content-format.md](docs/content-format.md).
