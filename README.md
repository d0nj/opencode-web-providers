# opencode-web-providers

[![CI](https://github.com/d0nj/opencode-web-providers/actions/workflows/ci.yml/badge.svg)](https://github.com/d0nj/opencode-web-providers/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-web-providers.svg)](https://www.npmjs.com/package/opencode-web-providers)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An OpenCode V2 plugin that replaces the built-in `webfetch` tool with cloud or custom fetch providers and registers custom `websearch` providers. Instead of fetching pages from the local machine, requests go to a provider's extraction or search API and come back as markdown, plain text, HTML, or search results.

The replacement keeps the built-in tool name, input/output contract, permission action, and cancellation behavior, so existing prompts, permission rules, and workflows continue to work. If cloud fetch cannot deliver a result, it automatically falls back to OpenCode's built-in `webfetch` implementation.

## Providers

| Provider | OpenCode integration / environment | Formats | API | Freshness control |
| --- | --- | --- | --- | --- |
| `firecrawl` | Firecrawl / `FIRECRAWL_API_KEY` | `markdown`, `html` | `POST https://api.firecrawl.dev/v2/scrape` | Sends `maxAge: 0` when `fresh` is true |
| `tavily` | Tavily / `TAVILY_API_KEY` | `markdown`, `text` | `POST https://api.tavily.com/extract` | Provider default |
| `tinyfish` | TinyFish / `TINYFISH_API_KEY` | `markdown`, `html` | `POST https://api.fetch.tinyfish.ai` | Provider default |
| `parallel` | Parallel / `PARALLEL_API_KEY` | `markdown` | `POST https://api.parallel.ai/v1/extract` | 10-minute max age and no stale cache fallback when `fresh` is true |
| `exa` | Exa / `EXA_API_KEY` | `markdown` | `POST https://api.exa.ai/contents` | Sends `maxAgeHours: 0` when `fresh` is true |

Default order: custom fetch providers in definition order, then `firecrawl`, `tavily`, `tinyfish`, `parallel`, `exa`.

## Installation

### From npm

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-web-providers",
      "options": {
        "provider": "auto",
        "order": ["firecrawl", "tavily", "tinyfish", "parallel", "exa"],
        "fallback": false,
        "fresh": true
      }
    }
  ]
}
```

### From a local checkout

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-web-providers",
      "options": {
        "provider": "auto",
        "order": ["firecrawl", "tavily", "tinyfish", "parallel", "exa"],
        "fallback": false,
        "fresh": true
      }
    }
  ]
}
```

OpenCode V2 requires configured local plugin paths to name directories containing `package.json`. Config changes reload live; there is no restart step.

## Credentials

The plugin resolves a provider's API key at fetch time:

1. The active OpenCode integration connection for the provider. This includes stored credentials and environment-method connections.
2. The provider's environment variable, as a fallback.

The provider IDs and environment variables match OpenCode's built-in web search integrations, so existing web search accounts are reused automatically. Inspect them with `opencode auth list`, or connect accounts with `/connect` in the TUI. If an integration does not exist yet, the plugin registers its key and environment methods during setup.

You can also start OpenCode with a provider key in the environment, for example `FIRECRAWL_API_KEY=fc-... opencode`. Never put API keys directly in plugin options.

A provider is considered configured only when it has a non-empty key from a connection or environment variable. Providers without a key are skipped during automatic selection.

## Options

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `provider` | `"auto"` or provider ID | `"auto"` | `auto` selects from `order`. A fixed provider (built-in or custom fetch ID) is always used first and never falls back to another cloud provider. |
| `order` | non-empty array of provider IDs | custom fetch IDs, then all five built-ins | Preference order for automatic selection. Duplicates are removed. Unknown IDs are rejected. |
| `fallback` | boolean | `false` | With `auto`, try the next configured cloud provider that supports the format when the selected provider fails. |
| `fresh` | boolean | `true` | Prefer live page retrieval where the provider exposes a control. Set to `false` to use provider cache defaults. |

`fallback` controls only cross-provider cloud retries. It is off by default so a tool call makes at most one cloud request unless you opt in. Each cloud fallback attempt can consume credits from another provider, and a timed-out or failed request may already have been billed. When enabled, cloud provider failures are reported together if every candidate fails. A fixed `provider` never falls back to another cloud provider.

Invalid option values fail plugin setup with an `opencode-web-providers:` error instead of silently selecting a different provider.

### Built-in fetch fallback

Regardless of the `fallback` option, if cloud fetch cannot produce a result, the plugin calls the original built-in OpenCode `webfetch` tool and returns its result:

- no cloud provider is configured;
- no provider in `order` (or the fixed `provider`) supports the requested format;
- the selected cloud provider fails (or, with `fallback: true`, every cloud provider candidate fails).

The built-in fetch receives the normalized URL, format, and timeout, so it behaves as if it had been called directly. It is not used when input validation fails, when the `webfetch` permission is denied, or when the caller cancels the tool call.

When the built-in fetch succeeds, its result is returned with extra metadata: `provider: "opencode"`, `fallback: true`, and `fallbackReason` containing the cloud failure message. If the built-in fetch also fails, the tool error includes both failure reasons.

