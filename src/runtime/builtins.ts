// Qt 5.15 stops at ES2016. Its standard prototypes accept a new method, but the methods they already have are read-only. So this file adds only what is missing.

type Method = (this: never, ...values: never[]) => unknown;

function addMethods(target: object, methods: Readonly<Record<string, Method>>) {
  for (const [name, method] of Object.entries(methods)) {
    if (name in target) continue;
    Object.defineProperty(target, name, { value: method, writable: true, configurable: true });
  }
}

function computeIndex(length: number, index: number) {
  const whole = Math.trunc(index) || 0;

  return whole < 0 ? length + whole : whole;
}

addMethods(Object, {
  fromEntries: (entries: Iterable<readonly [PropertyKey, unknown]>) => {
    const record: Record<PropertyKey, unknown> = {};

    for (const [key, value] of entries) record[key] = value;

    return record;
  },
  hasOwn: (target: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(target, key),
});

function addValues(flattened: unknown[], values: readonly unknown[], depth: number) {
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];

    if (depth >= 1 && Array.isArray(value)) addValues(flattened, value, depth - 1);
    else flattened.push(value);
  }
}

addMethods(Array.prototype, {
  at(this: readonly unknown[], index: number) {
    return this[computeIndex(this.length, index)];
  },
  flat(this: readonly unknown[], depth = 1) {
    const flattened: unknown[] = [];

    addValues(flattened, this, depth);

    return flattened;
  },
  flatMap(
    this: readonly unknown[],
    map: (value: unknown, index: number, list: readonly unknown[]) => unknown,
  ) {
    const flattened: unknown[] = [];

    for (let index = 0; index < this.length; index += 1) {
      const value = map(this[index], index, this);

      if (Array.isArray(value)) addValues(flattened, value, 0);
      else flattened.push(value);
    }

    return flattened;
  },
  findLast(this: readonly unknown[], match: (value: unknown, index: number) => boolean) {
    for (let index = this.length - 1; index >= 0; index -= 1) {
      if (match(this[index], index)) return this[index];
    }

    return undefined;
  },
  findLastIndex(this: readonly unknown[], match: (value: unknown, index: number) => boolean) {
    for (let index = this.length - 1; index >= 0; index -= 1) {
      if (match(this[index], index)) return index;
    }

    return -1;
  },
  toSorted(this: readonly unknown[], compare?: (one: unknown, other: unknown) => number) {
    return [...this].sort(compare);
  },
  toSpliced(this: readonly unknown[], start: number, count: number, ...added: unknown[]) {
    const copy = [...this];

    copy.splice(start, count, ...added);

    return copy;
  },
  toReversed(this: readonly unknown[]) {
    return [...this].reverse();
  },
});

addMethods(String.prototype, {
  at(this: string, index: number) {
    return this[computeIndex(this.length, index)];
  },
  replaceAll(this: string, pattern: string | RegExp, replacement: string) {
    if (pattern instanceof RegExp) {
      if (!pattern.global) throw new TypeError("replaceAll needs a global regular expression.");

      return this.replace(pattern, replacement);
    }

    const literal = pattern.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");

    return this.replace(new RegExp(literal, "g"), replacement);
  },
  matchAll(this: string, pattern: RegExp) {
    if (!pattern.global) throw new TypeError("matchAll needs a global regular expression.");
    const matches: RegExpExecArray[] = [];
    const { lastIndex } = pattern;

    let match = pattern.exec(this);

    while (match !== null) {
      matches.push(match);

      if (match[0] === "") pattern.lastIndex += 1;
      match = pattern.exec(this);
    }

    pattern.lastIndex = lastIndex;

    return matches[Symbol.iterator]();
  },
  trimStart(this: string) {
    return this.replace(/^\s+/, "");
  },
  trimEnd(this: string) {
    return this.replace(/\s+$/, "");
  },
});

addMethods(Promise, {
  allSettled: (promises: Iterable<unknown>) =>
    Promise.all(
      Array.from(promises, (promise) =>
        Promise.resolve(promise).then(
          (value) => ({ status: "fulfilled", value }),
          (error) => ({ status: "rejected", reason: error }),
        ),
      ),
    ),
});

addMethods(Promise.prototype, {
  finally(this: Promise<unknown>, run: () => void) {
    return this.then(
      (value) => Promise.resolve(run()).then(() => value),
      (error) =>
        Promise.resolve(run()).then(() => {
          throw error;
        }),
    );
  },
});
