// Qt 5.15 stops at ES2016. Its standard prototypes accept a new method, but the methods they already have are read-only. So this file adds only what is missing. The methods of arrays are in `arrays.ts`.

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

    for (const [key, value] of entries) {
      // An assignment to `__proto__` changes the prototype, and an object can also become this name.
      if (typeof key === "string" && key !== "__proto__") record[key] = value;
      else Object.defineProperty(record, key, { value, writable: true, enumerable: true, configurable: true });
    }

    return record;
  },
  hasOwn: (target: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(target, key),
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

// esbuild converts `for await` to code that uses this same symbol when the engine has no `Symbol.asyncIterator`.
if (!("asyncIterator" in (Symbol as object))) {
  Object.defineProperty(Symbol, "asyncIterator", { value: Symbol.for("Symbol.asyncIterator") });
}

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
