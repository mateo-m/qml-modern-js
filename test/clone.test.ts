import { expect, test } from "bun:test";

import { hostStructuredClone } from "../src/runtime/clone.ts";

test("copies the cause of an error, and not its other properties", () => {
  const cause = { id: 1 };
  const error = Object.assign(new TypeError("first", { cause }), { code: 4 });
  const copy = hostStructuredClone([error, cause]) as [TypeError & { code?: number }, object];

  expect(copy[0]).toBeInstanceOf(TypeError);
  expect(copy[0].cause).toBe(copy[1]);
  expect(copy[0].cause).not.toBe(cause);
  expect(copy[0].code).toBeUndefined();
});

test("rejects a buffer that threads share", () => {
  const read = () => hostStructuredClone(new Uint8Array(new SharedArrayBuffer(8)));

  expect(read).toThrow("cannot be cloned");
});

test("copies one object one time, also when 2,000 objects are before it", () => {
  const shared = { id: 0 };
  const items = [shared, ...Array.from({ length: 2000 }, (_, id) => ({ id })), shared];
  const copy = hostStructuredClone(items) as typeof items;

  expect(copy).toEqual(items);
  expect(copy[0]).toBe(copy.at(-1) as typeof shared);
  expect(copy[0]).not.toBe(shared);
});
