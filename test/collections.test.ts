import { expect, test } from "bun:test";

import { Map as HostMap, Set as HostSet } from "../src/runtime/collections.ts";

const FROZEN = Object.freeze({});

/** A proxy that refuses the mark of a collection until `allow` is called. */
function createShyKey() {
  let isOpen = false;
  const refuse = () => {
    if (!isOpen) throw new Error("No access.");
  };

  const key = new Proxy(
    {},
    {
      getOwnPropertyDescriptor: (target, name) => {
        refuse();

        return Reflect.getOwnPropertyDescriptor(target, name);
      },
    },
  );

  return { key, allow: () => (isOpen = true) };
}

const KEYS = [
  "",
  "a",
  "1",
  "null",
  "undefined",
  "NaN",
  "true",
  "object1",
  "value1",
  "__proto__",
  "constructor",
  "hasOwnProperty",
  1,
  0,
  -0,
  1.5,
  Number.NaN,
  null,
  undefined,
  true,
  false,
  Symbol("a"),
  Symbol("a"),
  {},
  {},
  [],
  () => 1,
  FROZEN,
  Object.preventExtensions({}),
];

// A generator with a fixed seed, so a failure is the same in each run.
function createRandom(seed: number) {
  let state = seed;

  return () => {
    state = (state * 48_271) % 2_147_483_647;

    return state / 2_147_483_647;
  };
}

test("gives the same answers as the native collections for each kind of key", () => {
  const random = createRandom(7);
  const map = new HostMap();
  const set = new HostSet();
  const nativeMap = new Map<unknown, unknown>();
  const nativeSet = new Set<unknown>();

  for (let step = 0; step < 20_000; step += 1) {
    const key = KEYS[Math.floor(random() * KEYS.length)];
    const action = random();

    if (action < 0.5) {
      map.set(key, step);
      nativeMap.set(key, step);
      set.add(key);
      nativeSet.add(key);
    } else if (action < 0.999) {
      expect(map.delete(key)).toBe(nativeMap.delete(key));
      expect(set.delete(key)).toBe(nativeSet.delete(key));
    } else {
      map.clear();
      nativeMap.clear();
      set.clear();
      nativeSet.clear();
    }

    expect([map.size, set.size]).toEqual([nativeMap.size, nativeSet.size]);
    expect([map.has(key), set.has(key)]).toEqual([nativeMap.has(key), nativeSet.has(key)]);
    expect(map.get(key)).toBe(nativeMap.get(key));

    if (step % 100 === 0) {
      expect([...map]).toEqual([...nativeMap]);
      expect([...set]).toEqual([...nativeSet]);
    }
  }
});

test("keeps the order of the first write", () => {
  const map = new HostMap([
    ["b", 1],
    ["a", 2],
    ["b", 3],
  ]);

  expect([...map.entries()]).toEqual([
    ["b", 3],
    ["a", 2],
  ]);
  expect([...map.keys()]).toEqual(["b", "a"]);
  expect([...map.values()]).toEqual([3, 2]);
  expect([...new HostSet(["b", "a", "b"]).entries()]).toEqual([
    ["b", "b"],
    ["a", "a"],
  ]);
});

test("a walk sees a new item, and does not see a deleted item", () => {
  const map = new HostMap([
    ["a", 1],
    ["b", 2],
  ]);

  const seen: unknown[] = [];

  map.forEach((_, key) => {
    seen.push(key);

    if (key !== "a") return;
    map.delete("b");
    map.set("c", 3);
  });

  expect(seen).toEqual(["a", "c"]);
});

test("a walk continues after a clear and after many deletes", () => {
  const set = new HostSet(["a", "b"]);
  const walk = set.values();

  expect(walk.next()).toEqual({ value: "a", done: false });
  set.clear();
  set.add("c");
  expect(walk.next()).toEqual({ value: "c", done: false });

  for (let count = 0; count < 500; count += 1) {
    set.add(count);
    set.delete(count);
  }

  set.add("d");
  expect(walk.next()).toEqual({ value: "d", done: false });
  expect(walk.next()).toEqual({ value: undefined, done: true });
  set.add("e");
  expect(walk.next()).toEqual({ value: undefined, done: true });
});

test("keeps no removed items after many deletes", () => {
  const map = new HostMap();

  for (let count = 0; count < 10_000; count += 1) {
    map.set(count, count);
    map.delete(count);
  }

  expect(map.block.cells.length).toBeLessThan(100);
});

test("an object key stays clean, and its child is a different key", () => {
  const parent = {};
  const set = new HostSet([parent]);

  expect(Object.keys(parent)).toEqual([]);
  expect({ ...parent }).toEqual({});
  expect(set.has(Object.create(parent))).toBe(false);
});

test("has no data in JSON text", () => {
  expect(JSON.stringify([new HostMap([["a", 1]]), new HostSet(["a"])])).toBe("[{},{}]");
});

test("has the name that the platform gives to its own collections", () => {
  expect(String(new HostMap())).toBe("[object Map]");
  expect(String(new HostSet())).toBe("[object Set]");
});

test("keeps one entry for a proxy that refuses a mark, also when it accepts one later", () => {
  const { key, allow } = createShyKey();
  const map = new HostMap([[key, 1]]);
  const set = new HostSet([key, key]);

  map.set(key, 2);
  expect([map.size, map.get(key), [...map.values()], set.size]).toEqual([1, 2, [2], 1]);

  allow();
  new HostSet([key]);
  map.set(key, 3);
  expect([map.size, map.get(key), set.has(key), set.add(key).size]).toEqual([1, 3, true, 1]);

  expect([map.delete(key), map.has(key), map.size]).toEqual([true, false, 0]);
  map.set(key, 4);
  expect([map.size, map.get(key), [...map.keys()].length]).toEqual([1, 4, 1]);
});
