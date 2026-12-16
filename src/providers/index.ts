import { exa } from "./exa";
import { firecrawl } from "./firecrawl";
import { parallel } from "./parallel";
import { tavily } from "./tavily";
import { tinyfish } from "./tinyfish";
import { PROVIDER_IDS, type ProviderDefinition, type ProviderID } from "./types";

export const PROVIDERS: Readonly<Record<ProviderID, ProviderDefinition>> = {
  firecrawl,
  tavily,
  tinyfish,
  parallel,
  exa,
};

export const PROVIDER_LIST: readonly ProviderDefinition[] = PROVIDER_IDS.map((id) => PROVIDERS[id]);

export function isProviderID(value: unknown): value is ProviderID {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

export function providerSupportsFormat(provider: ProviderDefinition, format: string): boolean {
  return (provider.formats as readonly string[]).includes(format);
}

export * from "./types";
