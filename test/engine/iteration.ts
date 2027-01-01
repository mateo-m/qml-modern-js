import { attempt, createRandom, pick } from "./random.ts";
import type { Random } from "./random.ts";

type Pair = readonly [string, number];

type Log = unknown[];

type Source = Iterable<Pair>;

const createPairs = (count: number) =>
  Array.from({ length: count }, (_, index): Pair => [`k${index % 3}`, index]);

const ENDINGS = ["none", "object", "primitive", "throws"] as const;

const STEPS = ["item", "item", "item", "primitive", "undefined", "throws"] as const;

/** An iterator that writes each call in the log, and that can break the rules of the language. Qt 5.15 also closes it after a step that fails, so the log does not show that call. */
function createCustom(random: Random, log: Log, pairs: readonly Pair[]): Source {
  const ending = pick(random, ENDINGS);
  const oddStep = random(4);
  const odd = pick(random, STEPS);

  const create = () => {
    let step = 0;
    let isFailed = false;

    const next = (): IteratorResult<Pair> => {
      const at = step;

      step += 1;
      log.push("next");
      isFailed = at === oddStep && odd !== "item";
      if (at === oddStep && odd === "throws") throw new Error("test step");
      if (at === oddStep && odd === "primitive") return 3 as never;
      if (at === oddStep && odd === "undefined") return undefined as never;

      return {
        get done() {
          log.push("done");

          return at >= pairs.length;
        },
        value: pairs[at] as Pair,
      };
    };

    const close = () => {
      if (!isFailed) log.push("return");
      if (ending === "throws") throw new Error("test ending");

      return (ending === "object" ? {} : 1) as IteratorResult<Pair>;
    };

    return ending === "none" ? { next } : { next, return: close };
  };

  return {
    [Symbol.iterator]: () => {
      log.push("open");

      return create();
    },
  };
}

function* generate(log: Log, pairs: readonly Pair[], isBroken: boolean) {
  try {
    for (const pair of pairs) yield pair;
  } finally {
    log.push("end");
    if (isBroken) throw new Error("test close");
  }
}

// In Qt 5.15, a function that returns the call of a generator function gives undefined. A list around the value prevents that.
function createGenerator(log: Log, pairs: readonly Pair[], isBroken: boolean) {
  const [generator] = [generate(log, pairs, isBroken)];

  return generator;
}

const withIterator = (list: object, source: Source) =>
  Object.defineProperty(list, Symbol.iterator, {
    get: () => () => source[Symbol.iterator](),
  }) as Source;

const sources: Readonly<Record<string, (random: Random, log: Log, pairs: readonly Pair[]) => unknown>> = {
  list: (_random, _log, pairs) => [...pairs],
  "list with a hole": (_random, _log, pairs) => Object.assign([], { 1: pairs[1] }),
  "list with its own iterator": (random, log, pairs) =>
    withIterator([...createPairs(2)], createCustom(random, log, pairs)),
  "bytes with their own iterator": (random, log, pairs) =>
    withIterator(new Uint8Array(3), createCustom(random, log, pairs)),
  bytes: (_random, _log, pairs) => new Uint8Array(pairs.map(([, value]) => value)),
  text: (_random, _log, pairs) => pairs.map(([, value]) => (value === 1 ? "😀" : "é")).join(""),
  map: (_random, _log, pairs) => new Map(pairs),
  "names of a map": (_random, _log, pairs) => new Map(pairs).keys(),
  set: (_random, _log, pairs) => new Set(pairs),
  entries: (_random, _log, pairs) => pairs.entries(),
  custom: createCustom,
  "custom again": createCustom,
  generator: (_random, log, pairs) => createGenerator(log, pairs, false),
  "broken generator": (_random, log, pairs) => createGenerator(log, pairs, true),
  undefined: () => undefined,
  number: () => 4,
  object: () => ({ 0: 1, length: 1 }),
};

class Bag {
  readonly items: readonly unknown[];

  constructor(...items: readonly unknown[]) {
    this.items = items;
  }
}

const collect = (...items: readonly unknown[]) => items;

