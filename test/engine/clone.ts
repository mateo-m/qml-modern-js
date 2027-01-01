import { attempt, createRandom, pick } from "./random.ts";
import type { Random } from "./random.ts";

const TAG = Symbol("tag");

type View = new (buffer: ArrayBuffer, offset: number, length: number) => ArrayBufferView;

const VIEWS: readonly View[] = [
  ...[Uint8Array, Int16Array, Float32Array, Float64Array, Uint8ClampedArray, DataView],
];

const ERRORS = [Error, TypeError, RangeError, SyntaxError, URIError, EvalError, ReferenceError];

const NAMES = ["a", "b", "1", "0", "length", "__proto__", "constructor", "toString", "value"];

const TAGS = ["Product", "Date", "Error", "Map", "Array", "Uint8Array", "Promise"];

class Account {
  name = "one";
  readonly parts: unknown[] = [];

  get size() {
    return this.parts.length;
  }
}

const createLeaves = (random: Random): readonly unknown[] => [
  random(100),
  -0,
  Number.NaN,
  null,
  undefined,
  true,
  "é😀",
  new Date(random(1000)),
  new Date(Number.NaN),
  /a+/gi,
  Object(3),
  Object("text"),
  Object(false),
  new Account(),
  Object.assign(Object.create({ inherited: 1 }), { own: 2 }),
  Object.create(Date.prototype),
  Object.create(null),
];

const refusedValues: readonly (() => unknown)[] = [
  () => () => 1,
  () => Symbol("inner"),
  () => Object(Symbol("boxed")),
  () => Promise.resolve(1),
  () => new WeakMap(),
  () => new WeakSet(),
  () => [1].values(),
  () => new Map([[1, 2]]).entries(),
];

function createError(random: Random) {
  const Type = pick(random, ERRORS);
  const error = new Type("first");

  if (random(3) === 0) Object.assign(error, { code: 4 });
  if (random(3) === 0) {
    // In QML, the prototypes of the engine are read-only, so an assignment of the name fails.
    Object.defineProperty(error, "name", {
      value: pick(random, ["Custom", "AggregateError", "Date", "TypeError"]),
    });
  }

  return error;
}

function createView(random: Random, buffers: ArrayBuffer[]) {
  if (buffers.length === 0 || random(2) === 0) {
    buffers.push(new Uint8Array(Array.from({ length: 32 }, () => random(256))).buffer);
  }

  const Type = pick(random, VIEWS);

  return new Type(pick(random, buffers), random(3) * 8, random(2));
}

function fillObject(random: Random, target: object, parts: readonly unknown[]) {
  for (const part of parts) {
    const name = pick(random, NAMES);

    if (name === "length" && Array.isArray(target)) continue;
    // V4 keeps the first flags of an index that is defined again, and Bun copies a hidden index of a list. So an index is never hidden.
    Object.defineProperty(target, name, {
      value: part,
      enumerable: random(6) !== 0 || name === "0" || name === "1",
      configurable: true,
      writable: true,
    });
  }

  if (random(4) === 0) Object.defineProperty(target, TAG, { value: 1, enumerable: true });
  if (random(4) === 0) {
    Object.defineProperty(target, Symbol.toStringTag, { get: () => pick(random, TAGS) });
  }

  return target;
}

