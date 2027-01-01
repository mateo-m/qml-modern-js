import { createLazyObject } from "qml-modern-js/runtime";
import * as z from "zod";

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

const wait = (delayMs: number) => new Promise((resolve) => setTimeout(resolve, delayMs));

async function* countTo(last: number) {
  for (let next = 1; next <= last; next += 1) {
    await wait(1);
    yield next;
  }
}

const userSchema = z.object({
  name: z.string().trim().min(1),
  age: z.int().min(0).optional(),
  tags: z.array(z.string()).default([]),
  role: z.enum(["reader", "writer"]).default("reader"),
  site: z.url().optional(),
  born: z.union([z.iso.date(), z.iso.datetime()]).optional(),
});

const treeSchema = z.strictObject({
  users: z.array(userSchema),
  byName: z.record(z.string(), userSchema).optional(),
  kind: z.discriminatedUnion("type", [
    z.object({ type: z.literal("one"), value: z.number() }),
    z.object({ type: z.literal("many"), values: z.tuple([z.string(), z.boolean()]) }),
  ]),
});

const readTree = (input: unknown) => {
  const read = treeSchema.safeParse(input);

  return read.success ? read.data : read.error.issues;
};

const BYTES = [0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80, 0xff, 0x62];

/** Each check gives a value that JSON can hold. The value in Qt must be the value in Bun. */
export const checks: Readonly<Record<string, () => unknown>> = {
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
  "text and bytes": () => [
    [...new TextEncoder().encode("aé€😀")],
    new TextDecoder().decode(new Uint8Array(BYTES)),
    btoa("abc"),
    atob("YWJj"),
  ],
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
  "Zod reads a good value": () =>
    readTree({
      users: [{ name: " Ada ", age: 36, site: "https://example.org" }, { name: "Bo", tags: ["x"] }],
      byName: { ada: { name: "Ada", role: "writer", born: "1815-12-10" } },
      kind: { type: "many", values: ["a", true] },
    }),
  "a compiled Zod schema reads a list": () => {
    const schema = z.compile(
      z.array(z.object({ id: z.number(), name: z.string().optional(), on: z.boolean().default(true) })),
    );

    return [
      schema.parse([{ id: 1 }, { id: 2, name: "two", on: false }]),
      schema.safeParse([{ id: "1" }]).error?.issues,
    ];
  },
  "a lazy Zod schema works alone and in other schemas": () => {
    let made = 0;

    const nameSchema = createLazyObject(() => {
      made += 1;

      return z.object({ name: z.string().min(1) });
    });

    const listSchema = createLazyObject(() => z.array(nameSchema.extend({ age: z.number().optional() })));
    const before = made;

    return [
      before,
      listSchema.parse([{ name: "Ada", age: 36 }, { name: "Bo" }]),
      nameSchema.safeParse({ name: "" }).error?.issues,
      z.object({ first: nameSchema, rest: z.array(nameSchema).default([]) }).parse({ first: { name: "Cy" } }),
      nameSchema instanceof z.ZodObject,
      made,
    ];
  },
  "Zod names each problem": () =>
    readTree({
      users: [{ name: "", age: 1.5, site: "bad" }, { tags: "x" }],
      kind: { type: "none" },
      extra: 1,
    }),
};
