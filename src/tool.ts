import type { CloudFetchConfig } from "./config";
import { fetchWithCandidates, resolveCandidates, type CredentialResolver, type FetchInput, type FetchResult } from "./fetch";
import { FORMATS, type FetchFormat, type FetchLike } from "./providers";

export const TOOL_NAME = "webfetch";
export const DEFAULT_TIMEOUT_SECONDS = 30;
export const MAX_TIMEOUT_SECONDS = 120;

export const TOOL_DESCRIPTION = `Fetch content from an HTTP or HTTPS URL through a configured cloud fetch provider and return it as text, markdown, or HTML. Markdown is the default.

The page is retrieved by a cloud provider (Firecrawl, Tavily, TinyFish, Parallel, or Exa) instead of by OpenCode directly, and may use that provider's credits and caching behavior. If no cloud provider works, the built-in OpenCode fetch runs automatically. Use a more targeted tool when one is available. This tool is read-only. Large text results may be replaced with a preview while the complete output is retained in managed storage.`;

export const TOOL_INPUT_SCHEMA = {
  type: "object",
  properties: {
    url: { type: "string", description: "The HTTP or HTTPS URL to fetch content from" },
    format: {
      type: "string",
      enum: ["text", "markdown", "html"],
      default: "markdown",
      description: "The format to return the content in. Defaults to markdown.",
    },
    timeout: {
      type: "number",
      exclusiveMinimum: 0,
      maximum: MAX_TIMEOUT_SECONDS,
      description: `Optional timeout in seconds (maximum: ${MAX_TIMEOUT_SECONDS})`,
    },
  },
  required: ["url"],
  additionalProperties: false,
} as const;

export const TOOL_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    contentType: { type: "string" },
    output: { type: "string" },
  },
  required: ["contentType", "output"],
  additionalProperties: false,
} as const;

export interface PermissionRequest {
  sessionID: string;
  agent?: string;
  source: { type: "tool"; messageID: string; id: string };
  action: string;
  resources: string[];
  save: string[];
  metadata: Record<string, unknown>;
}

export interface WebFetchContext {
  readonly sessionID: string;
  readonly agent?: string;
  readonly messageID: string;
  readonly id: string;
  readonly signal: AbortSignal;
}

export interface FallbackFetchResult {
  output?: { contentType: string; output: string };
  content?: string;
  metadata?: Record<string, unknown>;
}

export type FallbackFetch = (input: unknown, context: WebFetchContext) => Promise<FallbackFetchResult>;

export interface WebFetchToolDeps {
  config: CloudFetchConfig;
  resolveCredential: CredentialResolver;
  assertPermission: (input: PermissionRequest) => Promise<void>;
  fallback?: FallbackFetch;
  fetch?: FetchLike;
  maxContentBytes?: number;
}

export interface NormalizedToolInput extends FetchInput {}

export interface CloudFetchToolOutput {
  output: { contentType: string; output: string };
  content: string;
  metadata: Record<string, unknown>;
}

export function createWebFetchTool(deps: WebFetchToolDeps) {
  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    input: TOOL_INPUT_SCHEMA,
    output: TOOL_OUTPUT_SCHEMA,
    options: { codemode: false },
    execute: async (rawInput: unknown, context: WebFetchContext) => {
      let input: NormalizedToolInput;
      try {
        input = parseToolInput(rawInput);
      } catch (error) {
        throw new Error(`Unable to fetch ${describeInputUrl(rawInput)}: ${errorMessage(error)}`);
      }

      let candidates;
      try {
        candidates = await resolveCandidates({
          config: deps.config,
          input,
          resolveCredential: deps.resolveCredential,
        });
      } catch (error) {
        return runFallback(deps, input, context, errorMessage(error));
      }

      await deps.assertPermission({
        sessionID: context.sessionID,
        agent: context.agent,
        source: { type: "tool", messageID: context.messageID, id: context.id },
        action: TOOL_NAME,
        resources: [input.url],
        save: permissionSite(input.url),
        metadata: { url: input.url, format: input.format, timeout: input.timeoutSeconds },
      });

      try {
        const result = await fetchWithCandidates(
          {
            input,
            config: deps.config,
            resolveCredential: deps.resolveCredential,
            signal: context.signal,
            fetch: deps.fetch,
            maxContentBytes: deps.maxContentBytes,
          },
          candidates,
        );
        return cloudResult(result);
      } catch (error) {
        if (context.signal.aborted) {
          throw new Error(`Unable to fetch ${input.url}: ${errorMessage(error)}`);
        }
        return runFallback(deps, input, context, errorMessage(error));
      }
    },
  };
}

