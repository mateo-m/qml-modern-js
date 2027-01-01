import { afterEach, beforeEach, expect, test } from "bun:test";

import "./build-values.ts";

const { AbortController, AbortSignal, Error: HostError } = await import("../src/runtime/globals.ts");

const KEYS = ["name", "message"] as const;

beforeEach(() => {
  // In Qt 5.15 these two properties are read-only.
  for (const key of KEYS) Object.defineProperty(Error.prototype, key, { writable: false });
});

afterEach(() => {
  for (const key of KEYS) Object.defineProperty(Error.prototype, key, { writable: true });
});

test("lets an error change its name and its message when the engine keeps them read-only", () => {
  const error = new HostError();

  error.name = "ReadError";
  error.message = "The server did not answer.";

  expect(String(error)).toBe("ReadError: The server did not answer.");
  expect(Object.keys(error)).toEqual([]);
});

test("reads the default name and the default message of an error", () => {
  const error = new HostError();

  expect([error.name, error.message]).toEqual(["Error", ""]);
});

test("a signal from another bundle works with the ones of this bundle", async () => {
  // Each bundle has its own copy of the classes.
  const copy = "../src/runtime/globals.ts?copy";
  const other: typeof import("../src/runtime/globals.ts") = await import(copy);
  const seen: string[] = [];
  const page = new other.AbortController();
  const source = new AbortController();

  source.signal.addEventListener("abort", () => seen.push("scoped"), { signal: page.signal });

  const both = AbortSignal.any([source.signal, page.signal]);

  both.addEventListener("abort", () => seen.push("both"));
  page.abort();
  source.abort();

  expect(page).not.toBeInstanceOf(AbortController);
  expect(both.aborted).toBe(true);
  expect(seen).toEqual(["both"]);
});
