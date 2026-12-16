# Contributing

## Development

Requirements: Bun 1.4 or newer.

```sh
bun install
bun run check
```

`bun run check` runs `tsc --noEmit` and the Bun test suite. Tests mock network calls, so no API keys or live providers are needed.

Keep changes focused and add or update tests for provider adapters, custom provider templates, provider selection, permissions, and fallback behavior.

## Commits and releases

This repository uses [Conventional Commits](https://www.conventionalcommits.org/):

- `fix:` for bug fixes (patch release)
- `feat:` for features (minor release)
- `feat!:` or `BREAKING CHANGE:` for breaking changes
- `docs:`, `test:`, `chore:`, `ci:`, `refactor:` for non-release changes

Releases are automated with Release Please. Do not bump the version manually in a pull request. See [RELEASING.md](RELEASING.md) for the release process.

## Security

Do not paste API keys, tokens, or private page contents into issues or pull requests. See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.
