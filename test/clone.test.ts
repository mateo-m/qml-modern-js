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

test("leaves a getter for the cause of an error alone", () => {
  const error = new Error("outer");

  Object.defineProperty(error, "cause", {
    get: () => {
      throw new Error("The cause was read.");
    },
  });

  expect((hostStructuredClone(error) as Error).message).toBe("outer");
});

test("copies the bytes of a buffer, and not with its constructor", () => {
  class Longer extends ArrayBuffer {
    constructor(length: number) {
      super(length + 1);
    }
  }

  const bytes = new Uint8Array(new Longer(3));

  bytes.set([1, 2, 3, 4]);

  const copy = hostStructuredClone([bytes.buffer, bytes.subarray(1, 3)]) as [ArrayBuffer, Uint8Array];

  expect(copy[0]).not.toBeInstanceOf(Longer);
  expect([...new Uint8Array(copy[0])]).toEqual([1, 2, 3, 4]);
  expect([...copy[1]]).toEqual([2, 3]);
  expect(copy[1].buffer).toBe(copy[0]);
  expect(hostStructuredClone(Object.create(ArrayBuffer.prototype))).toEqual({});
});
