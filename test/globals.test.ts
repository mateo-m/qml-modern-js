import { afterEach, beforeEach, expect, test } from "bun:test";

import "./build-values.ts";

const { Error: HostError } = await import("../src/runtime/globals.ts");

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
