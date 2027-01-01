import { attempt, createRandom } from "./random.ts";
import type { Random } from "./random.ts";

type Log = unknown[];

const TAG = Symbol("tag");

const describe = (value: unknown): unknown => {
  if (typeof value === "function") return "function";
  if (typeof value === "symbol") return String(value);
  if (Array.isArray(value)) return value.map(describe);
  if (typeof value !== "object" || value === null) return value ?? String(value);

  return Reflect.ownKeys(value).map((key) => [describe(key), describe(Reflect.get(value, key))]);
};

/** A proxy that writes the name of each trap that runs. */
function createProxy(random: Random, log: Log, target: object) {
  const isReversed = random(2) === 0;
  const isLimited = random(3) === 0;
  let reads = 0;

  return new Proxy(target, {
    ownKeys: (owner) => {
      reads += 1;
      log.push("ownKeys");
      if (isLimited && reads > 1) throw new Error("test second read");

      const keys = Reflect.ownKeys(owner);

      return isReversed ? keys.reverse() : keys;
    },
    getOwnPropertyDescriptor: (owner, key) => {
      log.push(["descriptor", describe(key)]);

      return Reflect.getOwnPropertyDescriptor(owner, key);
    },
  });
}

class Base {
  base = 1;

  get size() {
    return 0;
  }
}

type Sources = Readonly<Record<string, (random: Random, log: Log) => object>>;

const plainSources: Sources = {
  plain: () => ({ b: 1, 2: 2, a: 3 }),
  symbols: () => ({ [TAG]: 1, a: 2, [Symbol.iterator]: 3, 1: 4 }),
  hidden: () => Object.defineProperty({ a: 1 }, "hidden", { value: 2, configurable: true }),
  getter: () => ({
    get a() {
      throw new Error("test getter");
    },
    b: 1,
  }),
  child: () => Object.assign(Object.create({ a: 1, b: 2, c: 3 }), { b: 4, d: 5 }),
  "child that hides a name": () =>
    Object.defineProperty(Object.create({ a: 1, b: 2 }), "a", { value: 3 }),
  class: () => new Base(),
  list: () => Object.assign([1, 2], { name: "list" }),
  frozen: () => Object.freeze({ a: 1, [TAG]: 2 }),
  "no prototype": () => Object.assign(Object.create(null), { a: 1 }),
};

const sources: Sources = {
  ...plainSources,
  proxy: (random, log) => createProxy(random, log, { a: 1, [TAG]: 2, b: 3 }),
  "proxy of a list": (random, log) => createProxy(random, log, { 0: 1, a: 2 }),
  "child of a proxy": (random, log) =>
    Object.assign(Object.create(createProxy(random, log, { a: 1, b: 2 })), { b: 3, c: 4 }),
  "proxy without traps": () => new Proxy({ a: 1, [TAG]: 2 }, {}),
};

const actions: Readonly<Record<string, (source: object, log: Log) => unknown>> = {
  ownKeys: (source) => Reflect.ownKeys(source),
  symbols: (source) => Object.getOwnPropertySymbols(source),
  descriptors: (source) =>
    Reflect.ownKeys(Object.getOwnPropertyDescriptors(source)).map((key) => describe(key)),
  "descriptors of a copy": (source) =>
    Object.getOwnPropertyDescriptors(
      Object.defineProperties({}, Object.getOwnPropertyDescriptors(source)),
    ),
  loop: (source) => {
    const names: string[] = [];

    for (const name in source) names.push(name);

    return names;
  },
  "loop that deletes": (source) => {
    const names: string[] = [];

    for (const name in source) {
      names.push(name);
      Reflect.deleteProperty(source, "b");
      Reflect.set(source, "late", 1);
    }

    return names;
  },
};

/** The collections mark their keys. Nothing that this bundle calls can show that mark. */
function useAsKey(random: Random, source: object) {
  const collections = [new Map<object, number>(), new WeakMap<object, number>(), new Set<object>()];

  return collections.every((collection) => {
    if (random(2) === 0) return true;
    if (collection instanceof Set) return collection.add(source).has(source);
    collection.set(source, 1);

    return collection.get(source) === 1;
  });
}

function readCase(random: Random, source: string, action: string) {
  const log: Log = [];

  const value = attempt(() => {
    const owner = sources[source]?.(random, log) ?? {};
    const isFound = useAsKey(random, owner);

    log.length = 0;

    return [isFound, describe(actions[action]?.(owner, log))];
  });

  return `${action} of ${source}: ${JSON.stringify([log, value])}`;
}

function readCases(round: number, used: Sources) {
  const random = createRandom(round);

  return Object.keys(used).flatMap((source) =>
    Object.keys(actions).map((action) => readCase(random, source, action)),
  );
}

export const reflectionChecks: Readonly<Record<string, () => unknown>> = {
  // A `for...in` loop takes another path after the first proxy, so this check is the first one.
  "each way to read the names of an object, before the first proxy": () => readCases(1, plainSources),
  "each way to read the names of an object": () =>
    [1, 2, 3, 4, 5, 6, 7, 8].flatMap((round) => readCases(round, sources)),
  "the names of a value that is not an object": () =>
    ["abc", 4, true, null, undefined].map((value) => [
      attempt(() => Reflect.ownKeys(value as unknown as object)),
      attempt(() => Object.getOwnPropertySymbols(value).length),
      attempt(() => Object.keys(Object.getOwnPropertyDescriptors(value))),
      attempt(() => {
        const names: string[] = [];

        for (const name in value as unknown as object) names.push(name);

        return names;
      }),
    ]),
};
