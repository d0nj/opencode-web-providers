import { parseCustomFetchProvider } from "./custom/fetch";
import { parseCustomSearchProvider, type CustomSearchProvider } from "./custom/search";
import { isRecord } from "./providers/http";
import { PROVIDER_IDS, type ProviderDefinition, type ProviderID } from "./providers";

export interface CloudFetchConfig {
  provider: string;
  order: readonly string[];
  fallback: boolean;
  fresh: boolean;
  customFetch: Readonly<Record<string, ProviderDefinition>>;
  customSearch: readonly CustomSearchProvider[];
}

export const DEFAULT_ORDER: readonly ProviderID[] = PROVIDER_IDS;

export function parseConfig(options: unknown): CloudFetchConfig {
  const raw = isRecord(options) ? options : {};
  const custom = parseCustomSections(raw.custom);
  const customFetch = parseCustomFetch(custom.fetch);
  const customSearch = parseCustomSearch(custom.search);
  const customFetchIds = Object.keys(customFetch);
  const knownProviderIds = [...customFetchIds, ...PROVIDER_IDS];
  return {
    provider: parseProvider(raw.provider, knownProviderIds),
    order: parseOrder(raw.order, customFetchIds, knownProviderIds),
    fallback: parseBoolean(raw.fallback, "fallback", false),
    fresh: parseBoolean(raw.fresh, "fresh", true),
    customFetch,
    customSearch,
  };
}

function parseCustomSections(value: unknown): { fetch: unknown; search: unknown } {
  if (value === undefined) return { fetch: undefined, search: undefined };
  if (!isRecord(value)) throw new Error('opencode-web-providers: option "custom" must be an object with optional "fetch" and "search" sections');
  for (const key of Object.keys(value)) {
    if (key !== "fetch" && key !== "search") {
      throw new Error(`opencode-web-providers: unknown custom section "${key}". Expected "fetch" or "search".`);
    }
  }
  return { fetch: value.fetch, search: value.search };
}

function parseCustomFetch(value: unknown): Record<string, ProviderDefinition> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error("opencode-web-providers: custom.fetch must be an object keyed by provider id");
  const providers: Record<string, ProviderDefinition> = {};
  for (const [id, config] of Object.entries(value)) {
    providers[id] = parseCustomFetchProvider(id, config);
  }
  return providers;
}

function parseCustomSearch(value: unknown): CustomSearchProvider[] {
  if (value === undefined) return [];
  if (!isRecord(value)) throw new Error("opencode-web-providers: custom.search must be an object keyed by provider id");
  const providers: CustomSearchProvider[] = [];
  for (const [id, config] of Object.entries(value)) {
    providers.push(parseCustomSearchProvider(id, config));
  }
  if (providers.filter((provider) => provider.default).length > 1) {
    throw new Error("opencode-web-providers: at most one custom search provider can set default: true");
  }
  return providers;
}

function parseProvider(value: unknown, knownIds: readonly string[]): string {
  if (value === undefined) return "auto";
  if (value === "auto" || (typeof value === "string" && knownIds.includes(value))) return value;
  throw new Error(`opencode-web-providers: invalid provider ${JSON.stringify(value)}. Expected "auto" or one of: ${knownIds.join(", ")}`);
}

function parseOrder(value: unknown, customFetchIds: readonly string[], knownIds: readonly string[]): readonly string[] {
  if (value === undefined) return [...customFetchIds, ...PROVIDER_IDS];
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`opencode-web-providers: order must be a non-empty array of provider IDs: ${knownIds.join(", ")}`);
  }
  const order: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !knownIds.includes(item)) {
      throw new Error(`opencode-web-providers: invalid provider in order ${JSON.stringify(item)}. Expected one of: ${knownIds.join(", ")}`);
    }
    if (!order.includes(item)) order.push(item);
  }
  return order;
}

function parseBoolean(value: unknown, name: string, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") throw new Error(`opencode-web-providers: option "${name}" must be a boolean`);
  return value;
}
