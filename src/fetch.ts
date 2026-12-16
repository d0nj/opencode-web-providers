import type { CloudFetchConfig } from "./config";
import {
  PROVIDERS,
  providerSupportsFormat,
  type FetchFormat,
  type FetchLike,
  type ProviderDefinition,
} from "./providers";

export const MAX_CONTENT_BYTES = 5 * 1024 * 1024;

export interface FetchInput {
  url: string;
  format: FetchFormat;
  timeoutSeconds: number;
}

export type CredentialResolver = (providerID: string) => Promise<string | undefined>;

export interface FetchRequest {
  input: FetchInput;
  config: CloudFetchConfig;
  resolveCredential: CredentialResolver;
  signal: AbortSignal;
  fetch?: FetchLike;
  maxContentBytes?: number;
}

export interface FetchResult {
  provider: string;
  url: string;
  content: string;
  contentType: string;
  title?: string;
  finalUrl?: string;
  truncated: boolean;
}

export interface Candidate {
  provider: ProviderDefinition;
  apiKey: string;
}

export async function fetchWithProviders(request: FetchRequest): Promise<FetchResult> {
  const candidates = await resolveCandidates(request);
  return fetchWithCandidates(request, candidates);
}

export async function fetchWithCandidates(request: FetchRequest, candidates: readonly Candidate[]): Promise<FetchResult> {
  const fetchImpl: FetchLike = request.fetch ?? ((input, init) => fetch(input, init));
  const attempts = request.config.provider === "auto" && request.config.fallback ? candidates : candidates.slice(0, 1);
  const failures: string[] = [];

  for (const candidate of attempts) {
    try {
      const result = await candidate.provider.fetch({
        url: request.input.url,
        format: request.input.format,
        timeoutSeconds: request.input.timeoutSeconds,
        fresh: request.config.fresh,
        apiKey: candidate.apiKey,
        signal: request.signal,
        fetch: fetchImpl,
      });
      const capped = capContent(result.content, request.maxContentBytes ?? MAX_CONTENT_BYTES);
      return {
        provider: candidate.provider.id,
        url: request.input.url,
        content: capped.content,
        contentType: result.contentType,
        title: result.title,
        finalUrl: result.finalUrl,
        truncated: capped.truncated,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (request.signal.aborted) throw new Error(message);
      failures.push(message);
    }
  }

  if (failures.length === 1) throw new Error(failures[0]);
  throw new Error(`All configured cloud fetch providers failed: ${failures.join("; ")}`);
}

export async function resolveCandidates(
  request: Pick<FetchRequest, "config" | "input" | "resolveCredential">,
): Promise<Candidate[]> {
  const { config, input } = request;
  if (config.provider !== "auto") {
    const provider = findProvider(config, config.provider);
    if (!provider) throw new Error(`Unknown cloud fetch provider "${config.provider}".`);
    if (!providerSupportsFormat(provider, input.format)) {
      throw new Error(
        `Provider "${provider.name}" does not support format "${input.format}". Supported formats: ${provider.formats.join(", ")}.`,
      );
    }
    if (provider.requiresKey === false) return [{ provider, apiKey: "" }];
    const apiKey = await request.resolveCredential(provider.id);
    if (!apiKey) {
      throw new Error(
        `Provider "${provider.name}" is not configured. Connect it with /connect ${provider.id} or set ${provider.env ?? "its API key"}.`,
      );
    }
    return [{ provider, apiKey }];
  }

  const supporting = config.order
    .map((id) => findProvider(config, id))
    .filter((provider): provider is ProviderDefinition => provider !== undefined && providerSupportsFormat(provider, input.format));
  if (supporting.length === 0) {
    throw new Error(`No cloud fetch provider supports format "${input.format}".`);
  }

  const candidates: Candidate[] = [];
  for (const provider of supporting) {
    if (provider.requiresKey === false) {
      candidates.push({ provider, apiKey: "" });
      if (!config.fallback) break;
      continue;
    }
    const apiKey = await request.resolveCredential(provider.id);
    if (!apiKey) continue;
    candidates.push({ provider, apiKey });
    if (!config.fallback) break;
  }
  if (candidates.length === 0) {
    const options = supporting
      .filter((provider) => provider.requiresKey !== false)
      .map((provider) => `${provider.name} (set ${provider.env ?? "its API key"} or /connect ${provider.id})`)
      .join(", ");
    throw new Error(`No configured cloud fetch provider supports format "${input.format}". Configure one of: ${options}.`);
  }
  return candidates;
}

function findProvider(config: CloudFetchConfig, id: string): ProviderDefinition | undefined {
  return config.customFetch[id] ?? (PROVIDERS as Readonly<Record<string, ProviderDefinition | undefined>>)[id];
}

export function capContent(content: string, maxBytes: number): { content: string; truncated: boolean } {
  const bytes = new TextEncoder().encode(content);
  if (bytes.length <= maxBytes) return { content, truncated: false };
  for (let end = maxBytes; end >= Math.max(0, maxBytes - 3); end--) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end));
      return { content: decoded, truncated: true };
    } catch {
      continue;
    }
  }
  return { content: "", truncated: true };
}
