import { createLazy } from "qml-modern-js/runtime";
import * as z from "zod";

import { cloneChecks } from "./clone.ts";
import { iterationChecks } from "./iteration.ts";
import { attempt } from "./random.ts";
import { reflectionChecks } from "./reflection.ts";
import { color } from "./weak-map-basic-detection.js";
import { zodChecks } from "./zod.ts";

class Counter {
  static #made = 0;
  #count = 0;
  readonly label = "counter";

  constructor(start: number) {
    this.#count = start;
    Counter.#made += 1;
  }

  static isCounter(value: object) {
    return #count in value;
  }

  static get made() {
    return Counter.#made;
  }

  get #double() {
    return this.#count * 2;
  }

  #add(step: number) {
    this.#count += step;

    return this;
  }

  grow(step: number) {
    return this.#add(step).#double;
  }
}

class NamedCounter extends Counter {
  #name = "named";

  read = () => {
    if (this.#name !== "") return `${this.#name} ${this.grow(1)}`;

    return "";
  };
}

class Shape {
  readonly #sides = [1, 2, 3];

  // Qt 5.15 rejects a `const` that has the name of the getter around it.
  get sides() {
    const sides = this.#sides.map((side) => side * 2);

    return sides;
  }
}

class Point {
  x: number;
  #moves = 0;
  read = () => [this.x, this.#moves];

  constructor(x: number) {
    this.x = x;
  }

  move() {
    this.x += 1;
    this.#moves += 1;
  }
}

const makeValue = (value: number) => value;

class Store {
  kept = 0;
  readonly reads: string[] = [];

  get item() {
    this.reads.push("get");

    return 9;
  }

  set item(value: number) {
    this.reads.push(`set ${value}`);
    this.kept = value;
  }
}

/** Each method gives the value of an assignment to a property of the class that it extends. */
class ChildStore extends Store {
  writeCall() {
    return (super.item = makeValue(42));
  }

  writeKey(readKey: () => "item") {
    return (super[readKey()] = makeValue(43));
  }

  writeVariable() {
    const value = (super.item = 44);

    return value;
  }

  writeSum() {
    return (super.item += makeValue(1));
  }