// Each loop and each pattern here gets every type of source, one after the other. So a change of the type in the same loop is a part of the test.
const readers: Readonly<Record<string, (source: Source, log: Log, at: number) => unknown>> = {
  loop: (source, log) => {
    for (const item of source) log.push(item);
  },
  break: (source, log, at) => {
    let count = 0;

    for (const item of source) {
      if (count === at) break;
      log.push(item);
      count += 1;
    }
  },
  continue: (source, log, at) => {
    let count = 0;

    for (const item of source) {
      count += 1;
      if (count === at) continue;
      log.push(item);
    }
  },
  return: (source, log, at) => {
    let count = 0;

    for (const item of source) {
      if (count === at) return item;
      count += 1;
      log.push(count);
    }

    return "all";
  },
  throw: (source, log, at) => {
    let count = 0;

    for (const item of source) {
      if (count === at) throw new Error("test body");
      count += 1;
      log.push(item);
    }
  },
  "nested loops": (source, log, at) => {
    let count = 0;

    outer: for (const item of source) {
      for (const other of source) {
        count += 1;
        if (count === at) continue outer;
        if (count === at + 2) break outer;
        log.push(item, other);
      }
    }
  },
  "loop that catches": (source, log, at) => {
    let count = 0;

    for (const item of source) {
      try {
        count += 1;
        if (count === at) throw new Error("test body");
        log.push(item);
      } catch {
        log.push("caught");
      } finally {
        log.push("finally");
      }
    }
  },
  "loop with functions": (source) => {
    const reads: (() => unknown)[] = [];

    for (const item of source) reads.push(() => item);

    return reads.map((read) => read());
  },
  "loop on a name": (source) => {
    let last: unknown = "none";

    for (last of source);

    return last;
  },
  "loop with a pattern": (source, log) => {
    for (const [key, value = "none"] of source) log.push(key, value);
  },
  "first item": (source) => {
    const [first] = source;

    return first;
  },
  "items with a default": (source) => {
    const [, second = "none", third = "none"] = source as Iterable<unknown>;

    return [second, third];
  },
  rest: (source) => {
    const [first, ...others] = source;

    return [first, others];
  },
  "pattern on names": (source) => {
    let one: unknown;
    let other: unknown;

    [one, other] = source as Iterable<unknown>;

    return [one, other];
  },
  parameter: (source) => (([first, second]: Iterable<unknown>) => [first, second])(source),
  list: (source) => [0, ...source, 1],
  call: (source) => collect(0, ...source, ...source),
  class: (source) => new Bag(...source).items,
  "Array.from": (source) => Array.from(source),
  "Array.from with a function": (source, log) =>
    Array.from(source, (item, index) => {
      log.push(index);

      return [item];
    }),
  "new Map": (source) => Array.from(new Map(source)),
  "new Set": (source) => Array.from(new Set(source)),
};

/** The log and the value of one reader with one source. */
function readCase(random: Random, source: string, reader: string) {
  const log: Log = [];
  const pairs = createPairs(random(5));
  const at = random(4);

  const value = attempt(() =>
    readers[reader]?.(sources[source]?.(random, log, pairs) as Source, log, at),
  );

  return `${reader} of ${source}: ${JSON.stringify([log, value])}`;
}

function readCases(round: number) {
  const random = createRandom(round);

  return Object.keys(sources).flatMap((source) =>
    Object.keys(readers).map((reader) => readCase(random, source, reader)),
  );
}

export const iterationChecks: Readonly<Record<string, () => unknown>> = {
  "each way to read items, with each type of source": () => [1, 2, 3, 4, 5].flatMap(readCases),
  "a loop reads lists and then iterators": () => {
    const read = (source: Iterable<unknown>) => {
      const seen: unknown[] = [];

      for (const item of source) seen.push(item);

      return seen;
    };

    function* count() {
      yield 1;
      yield 2;
    }

    return [read([1, 2]), read(count()), read(count()), read("a😀"), read([3]), read(new Set([4]))];
  },
  "a list that changes in a loop": () => {
    const list = [1, 2, 3];
    const seen: unknown[] = [];

    for (const item of list) {
      seen.push(item);
      if (item === 1) list.push(4);
      if (item === 2) list.splice(0, 1);
    }

    return seen;
  },
  "an outer loop that cannot open its items again": () => {
    const log: Log = [];
    let opened = 0;

    const source: Iterable<number> = {
      [Symbol.iterator]: () => {
        opened += 1;
        if (opened === 2) throw new Error("test open");

        return {
          next: () => ({ done: false, value: 1 }),
          return: () => {
            log.push("return");

            return { done: true, value: undefined };
          },
        };
      },
    };

    const value = attempt(() => {
      for (const round of [1, 2]) {
        for (const item of source) {
          log.push(round, item);
          break;
        }
      }
    });

    return [log, value];
  },
};