/** A value with parts that occur more than once, and that can hold itself. */
function createGraph(random: Random) {
  const known: unknown[] = [];
  const buffers: ArrayBuffer[] = [];

  const create = (depth: number): unknown => {
    if (known.length > 0 && random(5) === 0) return pick(random, known);
    if (random(70) === 0) return pick(random, refusedValues)();
    if (depth === 0) return pick(random, createLeaves(random));

    const createParts = () => Array.from({ length: random(4) }, () => create(depth - 1));
    const kind = random(7);

    if (kind === 0) return keep(createError(random));
    if (kind === 1) return keep(createView(random, buffers));

    const target = pick(random, [() => ({}), () => [], () => new Map(), () => new Set()])();

    keep(target);

    const parts = createParts();

    if (target instanceof Map) parts.forEach((part, index) => target.set(part, parts[index + 1]));
    else if (target instanceof Set) parts.forEach((part) => target.add(part));
    else fillObject(random, target, parts);

    return target;
  };

  const keep = (value: object) => {
    known.push(value);

    return value;
  };

  return create(4);
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The type of an object and its data that is not in a property. */
function describeData(value: object, describe: (part: unknown) => unknown): unknown[] {
  if (value instanceof Error) {
    const type = ERRORS.findIndex((Type) => Object.getPrototypeOf(value) === Type.prototype);

    return ["error", type, value.name, value.message];
  }

  if (ArrayBuffer.isView(value)) {
    const bytes = Array.from(new Uint8Array(value.buffer)).join();
    const index = VIEWS.findIndex((Type) => value instanceof Type);

    return ["view", index, value.byteOffset, value.byteLength, describe(value.buffer), bytes];
  }

  if (value instanceof Map) return ["Map", Array.from(value).map((entry) => entry.map(describe))];
  if (value instanceof Set) return ["Set", Array.from(value).map(describe)];
  if (Array.isArray(value)) return ["Array", value.length];
  if (Object.getPrototypeOf(value) === Date.prototype) {
    return ["Date", attempt(() => String(Date.prototype.getTime.call(value)))];
  }
  if (value instanceof RegExp) return ["RegExp", value.source, value.flags, value.lastIndex];
  if (value instanceof Number || value instanceof String || value instanceof Boolean) {
    return ["box", typeof value.valueOf(), String(value.valueOf())];
  }

  return [Object.getPrototypeOf(value) === Object.prototype ? "Object" : "other"];
}

/** All data of a value. An object that occurs again is a number. */
function describeGraph(graph: unknown) {
  const known: unknown[] = [];

  const describe = (value: unknown): unknown => {
    if (!isObject(value)) return Object.is(value, -0) ? "-0" : `${typeof value} ${String(value)}`;

    const index = known.indexOf(value);

    if (index !== -1) return index;
    known.push(value);

    const data = describeData(value, describe);

    const [type] = data;

    // The cause of an error is in `clone.test.ts`, because Bun does not copy it.
    if (["error", "view", "Map", "Set"].includes(type as string)) return data;

    return [
      ...data,
      ...Object.keys(value).map((name) => [
        name,
        describe(Object.getOwnPropertyDescriptor(value, name)?.value),
      ]),
    ];
  };

  return describe(graph);
}

/** The keys of the object and of its parts. The name of the function is a value here, so the build cannot replace the call. */
function readAllKeys(graph: unknown) {
  const readKeys = Reflect["ownKeys".slice() as "ownKeys"];
  const known: object[] = [];

  const visit = (value: unknown): unknown => {
    if (!isObject(value) || known.includes(value)) return 0;
    known.push(value);

    return readKeys(value).map((key) => [
      String(key),
      visit(Reflect.getOwnPropertyDescriptor(value, key)?.value),
    ]);
  };

  return JSON.stringify(visit(graph));
}

function readCase(seed: number) {
  const graph = createGraph(createRandom(seed));
  const keys = readAllKeys(graph);

  const copy = attempt(() => {
    const value = structuredClone(graph);

    return [isObject(graph) && value === graph, describeGraph(value)];
  });

  return JSON.stringify([keys === readAllKeys(graph), copy]);
}

function createTagged(tag: unknown) {
  let count = 0;

  const value = {
    id: 1,
    get [Symbol.toStringTag]() {
      count += 1;

      return tag as string;
    },
  };

  return [structuredClone(value).id, count];
}

/** Runs a function while a global has another value. */
function withGlobal(
  name: "Map" | "Set" | "structuredClone",
  value: unknown,
  run: () => unknown,
) {
  const owner: Record<string, unknown> = globalThis as never;
  const { [name]: kept } = owner;

  owner[name] = value;

  try {
    return run();
  } finally {
    owner[name] = kept;
  }
}

export const cloneChecks: Readonly<Record<string, () => unknown>> = {
  // This check is the first one, because a clone could also read the globals only one time.
  "a clone does not use a global that the app changes": () => {
    const clone = structuredClone;

    const fail = () => {
      throw new Error("test global");
    };

    const read = () => attempt(() => clone({ a: [new Date(5)], b: /a/g, c: new Error("one") }));

    return [
      withGlobal("Map", fail, read),
      withGlobal("Set", fail, read),
      withGlobal("structuredClone", () => "other", read),
      read(),
    ].map(describeGraph);
  },
  "a clone of each type of value": () => Array.from({ length: 1500 }, (_, index) => readCase(index)),
  "a clone reads each getter one time": () => {
    let count = 0;

    const copy = structuredClone({
      get next() {
        count += 1;

        return count;
      },
    });

    return [copy, count];
  },
  "a clone of an object with a type name": () => TAGS.map(createTagged),
  "a clone of a collection has the classes of the app": () => {
    const key = { a: 1 };
    const copy = structuredClone({ map: new Map([[key, key]]), set: new Set([key]) });
    const [entry] = copy.map;

    return [
      copy.map instanceof Map,
      copy.set instanceof Set,
      entry?.[0] === entry?.[1] && copy.set.has(entry?.[0] as typeof key),
      copy.map.has(key),
    ];
  },
  "a clone needs a value": () => [
    attempt(() => (structuredClone as () => unknown)()),
    String(structuredClone(undefined)),
  ],
};