  writeStep() {
    return [++super.item, super.item--];
  }
}

class NamedEncoder extends TextEncoder {
  countBytes(text: string) {
    return this.encode(text).length;
  }
}

class NamedDecoder extends TextDecoder {
  readFirst(bytes: Uint8Array) {
    return this.decode(bytes).charAt(0);
  }
}

function readError(run: () => unknown) {
  try {
    return run();
  } catch (error) {
    return (error as Error).message;
  }
}

function readErrorName(run: () => unknown) {
  try {
    return run();
  } catch (error) {
    return (error as Error).name;
  }
}

const wait = (delayMs: number) => new Promise((resolve) => setTimeout(resolve, delayMs));

async function* countTo(last: number) {
  for (let next = 1; next <= last; next += 1) {
    await wait(1);
    yield next;
  }
}

const BYTES = [0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80, 0xff, 0x62];

/** Each check gives a value that JSON can hold. The value in Qt must be the value in Bun. */
export const checks: Readonly<Record<string, () => unknown>> = {
  ...reflectionChecks,
  ...cloneChecks,
  ...iterationChecks,
  "private fields, methods, and accessors": () => {
    const counter = new NamedCounter(4);
    const { read } = counter;

    return [counter.grow(2), read(), Counter.made, counter.label];
  },
  "`in` with a private name": () => [Counter.isCounter(new Counter(1)), Counter.isCounter({})],
  "a constant with the name of its getter": () => new Shape().sides,
  "`for...of` on each type of source": () => {
    const seen: unknown[] = [];

    for (const item of [1, 2]) seen.push(item);
    for (const [key, value] of new Map([["a", 1]])) seen.push(key, value);
    for (const item of new Set(["b", "b"])) seen.push(item);
    for (const letter of "é😀") seen.push(letter);
    for (const [index, item] of ["c"].entries()) seen.push(index, item);
    for (const key in { d: 1 }) seen.push(key);

    return seen;
  },
  "spread and rest": () => {
    const add = (...values: number[]) => values.reduce((sum, value) => sum + value, 0);
    const { first, ...others } = { first: 1, second: 2, ...{ third: 3 } };

    return [add(...new Set([1, 2, 3])), first, others, [...[1], ...new Map([[2, 3]]).keys()]];
  },
  "patterns with defaults": () => {
    const swap = ([one, other] = [1, 2]) => [other, one];
    const read = ({ list: [head = 0, ...tail] = [5, 6] }: { list?: number[] }) => [head, tail];

    return [swap(), swap([3, 4]), read({}), read({ list: [7, 8, 9] })];
  },
  "optional access and default operators": () => {
    const box: { value?: { list?: number[] }; count?: number } = {};

    box.count ??= 3;

    return [box.value?.list?.[0] ?? "none", box.count, 2 ** 10];
  },
  "RegExp with the u flag finds a match that is not at the start": () => [
    /a/u.exec("ba")?.index,
    "a b c".replace(/ /gu, "_"),
    "L’Été, 2024".replace(/[^\p{L}\p{N}]+/gu, " "),
    "one 👍 two".replace(/\p{Extended_Pictographic}/gu, "ok"),
    "a👍b".match(/./gu)?.length,
    "x É".search(/é/iu),
    [..."a1b22".matchAll(/\d+/gu)].map(([digits]) => digits),
    "a, b;c".split(/[,;]\s*/u),
  ],
  "RegExp with named groups, dotAll, and Unicode classes": () => {
    const date = /(?<year>\d{4})-(?<month>\d{2})/.exec("in 2024-05");

    return [
      date?.groups?.year,
      /a.b/s.test("a\nb"),
      /^\p{L}+/u.exec("Été 2024")?.[0],
      "a-b_c".replace(/(\w)-(\w)/, "$2-$1"),
      /^[ -/]+$/.test("!"),
      [..."a1b2".matchAll(/[a-z](\d)/g)].map((match) => match[1]),
    ];
  },
  "Map and Set": () => {
    const key = {};
    const map = new Map<unknown, unknown>([[key, 1], [Number.NaN, 2], ["a", 3]]);
    const set = new Set([1, 2, 1]);

    map.delete("a");
    map.set(0, "zero");

    return [map.get(key), map.get(Number.NaN), map.get(-0), map.size, [...set], [...map.values()]];
  },
  "WeakMap and WeakSet": () => {
    const key = {};
    const frozen = Object.freeze({});
    const map = new WeakMap<object, number>([[key, 1], [frozen, 2]]);
    const set = new WeakSet([key]);

    for (let index = 0; index < 2000; index += 1) map.set({}, index);

    return [map.get(key), map.get(frozen), map.has({}), set.has(key), set.has(frozen)];
  },
  "a proxy that throws for an unknown name, as a key": () => {
    let isStrict = true;
    const key = new Proxy({ id: 1 }, {
      getOwnPropertyDescriptor: (target, name) => {
        if (isStrict) throw new TypeError("No access.");

        return Reflect.getOwnPropertyDescriptor(target, name);
      },
    });
    const map = new Map([[key, 1]]);
    const weak = new WeakMap([[key, 2]]);
    const set = new Set([key, key]);
    const first = [map.set(key, 3).size, map.get(key), weak.get(key), set.size];

    isStrict = false;
    new WeakSet([key]);

    return [first, map.set(key, 4).size, map.get(key), weak.get(key), set.add(key).size];
  },
  "a list without an iterator in Array.from": () => [
    Array.from(Object.assign([1, 2], { [Symbol.iterator]: undefined }), (one: number) => one * 2),
    Array.from(new DataView(new ArrayBuffer(4)) as never),
  ],
  "structuredClone of a longer buffer and of an error with a getter": () => {
    class Longer extends ArrayBuffer {
      constructor(length: number) {
        super(length + 1);
      }
    }

    const error = new Error("outer");

    Object.defineProperty(error, "cause", {
      get: () => {
        throw new Error("The cause was read.");
      },
    });

    const copy = structuredClone([new Longer(3), error] as const);

    return [copy[0].byteLength, copy[0] instanceof Longer, copy[1].message];
  },
  "a value property that becomes a getter": () => {
    const box = { value: 1 };

    Object.defineProperty(box, "value", { get: () => 2, configurable: true, enumerable: true });

    return box.value;
  },
  "methods newer than ES2016": () => [
    Object.fromEntries([["a", 1]]),
    Object.entries({ b: 2 }),
    [1, [2, [3]]].flat(),
    [1, 2].flatMap((value) => [value, value]),
    [1, 2, 3].at(-1),
    [3, 1, 2].toSorted(),
    [1, 2, 3].findLast((value) => value < 3),
    [1, 2, 3, 2].findLastIndex((value) => value === 2),
    [1, 2, 3].toSpliced(1, 1, 9, 8),
    [1, 2, 3].toReversed(),
    "abc".at(-1),
    { at: (index: number) => `own ${index}` }.at(1),
    [[1], [2]].flatMap((value) => value).flat(),
    "7".padStart(3, "0"),
    " a ".trimEnd(),
    "a-b-a".replaceAll("a", "c"),
    Object.hasOwn({ a: 1 }, "a"),
  ],
  "URL and URLSearchParams": () => {
    const url = new URL("../b?x=1&y=é#top", "https://example.org:8443/a/c/");

    url.searchParams.set("x", "a b");
    url.searchParams.append("z", "2");

    return [url.href, url.host, url.pathname, [...url.searchParams], URL.parse("bad")];
  },
  Intl: () => [
    new Intl.DisplayNames(["en"], { type: "language" }).of("pt-BR"),
    new Intl.DisplayNames(["en"], { type: "region" }).of("JP"),
    new Intl.PluralRules("en").select(1),
    new Intl.NumberFormat("en", { minimumFractionDigits: 1 }).format(8),
    new Intl.Locale("zh-TW").maximize().script,
    new Intl.ListFormat("en", { type: "unit" }).format(["a", "b"]),
    new Intl.ListFormat("en").format(["a", "b", "c"]),
  ],
  "options that Intl.ListFormat does not know": () =>
    [{ style: "tiny" }, { type: "and" }, { localeMatcher: "any" }, { style: "" }, { type: undefined }].map(
      (options) =>
        attempt(() => new Intl.ListFormat("en", options as Intl.ListFormatOptions).format(["a", "b"])),
    ),
  "text and bytes": () => [
    [...new TextEncoder().encode("aé€😀")],
    new TextDecoder().decode(new Uint8Array(BYTES)),
    btoa("abc"),
    atob("YWJj"),
  ],
  "the classes for text are the real ones": () => {
    const encoder = new NamedEncoder();
    const decoder = new NamedDecoder("utf-16le", { fatal: true });

    return [
      encoder.countBytes("abc"),
      encoder instanceof TextEncoder,
      decoder.readFirst(new Uint8Array([104, 0])),
      [decoder.encoding, decoder.fatal],
      [typeof TextEncoder.prototype.encode, typeof TextDecoder.prototype.decode],
      TextEncoder.prototype.encode.call(new TextEncoder(), "a").length,
      new TextEncoder().constructor === TextEncoder,
    ];
  },
  "a call for base64 without a value, and with a symbol": () => {
    const callers = [btoa, atob] as unknown as readonly ((...values: unknown[]) => unknown)[];

    return callers.map((call) => [
      attempt(() => call()),
      attempt(() => call(Symbol("x"))),
      attempt(() => call(null)),
    ]);
  },
  "the value of an assignment to `super`": () => {
    const keys: string[] = [];
    const store = new ChildStore();

    const readKey = () => {
      keys.push("key");

      return "item" as const;
    };

    return [
      store.writeCall(),
      store.writeKey(readKey),
      store.writeVariable(),
      store.writeSum(),
      store.writeStep(),
      store.kept,
      keys,
      store.reads,
    ];
  },
  "text from the codes in a typed array": () =>
    String.fromCharCode.apply(null, new Uint8Array([72, 105]) as unknown as number[]),
  "base64 as the platform reads it": () =>
    ["YQ", " Y Q = = ", "a", "YQ=", "*", "/+8="].map((text) => {
      try {
        return atob(text);
      } catch {
        return null;
      }
    }),
  "the names of an object with a getter": () => {
    const seen: string[] = [];

    const box = {
      name: "box",
      get size() {
        seen.push("getter");

        return 1;
      },
    };

    for (const name in box) seen.push(name);

    return seen;
  },
  "functions that a loop makes in one of its rounds": () => {
    const reads: (() => string)[] = [];

    for (const name of ["a", "b", "c"]) {
      const text = name + name;

      if (name !== "b") reads.push(() => text);
    }

    return reads.map((read) => read());
  },
  "errors with a new name": () => {
    const error = new Error("first");

    error.name = "ReadError";
    error.message = "second";

    return [String(error), error instanceof Error, new TypeError("no") instanceof Error];
  },
  "AbortController and AbortSignal": () => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal]);
    const seen: string[] = [];

