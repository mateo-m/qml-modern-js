import { expect, test } from "bun:test";

import { WeakMap as HostWeakMap, WeakSet as HostWeakSet } from "../src/runtime/weak-collections.ts";

test("keeps a value for each map on the same key", () => {
  const key = {};
  const first = new HostWeakMap([[key, 1]]);
  const second = new HostWeakMap([[key, 2]]);

  expect([first.get(key), second.get(key)]).toEqual([1, 2]);
  expect(Object.keys(key)).toEqual([]);
});

test("keeps a value on a key that becomes frozen", () => {
  const key = {};
  const map = new HostWeakMap([[key, 1]]);

  Object.freeze(key);
  map.set(key, 2);

  expect(map.get(key)).toBe(2);
  expect(map.delete(key)).toBe(true);
  expect(map.has(key)).toBe(false);
});

test("keeps a value on a key that was frozen before", () => {
  const key = Object.freeze({});
  const keys = new HostWeakSet([key]);

  expect(keys.has(key)).toBe(true);
  expect(keys.delete(key)).toBe(true);
  expect(keys.has(key)).toBe(false);
});

test("does not find the entry of the prototype", () => {
  const parent = {};
  const map = new HostWeakMap([[parent, 1]]);

  expect(map.has(Object.create(parent))).toBe(false);
});

test("keeps the value of a proxy that refuses a mark, also when it accepts one later", () => {
  let isOpen = false;
  const key = new Proxy(
    {},
    {
      getOwnPropertyDescriptor: (target, name) => {
        if (!isOpen) throw new Error("No access.");

        return Reflect.getOwnPropertyDescriptor(target, name);
      },
    },
  );
  const map = new HostWeakMap([[key, 1]]);

  isOpen = true;
  new HostWeakSet([key]);
  expect(map.get(key)).toBe(1);

  map.set(key, 2);
  expect(map.get(key)).toBe(2);
  expect([map.delete(key), map.has(key), map.get(key)]).toEqual([true, false, undefined]);
});
