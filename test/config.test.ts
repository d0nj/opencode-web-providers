import { describe, expect, test } from "bun:test";
import { DEFAULT_ORDER, parseConfig } from "../src/config";

describe("parseConfig", () => {
  test("uses defaults when options are missing", () => {
    expect(parseConfig(undefined)).toEqual({
      provider: "auto",
      order: DEFAULT_ORDER,
      fallback: false,
      fresh: true,
      customFetch: {},
      customSearch: [],
    });
  });

  test("accepts valid options and deduplicates order", () => {
    expect(
      parseConfig({ provider: "exa", order: ["tavily", "exa", "tavily"], fallback: true, fresh: false }),
    ).toEqual({
      provider: "exa",
      order: ["tavily", "exa"],
      fallback: true,
      fresh: false,
      customFetch: {},
      customSearch: [],
    });
  });

  test("accepts auto provider", () => {
    expect(parseConfig({ provider: "auto" }).provider).toBe("auto");
  });

  test("rejects invalid provider", () => {
    expect(() => parseConfig({ provider: "bogus" })).toThrow(/invalid provider/);
  });

  test("rejects invalid order", () => {
    expect(() => parseConfig({ order: "exa" })).toThrow(/non-empty array/);
    expect(() => parseConfig({ order: [] })).toThrow(/non-empty array/);
    expect(() => parseConfig({ order: ["exa", "bogus"] })).toThrow(/invalid provider in order/);
  });

  test("rejects non-boolean flags", () => {
    expect(() => parseConfig({ fallback: "yes" })).toThrow(/must be a boolean/);
    expect(() => parseConfig({ fresh: 1 })).toThrow(/must be a boolean/);
  });
});