export function cloudResult(result: FetchResult): CloudFetchToolOutput {
  const output = { contentType: result.contentType, output: result.content };
  const metadata: Record<string, unknown> = {
    contentType: result.contentType,
    provider: result.provider,
    url: result.url,
  };
  if (result.title) metadata.title = result.title;
  if (result.finalUrl) metadata.finalUrl = result.finalUrl;
  if (result.truncated) metadata.truncated = true;
  return { output, content: result.content, metadata };
}

async function runFallback(
  deps: WebFetchToolDeps,
  input: NormalizedToolInput,
  context: WebFetchContext,
  cloudError: string,
): Promise<CloudFetchToolOutput> {
  if (!deps.fallback) throw new Error(`Unable to fetch ${input.url}: ${cloudError}`);
  const fallbackInput = { url: input.url, format: input.format, timeout: input.timeoutSeconds };
  try {
    const result = await deps.fallback(fallbackInput, context);
    const output = result.output ?? { contentType: "text/plain; charset=utf-8", output: result.content ?? "" };
    return {
      ...result,
      output,
      content: result.content ?? output.output,
      metadata: {
        contentType: output.contentType,
        ...(result.metadata ?? {}),
        provider: "opencode",
        fallback: true,
        fallbackReason: cloudError,
      },
    };
  } catch (fallbackError) {
    throw new Error(`Unable to fetch ${input.url}: ${cloudError}; default fetch failed: ${errorMessage(fallbackError)}`);
  }
}

export function parseToolInput(raw: unknown): NormalizedToolInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("Invalid tool input");
  const record = raw as Record<string, unknown>;
  if (typeof record.url !== "string") throw new Error("url must be a string");
  const url = normalizeUrl(record.url);
  const format = parseFormat(record.format);
  const timeoutSeconds = parseTimeout(record.timeout);
  return { url, format, timeoutSeconds };
}

function normalizeUrl(rawUrl: string): string {
  const url = rawUrl.split("#")[0] ?? "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Invalid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("URL must use http:// or https://");
  if (parsed.username || parsed.password) throw new Error("URL must not include credentials");
  return url;
}

function parseFormat(value: unknown): FetchFormat {
  if (value === undefined) return "markdown";
  if (typeof value === "string" && (FORMATS as readonly string[]).includes(value)) return value as FetchFormat;
  throw new Error(`format must be one of: ${FORMATS.join(", ")}`);
}

function parseTimeout(value: unknown): number {
  if (value === undefined) return DEFAULT_TIMEOUT_SECONDS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > MAX_TIMEOUT_SECONDS) {
    throw new Error(`timeout must be a number greater than 0 and at most ${MAX_TIMEOUT_SECONDS} seconds`);
  }
  return value;
}

function describeInputUrl(raw: unknown): string {
  if (typeof raw === "object" && raw !== null && "url" in raw && typeof (raw as { url?: unknown }).url === "string") {
    return (raw as { url: string }).url;
  }
  return "URL";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function permissionSite(url: string): string[] {
  const origin = /^https?:\/\/[^/\\?#@\s*]+(?=[/\\?#]|$)/i.exec(url)?.[0];
  if (origin) return [origin, `${origin}/*`];
  return /[*?]/.test(url) ? [] : [url];
}
