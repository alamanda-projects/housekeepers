import { describe, it, expect } from "vitest";
import id from "./id";
import en from "./en";

function keysOf(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value)
    .flatMap(([key, child]) => keysOf(child, prefix ? `${prefix}.${key}` : key))
    .sort();
}

describe("copy", () => {
  it("M0-L3 id dan en punya kunci yang sama", () => {
    expect(keysOf(en)).toEqual(keysOf(id));
  });
});