## Custom providers

Define custom HTTP providers under `options.custom`. Custom fetch providers participate in `provider`/`order` selection like built-ins; custom search providers are registered with OpenCode's `websearch` domain.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "websearch": { "provider": "my-search" },
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-web-providers",
      "options": {
        "custom": {
          "fetch": {
            "my-fetch": {
              "name": "My Fetch",
              "endpoint": "https://fetch.example.com/extract",
              "method": "POST",
              "headers": { "Authorization": "Bearer {env:MY_FETCH_API_KEY}" },
              "body": {
                "url": "{url}",
                "format": "{format}",
                "timeout": "{timeout}",
                "timeoutMs": "{timeoutMs}"
              },
              "formats": ["markdown", "text"],
              "response": {
                "content": "data.markdown",
                "title": "data.meta.title",
                "finalUrl": "data.url",
                "contentType": "data.meta.contentType"
              }
            }
          },
          "search": {
            "my-search": {
              "name": "My Search",
              "endpoint": "https://search.example.com/find",
              "method": "GET",
              "headers": { "X-API-Key": "{env:MY_SEARCH_API_KEY}" },
              "query": { "q": "{query}", "count": "{maxResults}" },
              "maxResults": 8,
              "timeout": 30,
              "response": {
                "results": "web.results",
                "url": "href",
                "title": "label",
                "content": "snippet",
                "published": "date"
              },
              "default": true
            }
          }
        }
      }
    }
  ]
}
```

### Custom fetch providers (`custom.fetch`)

Each key is a provider ID. IDs use letters, digits, `.`, `_`, or `-` and cannot reuse a built-in fetch ID (`firecrawl`, `tavily`, `tinyfish`, `parallel`, `exa`).

| Field | Required | Meaning |
| --- | --- | --- |
| `endpoint` | yes | `http://` or `https://` URL template. The resolved URL is validated again before each request. |
| `method` | no | `POST` (default) or `GET`. `GET` requests cannot define `body`. |
| `name` | no | Display name used in metadata and errors. Defaults to the provider ID. |
| `headers` | no | Object of header strings. Values can use placeholders, including `{env:NAME}`. |
| `query` | no | Object of string/number/boolean query parameters appended to the endpoint. String values can use placeholders. |
| `body` | no | JSON body template for `POST` requests. Exact placeholders keep their JSON type. |
| `formats` | no | Supported requested formats: subset of `markdown`, `text`, `html`. Defaults to `["markdown"]`. |
| `response` | yes | JSON response mapping (below) or `{ "type": "text" }`. |

With `response.type: "json"` (the default), `response.content` is a required response path to a non-empty string. Optional `response.title`, `response.finalUrl`, and `response.contentType` paths extract string metadata. If `contentType` is omitted, it is derived from the requested format.

With `response.type: "text"`, the raw response body is returned as content and `contentType` is derived from the requested format.

Custom fetch providers need no OpenCode integration credential; put authentication in `headers` or `query` using `{env:NAME}`. They are always considered configured. They participate in normal cloud retries, format filtering, and the built-in fetch fallback.

### Custom search providers (`custom.search`)

Each key is a provider ID. IDs use the same syntax and cannot reuse built-in web search IDs (`exa`, `firecrawl`, `parallel`, `tavily`, `tinyfish`, `claude-agent`).

Fields: `endpoint` (required), `name`, `method` (`GET` default, or `POST`), `headers`, `query`, `body` (POST only), `timeout` (seconds, default 30, maximum 120), `maxResults` (integer 1–50, default 8), `response` (required), and `default` (boolean, default false).

`response` maps search results:

| Field | Required | Meaning |
| --- | --- | --- |
| `results` | no | Path to the results array. Defaults to `results`. |
| `url` | yes | Path within each result item to its URL. Items without a non-empty URL are skipped. |
| `title` | no | Path within each item. Defaults to `title`. |
| `content` | no | Path within each item. Defaults to `content`. |
| `published` | no | Optional path to a publication date string or numeric epoch timestamp in milliseconds. |

At most `maxResults` items are returned. Custom search providers are registered as OpenCode web search providers. Select one with OpenCode's own config, for example `"websearch": { "provider": "my-search" }`, or include it in `"random"`. Setting `"default": true` makes this plugin select it as the default; an explicit `websearch.provider` in OpenCode config still takes precedence. At most one custom search provider may set `default: true`.

### Templates and response paths

Placeholders are written as `{name}` inside strings:

| Provider | Variables |
| --- | --- |
| `custom.fetch` | `{url}`, `{format}`, `{timeout}` (seconds), `{timeoutMs}` |
| `custom.search` | `{query}`, `{maxResults}`, `{timeout}` (seconds), `{timeoutMs}` |