    signal.addEventListener("abort", () => seen.push("abort"));
    controller.abort();

    return [signal.aborted, seen];
  },
  "the event of an AbortSignal, also after an error in a listener": () => {
    const controller = new AbortController();
    const { signal } = controller;
    const seen: unknown[] = [];

    signal.addEventListener("abort", () => {
      throw new Error("This error is a part of the test");
    });
    signal.addEventListener("abort", function (this: AbortSignal, event) {
      seen.push(this === signal, event.currentTarget === signal, (event.target as AbortSignal).reason.name);
    });
    controller.abort();

    return seen;
  },
  "structuredClone and globalThis": () => {
    const list = { items: [1] };
    const copy = structuredClone(list);

    copy.items.push(2);

    return [list, copy, typeof globalThis.crypto.getRandomValues, typeof globalThis.navigator.userAgent];
  },
  "structuredClone keeps the types of its values": () => {
    const source = {
      map: new Map([["a", new Set([1, 2])]]),
      date: new Date(5),
      bytes: new Uint8Array([1, 2]),
      pattern: /a\/b/gi,
      error: new TypeError("bad"),
      none: undefined,
      self: undefined as unknown,
    };

    source.self = source;

    const copy = structuredClone(source);

    return [
      copy !== source && copy.self === copy,
      copy.map instanceof Map && copy.map.get("a")?.has(2),
      copy.date instanceof Date && copy.date.getTime(),
      copy.bytes instanceof Uint8Array && copy.bytes[1],
      copy.pattern.test("A/B"),
      copy.error instanceof TypeError && copy.error.message,
      "none" in copy,
    ];
  },
  "a lazy value is made once, and it is the value itself": () => {
    let made = 0;

    const getPoint = createLazy(() => {
      made += 1;

      return new Point(made);
    });

    const before = made;
    const point = getPoint();

    point.move();

    return [before, point instanceof Point, Object.keys(point).includes("x"), point.read(), getPoint() === point, made];
  },
  "a lazy value that fails is made again, and one that reads itself throws": () => {
    let tries = 0;

    const getWord = createLazy(() => {
      tries += 1;
      if (tries === 1) throw new Error("first");

      return "word";
    });

    const getLoop: () => number = createLazy(() => getLoop() + 1);

    return [readError(getWord), getWord(), tries, readError(getLoop)];
  },
  "structuredClone reads a getter once, and it does not change its input": () => {
    let reads = 0;

    const source = {
      get count() {
        reads += 1;

        return reads;
      },
      inner: {},
    };

    const copy = structuredClone(source);

    return [
      copy.count,
      reads,
      Reflect.ownKeys(source).length,
      Object.getOwnPropertySymbols(source.inner).length,
      Object.keys(Object.getOwnPropertyDescriptors(source.inner)),
    ];
  },
  "structuredClone keeps the bytes that views share": () => {
    const bytes = new Uint8Array([2, 4, 6, 8]);
    const source = { bytes, part: bytes.subarray(1, 3), view: new DataView(bytes.buffer, 2, 1), list: [bytes.buffer, bytes.buffer] };
    const copy = structuredClone(source);

    copy.part[0] = 99;

    return [
      [copy.part.byteOffset, copy.part.length, copy.bytes[1], bytes[1]],
      [copy.view.byteOffset, copy.view.byteLength, copy.view.getUint8(0)],
      [copy.list[0] === copy.list[1], copy.list[0] === copy.bytes.buffer, copy.list[0] === bytes.buffer],
    ];
  },
  "structuredClone keeps empty places, other keys of an array, and -0": () => {
    const list = Object.assign([] as number[], { 3: 1, extra: 5 });
    const copy = structuredClone(list) as typeof list;

    return [copy.length, 0 in copy, copy[3], copy.extra, structuredClone([0, -0]).map((value) => 1 / value > 0)];
  },
  "structuredClone keeps an error with the name of another class": () => {
    const error = new Error("bad");

    error.name = "Date";

    const copy = structuredClone(error);

    return [copy instanceof Error, copy.message, copy.name];
  },
  "structuredClone rejects what it cannot copy": () =>
    [Promise.resolve(1), () => 1, Symbol("a"), new WeakMap(), { inner: () => 1 }].map((value) => {
      try {
        return structuredClone(value);
      } catch (error) {
        return (error as Error).name;
      }
    }),
  "a key of a Map or a WeakMap shows no new names": () => {
    const key = { name: "key" };
    const maps = [new Map([[key, 1]]), new WeakMap([[key, 2]]), new Set([key]), new WeakSet([key])];

    return [
      maps.length,
      Reflect.ownKeys(key),
      Object.getOwnPropertySymbols(key).length,
      Reflect.ownKeys(Object.getOwnPropertyDescriptors(key)),
      Object.getOwnPropertySymbols({ ...key }).length,
      Object.getOwnPropertySymbols(Object.assign({}, key)).length,
    ];
  },
  "String.fromCharCode.apply with each kind of list": () => {
    const { apply } = String.fromCharCode;
    const join = (codes: unknown) => String.fromCharCode.apply(null, codes as number[]);

    return [
      typeof apply,
      (String.fromCharCode.apply as (self: null) => string)(null),
      join(null),
      join(undefined),
      join([65, 66]),
      join(new Uint8Array([65, 66])),
      join({ length: 1, 0: 67 }),
    ];
  },
  "a loop reads only the items that it needs": () => {
    const seen: unknown[] = [];

    function* countUp() {
      try {
        for (let next = 1; ; next += 1) {
          seen.push(`make ${next}`);
          yield next;
        }
      } finally {
        seen.push("closed");
      }
    }

    for (const value of countUp()) {
      if (value === 2) continue;
      seen.push(value);
      if (value === 3) break;
    }

    const findFirst = () => {
      for (const value of countUp()) return value;

      return 0;
    };

    seen.push(findFirst());

    outer: for (const first of countUp()) {
      for (const second of countUp()) {
        if (second > first) continue outer;
        if (first === 2) break outer;
      }
    }

    try {
      for (const value of countUp()) throw new Error(`stop ${value}`);
    } catch (error) {
      seen.push((error as Error).message);
    }

    return seen;
  },
  "a loop that reads the iterator of the loop around it": () => {
    const words = ["(", "a", "b", ")", "c"];
    const seen: string[] = [];

    class Reader {
      tokens = {
        next: () => (words.length > 0 ? { done: false, value: words.shift() } : { done: true, value: undefined }),
        [Symbol.iterator]() {
          return this;
        },
      };

      read(depth: number) {
        for (const word of this.tokens as Iterable<string>) {
          if (word === ")") return;
          if (word === "(") this.read(depth + 1);
          else seen.push(`${word}${depth}`);
        }
      }
    }

    new Reader().read(0);

    return seen;
  },
  "an iterator that fails is not closed": () => {
    const seen: string[] = [];

    const source: Iterable<number> = {
      [Symbol.iterator]: () => ({
        next: () => {
          throw new Error("no item");
        },
        return: () => {
          seen.push("closed");

          return { done: true, value: undefined };
        },
      }),
    };

    try {
      for (const value of source) seen.push(String(value));
    } catch (error) {
      seen.push((error as Error).message);
    }

    return seen;
  },
  "a file of the app with the name of a core-js file": () => color,
  "the classes of globalThis are the ones of the app": () => [
    globalThis.Map === Map,
    globalThis.Set === Set,
    globalThis.WeakMap === WeakMap,
    globalThis.WeakSet === WeakSet,
  ],
  "Intl.ListFormat reads each iterable, and only strings": () => {
    const list = new Intl.ListFormat("en");
    const format = (items?: unknown) => list.format(items as Iterable<string>);

    return [format(new Set(["a", "b"])), format("xyz"), format(), readErrorName(() => format(["a", 2])), readErrorName(() => format([undefined]))];
  },
  "atob and btoa read each value as text": () => {
    const box = { valueOf: () => "ABC", toString: () => "XYZ" };
    const read = (value: unknown) => [btoa(value as string), [...atob(value as string)].map((letter) => letter.charCodeAt(0))];

    return [btoa(box as unknown as string), read(1234), read(null), read(true)];
  },
  "TextDecoder reads broken bytes as the platform does": () => {
    const parts = [0x41, 0x7f, 0x80, 0x9f, 0xa0, 0xbf, 0xc1, 0xc3, 0xe0, 0xe2, 0xed, 0xef, 0xf0, 0xf4];
    const decoder = new TextDecoder();
    let seed = 1;

    const readCodes = (bytes: readonly number[]) =>
      decoder.decode(new Uint8Array(bytes)).split("").map((letter) => letter.charCodeAt(0));

    return [
      ...[[0xed, 0xa0, 0x80], [0xe2, 0x82], [0xc0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xf8, 0x88]].map(readCodes),
      ...Array.from({ length: 300 }, () =>
        readCodes(
          Array.from({ length: 12 }, () => {
            seed = (seed * 48_271) % 2_147_483_647;

            return parts[seed % parts.length] ?? 0;
          }),
        ),
      ),
    ];
  },
  "TextDecoder and TextEncoder with their options": () => {
    const mark = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b]);
    const bytes = new Uint8Array([65, 66, 67, 68]);
    const stream = new TextDecoder();
    const long = "aé€😀".repeat(5000);

    return [
      new TextDecoder().decode(mark).length,
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(mark).length,
      readErrorName(() => new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array([0xff]))),
      readErrorName(() => new TextDecoder("none")),
      stream.decode(new Uint8Array([0xe2, 0x82]), { stream: true }) + stream.decode(new Uint8Array([0xac])),
      new TextDecoder("latin1").decode(new Uint8Array([0xe9])),
      new TextDecoder("utf-16le").decode(new Uint8Array([65, 0, 66, 0])),
      [new DataView(bytes.buffer, 1, 2), bytes.subarray(2), bytes.buffer].map((part) => new TextDecoder().decode(part)),
      ["", "é€😀", "a\uD800b"].map((text) => Array.from(new TextEncoder().encode(text))),
      new TextEncoder().encodeInto("é€", new Uint8Array(4)),
      new TextDecoder().decode(new TextEncoder().encode(long)) === long,
    ];
  },
  "random bytes": () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));

    return [bytes.length, new Set(bytes).size > 1];
  },
  "async functions run in order": async () => {
    const seen: string[] = [];

    const run = async (name: string, delayMs: number) => {
      seen.push(`${name} starts`);
      await wait(delayMs);
      seen.push(`${name} ends`);

      return name;
    };

    const names = await Promise.all([run("slow", 120), run("fast", 5)]);

    return [names, seen];
  },
  "tagged templates": () => {
    const seen: TemplateStringsArray[] = [];

    const tag = (texts: TemplateStringsArray, ...values: unknown[]) => {
      seen.push(texts);

      return [texts.join("|"), texts.raw.join("|"), values];
    };

    const read = (value: number) => tag`a\n${value}b${value * 2}`;

    return [read(1), read(2), seen[0] === seen[1], String.raw`\d${1}\w`];
  },
  "setInterval runs until clearInterval": async () => {
    const seen: string[] = [];

    await new Promise<void>((resolve) => {
      const timer = setInterval(
        (name: string) => {
          seen.push(name);

          if (seen.length < 3) return;
          clearInterval(timer);
          resolve();
        },
        5,
        "tick",
      );
    });
    await wait(50);

    return seen;
  },
  "async generators and `finally`": async () => {
    const seen: unknown[] = [];

    try {
      for await (const value of countTo(3)) seen.push(value);
      throw new Error("stop");
    } catch (error) {
      seen.push(error instanceof Error ? error.message : "");
    } finally {
      seen.push("end");
    }

    return seen;
  },
  "an object with its own async iterator": async () => {
    const seen: unknown[] = [];

    const numbers = {
      async *[Symbol.asyncIterator]() {
        yield* countTo(2);
      },
    };

    for await (const value of numbers) seen.push(value);

    return seen;
  },
  "the listeners of an AbortSignal run in their order, and a removed one does not run": () => {
    const controller = new AbortController();
    const { signal } = controller;
    const seen: string[] = [];
    const removed = () => seen.push("removed");

    signal.addEventListener("abort", () => {
      seen.push("first");
      signal.removeEventListener("abort", removed);
    });
    signal.addEventListener("abort", removed);
    signal.onabort = () => seen.push("old onabort");
    signal.addEventListener("abort", { handleEvent: (event) => seen.push(event.type) });
    signal.onabort = () => seen.push("onabort");
    controller.abort();

    return seen;
  },
  "a listener can stop the others, and can leave with another AbortSignal": () => {
    const seen: string[] = [];

    for (const isStopped of [false, true]) {
      const controller = new AbortController();
      const other = new AbortController();
      const { signal } = controller;
      const again = () => seen.push("again");
      const kept = () => seen.push("kept");

      signal.addEventListener("abort", () => seen.push("gone"), { signal: other.signal });
      signal.addEventListener("abort", () => seen.push("own"), { signal });
      signal.addEventListener("abort", kept, { signal: other.signal });
      signal.removeEventListener("abort", kept);
      signal.addEventListener("abort", kept, { once: true });
      other.abort();
      signal.addEventListener("abort", () => seen.push("late"), { signal: other.signal });
      signal.addEventListener("abort", (event) => {
        seen.push("first");
        signal.removeEventListener("abort", again);
        signal.addEventListener("abort", again);
        if (isStopped) event.stopImmediatePropagation();
      });
      signal.addEventListener("abort", again);
      signal.addEventListener("abort", () => seen.push("last"));
      controller.abort();
    }

    return seen;
  },
  "abort listeners with capture": () => {
    const seen: string[] = [];

    for (const stop of ["", "stopPropagation", "stopImmediatePropagation"] as const) {
      const controller = new AbortController();
      const other = new AbortController();
      const { signal } = controller;
      const both = ({ type }: Event) => seen.push(`${type} ${stop}`);
      const kept = () => seen.push("kept");

      signal.addEventListener("abort", both);
      signal.addEventListener("abort", both, true);
      signal.addEventListener("abort", both, { capture: true });
      signal.addEventListener("abort", kept, { capture: true });
      signal.removeEventListener("abort", kept, { capture: false });
      signal.removeEventListener("abort", kept);
      signal.addEventListener("abort", () => seen.push("gone"), { capture: true, signal: other.signal });
      signal.addEventListener("abort", (event) => stop && event[stop](), { capture: true });
      signal.addEventListener("abort", () => seen.push("last capture"), { capture: true });
      other.abort();
      controller.abort();
    }

    return seen;
  },
  "signals from AbortSignal.any": () => {
    const seen: string[] = [];
    const controller = new AbortController();
    const other = new AbortController();
    const { signal } = controller;
    const first = AbortSignal.any([other.signal, signal]);
    const second = AbortSignal.any([first, signal]);
    const tell = (name: string) => () => seen.push([name, signal.aborted, first.aborted, second.aborted].join(" "));

    second.addEventListener("abort", tell("second"));
    first.addEventListener("abort", tell("first"));
    signal.addEventListener("abort", tell("source"));
    signal.addEventListener("abort", (event) => event.stopImmediatePropagation(), { capture: true });
    controller.abort("closed");
    other.abort("late");

    const late = AbortSignal.any([new AbortController().signal, other.signal, signal]);

    return [...seen, first.reason, second.reason, late.aborted, late.reason];
  },
  "the name of an AbortSignal": () => String(new AbortController().signal),
  "a timer that stops": async () => {
    let runs = 0;
    const timer = setTimeout(() => (runs += 1), 5);

    clearTimeout(timer);
    await wait(60);

    return runs;
  },
  "a return keeps what it writes": () => {
    const made: Record<string, number> = {};
    const box: { first?: number; second?: number } = {};
    let last = 0;
    const make = (size: number) => size * 2;
    const read = (key: string) => made[key] ?? (made[key] = make(key.length));
    const readBoth = (isNew: boolean) => (isNew ? (box.first = box.second = make(4)) : 0);

    function keep() {
      return (last = make(5));
    }

    return [read("abc"), readBoth(true), keep(), made, box, last];
  },
  "a lazy Zod schema works alone and in other schemas": () => {
    let made = 0;

    const getNameSchema = createLazy(() => {
      made += 1;

      return z.object({ name: z.string().min(1) });
    });

    const getListSchema = createLazy(() => z.array(getNameSchema().extend({ age: z.number().optional() })));
    const groupSchema = z.object({ first: z.lazy(getNameSchema), rest: z.array(z.lazy(getNameSchema)).default([]) });
    const before = made;

    return [
      before,
      getListSchema().parse([{ name: "Ada", age: 36 }, { name: "Bo" }]),
      getNameSchema().safeParse({ name: "" }).error?.issues,
      groupSchema.parse({ first: { name: "Cy" } }),
      getNameSchema() instanceof z.ZodObject,
      made,
    ];
  },
  ...zodChecks,
};
