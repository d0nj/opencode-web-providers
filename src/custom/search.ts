import { isRecord, parseJsonText, sendHttp } from "../providers/http";
import { readOptionalString, readPath, validatePath } from "./path";
import {
  appendQuery,
  assertCustomId,
  optionalString,
  parseHeaders,
  parseMethod,
  parseQuery,
  renderHeaders,
  requiredString,
} from "./shared";
import {
  assertTemplateString,
  assertTemplateValue,
  renderEndpoint,
  renderTemplateValue,
  type TemplateVariables,
} from "./template";

const SEARCH_VARIABLES = ["query", "maxResults", "timeout", "timeoutMs"] as const;
const RESERVED_SEARCH_IDS = new Set(["exa", "firecrawl", "parallel", "tavily", "tinyfish", "claude-agent"]);

export interface CustomSearchResult {
  url: string;
  title?: string;
  content?: string;
  time: { published?: number };
}

export interface CustomSearchProvider {
  id: string;
  name: string;
  default: boolean;
  execute: (input: { query: string }, context: { signal: AbortSignal }) => Promise<readonly CustomSearchResult[]>;
}

interface ParsedCustomSearch {
  id: string;
  name: string;
  default: boolean;
  endpoint: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  query: Record<string, string> | undefined;
  body: unknown;
  timeoutSeconds: number;
  maxResults: number;
  response: {
    results: string;
    url: string;
    title: string;
    content: string;
    published?: string;
  };
}

export function parseCustomSearchProvider(id: string, raw: unknown): CustomSearchProvider {
  assertCustomId(id, "search");
  if (RESERVED_SEARCH_IDS.has(id)) {
    throw new Error(`opencode-web-providers: custom search provider id "${id}" is reserved for a built-in provider`);
  }
  const label = `custom.search.${id}`;
  if (!isRecord(raw)) throw new Error(`opencode-web-providers: ${label} must be an object`);
  const config = parseConfig(id, raw, label);
  return createProvider(config);
}

function parseConfig(id: string, raw: Record<string, unknown>, label: string): ParsedCustomSearch {
  const name = optionalString(raw.name, `${label}.name`) ?? id;
  const endpoint = requiredString(raw.endpoint, `${label}.endpoint`).trim();
  assertTemplateString(endpoint, SEARCH_VARIABLES, `${label}.endpoint`);
  if (!/^https?:\/\//i.test(endpoint) && !endpoint.includes("{")) {
    throw new Error(`opencode-web-providers: ${label}.endpoint must start with http:// or https://`);
  }
  const method = parseMethod(raw.method, "GET", label);
  const headers = parseHeaders(raw.headers, SEARCH_VARIABLES, label);
  const query = parseQuery(raw.query, SEARCH_VARIABLES, label);
  if (raw.body !== undefined) {
    if (method === "GET") throw new Error(`opencode-web-providers: ${label}.body is not allowed when method is GET`);
    assertTemplateValue(raw.body, SEARCH_VARIABLES, `${label}.body`);
  }
  const timeoutSeconds = parseTimeout(raw.timeout, `${label}.timeout`);
  const maxResults = parseMaxResults(raw.maxResults, `${label}.maxResults`);
  const response = parseResponse(raw.response, label);
  const isDefault = raw.default === undefined ? false : raw.default;
  if (typeof isDefault !== "boolean") throw new Error(`opencode-web-providers: ${label}.default must be a boolean`);
  return { id, name, default: isDefault, endpoint, method, headers, query, body: raw.body, timeoutSeconds, maxResults, response };
}

function parseTimeout(value: unknown, label: string): number {
  if (value === undefined) return 30;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 120) {
    throw new Error(`opencode-web-providers: ${label} must be a number greater than 0 and at most 120 seconds`);
  }
  return value;
}

function parseMaxResults(value: unknown, label: string): number {
  if (value === undefined) return 8;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 50) {
    throw new Error(`opencode-web-providers: ${label} must be an integer from 1 to 50`);
  }
  return value;
}

function parseResponse(value: unknown, label: string): ParsedCustomSearch["response"] {
  if (!isRecord(value)) throw new Error(`opencode-web-providers: ${label}.response must be an object`);
  const results = value.results === undefined ? "results" : validatePath(value.results, `opencode-web-providers: ${label}.response.results`);
  const url = validatePath(value.url, `opencode-web-providers: ${label}.response.url`);
  const title = value.title === undefined ? "title" : validatePath(value.title, `opencode-web-providers: ${label}.response.title`);
  const content = value.content === undefined ? "content" : validatePath(value.content, `opencode-web-providers: ${label}.response.content`);
  const published = value.published === undefined ? undefined : validatePath(value.published, `opencode-web-providers: ${label}.response.published`);
  return { results, url, title, content, published };
}

function createProvider(config: ParsedCustomSearch): CustomSearchProvider {
  return {
    id: config.id,
    name: config.name,
    default: config.default,
    async execute({ query }, { signal }) {
      const variables: TemplateVariables = {
        query,
        maxResults: config.maxResults,
        timeout: config.timeoutSeconds,
        timeoutMs: Math.max(1, Math.round(config.timeoutSeconds * 1000)),
      };
      const templateOptions = { allowed: SEARCH_VARIABLES, label: config.name };
      const target = renderEndpoint(config.endpoint, variables, templateOptions);
      appendQuery(target, config.query, variables, config.name, SEARCH_VARIABLES);
      const headers = renderHeaders(config.headers, variables, config.name, SEARCH_VARIABLES);
      const body =
        config.body === undefined
          ? undefined
          : JSON.stringify(renderTemplateValue(config.body, variables, templateOptions));
      const response = await sendHttp({
        provider: config.name,
        url: target.toString(),
        method: config.method,
        headers,
        ...(body === undefined ? {} : { body }),
        signal,
        timeoutSeconds: config.timeoutSeconds,
        fetch: (input, init) => fetch(input, init),
      });
      const data = parseJsonText(response.text, config.name);
      const rawResults = readPath(data, config.response.results);
      if (!Array.isArray(rawResults)) {
        throw new Error(`${config.name} response path "${config.response.results}" did not resolve to an array`);
      }
      const results: CustomSearchResult[] = [];
      for (const item of rawResults) {
        if (results.length >= config.maxResults) break;
        if (!isRecord(item)) continue;
        const url = readOptionalString(item, config.response.url);
        if (!url) continue;
        const title = readOptionalString(item, config.response.title);
        const content = readOptionalString(item, config.response.content);
        const published = readPublished(item, config.response.published);
        results.push({
          url,
          ...(title ? { title } : {}),
          ...(content ? { content } : {}),
          time: published === undefined ? {} : { published },
        });
      }
      return results;
    },
  };
}

function readPublished(item: Record<string, unknown>, path: string | undefined): number | undefined {
  if (path === undefined) return undefined;
  const value = readPath(item, path);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}
