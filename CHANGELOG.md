# Changelog

## 0.1.0 (2026-12-16)

### Features

- Replace OpenCode's built-in `webfetch` with cloud fetch providers: Firecrawl, Tavily, TinyFish, Parallel, and Exa.
- Fall back automatically to OpenCode's built-in `webfetch` when cloud fetch cannot produce a result.
- Add declarative custom `webfetch` and `websearch` providers with templated HTTP requests, environment placeholders, and response path mapping.
