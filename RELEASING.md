# Releasing

Releases use [Release Please](https://github.com/googleapis/release-please) to manage version numbers and changelogs, and npm trusted publishing (GitHub Actions OIDC) to publish without long-lived npm tokens.

An already-published package needs one manual initial publish before trusted publishing can be configured. Every later release is handled by the workflow.

## Prerequisites

- A public GitHub repository with Actions enabled.
- An npm account with publish access to `opencode-web-providers`.
- Node.js 22.14 or newer with npm CLI 11.5.1 or newer (the workflow uses Node.js 24).
- Bun 1.4 or newer (the `prepublishOnly` script runs `bun run check`).

## Initial setup

### 1. Publish the initial version manually

npm only allows trusted publishers to be configured for packages that already exist. Publish the first version from a maintainer machine:

```sh
bun install --frozen-lockfile
npm login
npm publish --access public
```

`package.json` sets `publishConfig.access` to `public`, and `prepublishOnly` runs `bun run check` before upload. Local publishes do not include npm provenance attestations.

### 2. Create the baseline GitHub release

Tag the commit that matches the published version and create a GitHub release so Release Please knows where to start. The tag must match `version` in `package.json` and the entry in `.release-please-manifest.json`:

```sh
VERSION=$(node -p "require('./package.json').version")
git tag "v$VERSION"
git push origin "v$VERSION"
gh release create "v$VERSION" --generate-notes
```

### 3. Configure npm trusted publishing

On npmjs.com, open the package settings and add a GitHub Actions trusted publisher with:

- **Organization or user**: the owner of the public GitHub repository (matching `repository.url` in `package.json`).
- **Repository**: the repository name (matching `repository.url` in `package.json`).
- **Workflow filename**: `release-please.yml` (filename only; it must match `.github/workflows/release-please.yml`).
- **Environment name**: leave empty; this workflow does not use a GitHub environment.
- **Allowed actions**: enable **npm publish** in addition to the default staged publishing permission. New trusted publishers allow staged publishing only by default, and `npm publish` fails without direct publish permission.

A new trusted publisher must complete its first successful publish within 2 days or the configuration expires. After trusted publishing works, consider disabling token-based publishing in the package's publishing access settings.

### 4. Enable GitHub Actions pull requests

In the repository settings under **Actions > General**, enable **Allow GitHub Actions to create and approve pull requests** so Release Please can open release pull requests. No npm token secret is needed; the publish job uses the workflow's `id-token: write` permission.

## Release flow

1. Merge changes to `main` using Conventional Commit messages.
2. The `.github/workflows/release-please.yml` workflow runs Release Please, which opens or updates a release pull request containing the `package.json` version bump, `.release-please-manifest.json` update, and `CHANGELOG.md` entry.
3. Review and merge the release pull request.
4. The same workflow run creates the GitHub release and `vX.Y.Z` tag, then runs the `publish` job.
5. The `publish` job checks out the release tag, sets up Node 24 and Bun, and runs `npm publish` with GitHub OIDC. The `prepublishOnly` script runs `bun run check` before upload, and trusted publishing generates provenance automatically for a public package in a public repository.

The publish job is in the same workflow because releases created with `GITHUB_TOKEN` do not trigger separate workflows. If CI checks should also run on Release Please pull requests, configure a fine-grained personal access token as `RELEASE_PLEASE_TOKEN` and pass it to the Release Please step. This is optional.

The package's `repository` field must match the public GitHub repository for provenance generation. If the repository is renamed or transferred, update `package.json` and the npm trusted publisher configuration.

## Workflow files

- `.github/workflows/ci.yml` — typecheck, tests, and npm package contents check on pushes and pull requests.
- `.github/workflows/release-please.yml` — Release Please and trusted npm publishing.
- `.github/dependabot.yml` — weekly updates for GitHub Actions and Bun dependencies.
- `release-please-config.json` — Release Please configuration.
- `.release-please-manifest.json` — current released version.
