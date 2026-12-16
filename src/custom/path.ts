import { isRecord } from "../providers/http";

export function validatePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty response path`);
  }
  return value.trim();
}

export function readPath(root: unknown, path: string): unknown {
  const segments = path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter((segment) => segment.length > 0);
  let current = root;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
      continue;
    }
    if (isRecord(current)) {
      if (!Object.hasOwn(current, segment)) return undefined;
      current = current[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

export function readOptionalString(root: unknown, path: string | undefined): string | undefined {
  if (path === undefined) return undefined;
  const value = readPath(root, path);
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