- `{env:NAME}` inserts an environment variable at request time. A missing or empty variable fails that request with a clear error. Secrets are never written into errors or logs.
- In `endpoint`, `{url}` and `{query}` are URL-encoded automatically. Use `{url:raw}` or `{query:raw}` to insert them unencoded, for example `https://reader.example.com/{url:raw}`.
- In `body`, a string that is exactly one placeholder preserves the JSON type (for example `"limit": "{maxResults}"` becomes a number, `"timeout": "{timeout}"` becomes a number). Embedded placeholders are interpolated as strings.
- Unknown placeholders, unsupported modifiers, and invalid `{env:...}` names fail plugin setup early.
- Response paths use dot/bracket notation, for example `data.items[0].markdown` or `web.results`.

## Tool contract

The plugin unregisters the built-in `webfetch` tool and registers its own under the same name as a direct tool (not a Code Mode tool).

### Input

```ts
{
  url: string       // required; http:// or https:// only
  format?: "markdown" | "text" | "html" // default "markdown"
  timeout?: number  // seconds; greater than 0 and at most 120; default 30
}
```

- A URL fragment is removed before permission checks and before the provider request.
- URLs with embedded credentials (`https://user:pass@host`) are rejected.
- Non-HTTP(S) schemes are rejected.

### Output

```ts
{
  contentType: string
  output: string
}
```

The tool returns the same `{ contentType, output }` object, exposes `output` as text content, and adds metadata:

```ts
{
  contentType: string
  provider: string // a built-in ID, a custom fetch ID, or "opencode"
  url: string
  title?: string
  finalUrl?: string
  truncated?: true
  fallback?: true
  fallbackReason?: string
}
```

`provider` is the built-in cloud provider ID, the configured custom fetch provider ID, or `"opencode"` for the built-in fetch fallback. A fallback result also carries `fallback: true` and the cloud error in `fallbackReason`.

Content is capped at 5 MiB of UTF-8 (the same limit as the built-in fetch tool), cutting on a valid UTF-8 boundary and setting `metadata.truncated` when applied. OpenCode's managed tool output handling still applies on top.

`contentType` reflects the returned format, not the source page: `text/markdown; charset=utf-8`, `text/plain; charset=utf-8`, or `text/html; charset=utf-8`.

### Format selection

| Format | Built-in supporting providers |
| --- | --- |
| `markdown` | all five |
| `text` | `tavily` |
| `html` | `firecrawl`, `tinyfish` |

Custom fetch providers declare their own supported formats. With `provider: "auto"`, providers that do not support the requested format are skipped before credentials are resolved. If no configured provider supports it, the request falls back to the built-in fetch.

## Permissions and safety

- Before contacting a cloud provider, the plugin calls OpenCode's permission check for action `webfetch` with the requested URL.
- "Allow always" saves the same site patterns the built-in tool saves: the origin and `origin/*` when the URL has a normal origin. URLs with wildcard characters save no broad site pattern.
- A denied or rejected permission stops the call; no cloud or fallback fetch is made.
- When no cloud candidate is available, the plugin goes straight to the built-in fetch, which performs the `webfetch` permission check itself. When a cloud attempt fails and the built-in fetch runs afterwards, the built-in fetch performs its own permission check again; an "Allow always" decision covers both, while in ask mode a previous "Allow once" can prompt once more for the local fetch.
- Provider credentials are sent only in provider request headers or query parameters. Built-in keys use `Authorization` or `x-api-key`; custom providers should use `{env:NAME}` placeholders. Keys are never included in error messages or logs.
- Upstream error bodies are reduced to a short single-line message (at most 300 characters); HTML error pages are not echoed.
- Tool cancellation and timeouts abort the in-flight provider request.

One intentional difference from the built-in tool: redirects and subresources are followed by the provider's servers, not locally. The permission check covers the URL you requested; redirect targets cannot be re-checked against OpenCode permission rules the way the built-in fetch tool checks each redirect. Use permission rules accordingly for untrusted links.

## Development

```sh
bun install
bun run check
```

`bun run check` runs `tsc --noEmit` and the Bun test suite. Tests mock the network and cover provider request/response mapping, custom provider templates, custom fetch/search behavior, error sanitization, timeouts, cancellation, credential resolution, provider order and fallback, format selection, URL validation, permission calls, output capping, built-in fetch fallback, config validation, and plugin wiring.

## Known limitations

- Cloud format support depends on provider APIs. Built-ins support `text` only with Tavily and `html` only with Firecrawl or TinyFish; custom providers declare their own formats. No local HTML-to-markdown conversion is performed for cloud results. Requests no cloud provider can serve fall back to the built-in fetch.
- Providers may serve cached pages. `fresh: true` tightens freshness where the API allows it (Parallel's minimum cache age is 10 minutes), but it cannot force every provider to bypass its cache.
- Built-in providers require credentials; keyless/anonymous modes are not used for them. Custom providers may be unauthenticated or use their own header/query authentication.
- Only one URL per tool call is supported, matching the built-in `webfetch` contract.
- Built for OpenCode V2 and `@opencode/plugin` 2.5.1. Provider APIs and the plugin API are external contracts and may change.

## Contributing

Development setup, checks, and commit conventions are in [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).

## Releasing

Maintainers publish version updates through Release Please and npm trusted publishing. See [RELEASING.md](RELEASING.md).

## License

MIT — see [LICENSE](LICENSE).
