export const PROVIDER_IDS = ["firecrawl", "tavily", "tinyfish", "parallel", "exa"] as const;
export type ProviderID = (typeof PROVIDER_IDS)[number];

export const FORMATS = ["text", "markdown", "html"] as const;
export type FetchFormat = (typeof FORMATS)[number];

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ProviderRequest {
  url: string;
  format: FetchFormat;
  timeoutSeconds: number;
  fresh: boolean;
  apiKey: string;
  signal: AbortSignal;
  fetch: FetchLike;
}

export interface ProviderFetchResult {
  content: string;
  contentType: string;
  title?: string;
  finalUrl?: string;
}

export interface ProviderDefinition {
  id: string;
  name: string;
  env?: string;
  requiresKey?: boolean;
  formats: readonly FetchFormat[];
  fetch: (request: ProviderRequest) => Promise<ProviderFetchResult>;
}
