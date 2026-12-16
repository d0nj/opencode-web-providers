import type { FetchLike } from "./types";

export type JsonRecord = Record<string, unknown>;

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const asNonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

export interface JsonRequest {
  provider: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal;
  timeoutSeconds: number;
  fetch: FetchLike;
}

export interface HttpRequest {
  provider: string;
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  timeoutSeconds: number;
  fetch: FetchLike;
}

export interface HttpResponse {
  status: number;
  text: string;
  contentType?: string;
}

export async function sendHttp(request: HttpRequest): Promise<HttpResponse> {
  const timeoutMs = Math.max(1, Math.ceil(request.timeoutSeconds * 1000));
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([request.signal, timeout]);
  const headers: Record<string, string> = {
    "user-agent": "opencode-web-providers/0.1.0",
    ...(request.body !== undefined
      ? { "content-type": "application/json", accept: "application/json" }
      : {}),
    ...request.headers,
  };
  let response: Response;
  let text: string;

  try {
    response = await request.fetch(request.url, {
      method: request.method,
      headers,
      ...(request.body !== undefined ? { body: request.body } : {}),
      signal,
    });
    text = await response.text();
  } catch (error) {
    if (request.signal.aborted) throw new Error("Fetch cancelled");
    if (timeout.aborted) throw new Error(`${request.provider} timed out after ${request.timeoutSeconds}s`);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${request.provider} request failed: ${message}`);
  }

  if (!response.ok) {
    const detail = errorMessageFromBody(text);
    throw new Error(`${request.provider} returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
  }

  const contentType = response.headers.get("content-type") ?? undefined;
  return { status: response.status, text, ...(contentType === undefined ? {} : { contentType }) };
}

export async function postJson(request: JsonRequest): Promise<unknown> {
  const response = await sendHttp({
    provider: request.provider,
    url: request.url,
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...request.headers,
    },
    body: JSON.stringify(request.body),
    signal: request.signal,
    timeoutSeconds: request.timeoutSeconds,
    fetch: request.fetch,
  });
  if (!response.text.trim()) throw new Error(`${request.provider} returned an empty response`);
  return parseJsonText(response.text, request.provider);
}

export function parseJsonText(text: string, provider: string): unknown {
  if (!text.trim()) throw new Error(`${provider} returned an empty response`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${provider} returned invalid JSON`);
  }
}

export function errorMessageFromBody(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const message = extractMessage(parsed);
    if (message) return sanitizeMessage(message);
  } catch {
    if (trimmed.startsWith("<")) return undefined;
  }
  return sanitizeMessage(trimmed);
}

function extractMessage(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() ? value : undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const message = extractMessage(item);
      if (message) return message;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  for (const key of ["error", "message", "detail", "errors"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate;
    const nested = extractMessage(candidate);
    if (nested) return nested;
  }
  return undefined;
}

function sanitizeMessage(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, 300);
}
