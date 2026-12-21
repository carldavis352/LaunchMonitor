# Releasing

Releases are automatic. Every merge to `master` runs [release.yml](../.github/workflows/release.yml):

1. the tests, on Linux and Windows;
2. [semantic-release](https://semantic-release.gitbook.io) reads the conventional commits since
   the last tag and decides the version: `fix:` and `perf:` make a patch release, `feat:` a minor
   one, and a `!` or `BREAKING CHANGE:` a major one. `docs:`, `ci:`, `chore:`, `test:` and the
   like make none on their own;
3. if there is a version, the Windows installer is built, installed and started once on a
   Windows machine, and the Linux archive is built;
4. `SHA256SUMS` and GitHub build attestations are made for the files, the tag `v<version>` is
   pushed, and the GitHub release is published with notes made from the commits;
5. the Docker image is built for `linux/amd64` and `linux/arm64` and pushed to
   `ghcr.io/<owner>/launch-monitor` with the tags `<version>`, `<major>.<minor>`, `<major>` and
   `latest`, with a build attestation.

The first time an image is pushed, GitHub makes the package private. Make it public once, in the
package's settings (Packages → launch-monitor → Package settings → Change visibility), so people
can pull it without signing in.

Nothing is committed to `master`: a release's version is its tag, stamped into the files when
they are built. The repository's `package.json` stays at `0.0.0-development`.

## Before merging

- Commit messages are the release notes: write them for someone who uses the app.
- Group related work in one pull request; every merge can publish a release.

## When a release fails

Run the **Release** workflow by hand on `master` (Actions → Release → Run workflow), or re-run
the failed jobs. To try the installer without releasing, run the **Windows installer** workflow
by hand; it uploads the installer as a workflow artifact.

## Pinned tools

- Node.js bundled in the installer: [installer/node.json](../installer/node.json) (version, URL
  and SHA-256 from nodejs.org's `SHASUMS256.txt`; change all three together).
- Inno Setup: [.github/actions/build-installer/action.yml](../.github/actions/build-installer/action.yml).
- semantic-release and its plugins: [.github/release-tools](../.github/release-tools), installed
  with `npm ci` from its lockfile.
- Every GitHub Action is pinned to a commit SHA.
