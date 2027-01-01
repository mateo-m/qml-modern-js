type Table = { readonly sources: object[]; readonly copies: object[] };

type Tables = { readonly arrays: Table; readonly others: Table };

const createTable = (): Table => ({ sources: [], copies: [] });

// The search goes through the list, because a faster table needs a mark on each object. Two lists take half the time of one.
const findTable = (source: object, { arrays, others }: Tables) =>
  Array.isArray(source) ? arrays : others;

function keepCopy<Copy extends object>(source: object, copy: Copy, tables: Tables) {
  const { sources, copies } = findTable(source, tables);

  sources.push(source);
  copies.push(copy);

  return copy;
}

function createCloneError(value: unknown) {
  const error = new Error(`This ${typeof value} cannot be cloned.`);

  error.name = "DataCloneError";

  return Object.defineProperty(error, "code", { value: 25 });
}

/** Gives undefined when a method of the engine rejects its object. An object can have the prototype of a date, and not be one. */
function tryRead<Value>(read: () => Value) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

const readGetter = (prototype: object, name: PropertyKey, source: object): unknown =>
  Reflect.getOwnPropertyDescriptor(prototype, name)?.get?.call(source);

const isIterator = (source: object) =>
  "next" in source &&
  [Object.getPrototypeOf([].values()), new Map().values()].some((iterator) =>
    Object.getPrototypeOf(iterator).isPrototypeOf(source),
  );

const isClosed = (source: object) =>
  [Symbol, Promise, WeakMap, WeakSet].some((type) => source instanceof type) ||
  (typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer) ||
  isIterator(source);

function copyView(source: ArrayBufferView, tables: Tables) {
  const types = [
    ...[Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array],
    ...[Uint32Array, Float32Array, Float64Array],
  ];

  const typedPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);
  const name = readGetter(typedPrototype, Symbol.toStringTag, source);
  const Type = types.find((type) => type.name === name);
  const prototype = Type === undefined ? DataView.prototype : typedPrototype;
  const buffer = copyValue(readGetter(prototype, "buffer", source), tables) as ArrayBuffer;
  const offset = readGetter(prototype, "byteOffset", source) as number;
  const length = readGetter(prototype, Type ? "length" : "byteLength", source) as number;

  const copy = Type ? new Type(buffer, offset, length) : new DataView(buffer, offset, length);

  return keepCopy(source, copy, tables);
}

function copyError(source: Error, tables: Tables) {
  const types = [EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError];
  const { name } = source;
  const Type = types.find((type) => type.name === name) ?? Error;
  const message = Reflect.getOwnPropertyDescriptor(source, "message");
  const copy = message && "value" in message ? new Type(message.value) : new Type();

  keepCopy(source, copy, tables);

  const cause = Reflect.getOwnPropertyDescriptor(source, "cause");

  if (cause && "value" in cause) {
    const value = copyValue(cause.value, tables);

    Object.defineProperty(copy, "cause", { value, writable: true, configurable: true });
  }

  return copy;
}

const isError = (source: object): source is Error =>
  source instanceof Error &&
  (Symbol.toStringTag in source || Object.prototype.toString.call(source) === "[object Error]");

// `slice` calls the constructor of the source, which can give a buffer of another size.
function copyBuffer(source: ArrayBuffer) {
  const length = readGetter(ArrayBuffer.prototype, "byteLength", source) as number;
  const copy = new Uint8Array(length);

  copy.set(new Uint8Array(source));

  return copy.buffer;
}

/** The copy of an object without parts, such as a date. */
function copyLeaf(source: object) {
  if (source instanceof Date) return new Date(Date.prototype.getTime.call(source));
  if (source instanceof RegExp) return new RegExp(source);
  if (source instanceof ArrayBuffer) return copyBuffer(source);

  if (source instanceof Number) return Object(Number.prototype.valueOf.call(source));
  if (source instanceof String) return Object(String.prototype.valueOf.call(source));
  if (source instanceof Boolean) return Object(Boolean.prototype.valueOf.call(source));

  return undefined;
}

/** The keys and the values of a collection, one after the other. */
function listParts(source: object) {
  const parts: unknown[] = [];

  if (source instanceof Map) {
    Map.prototype.forEach.call(source, (value, key) => parts.push(key, value));
  } else if (source instanceof Set) {
    Set.prototype.forEach.call(source, (value) => parts.push(value));
  } else {
    return undefined;
  }

  return parts;
}

function copyCollection(source: object, parts: readonly unknown[], tables: Tables) {
  const isMap = source instanceof Map;
  const copy = keepCopy(source, isMap ? new Map() : new Set(), tables);

  for (let index = 0; index < parts.length; index += isMap ? 2 : 1) {
    const part = copyValue(parts[index], tables);

    if (copy instanceof Map) copy.set(part, copyValue(parts[index + 1], tables));
    else copy.add(part);
  }

  return copy;
}

/** The copy of an object of the engine. It is undefined for an object that has only properties. */
function copyData(source: object, tables: Tables) {
  const prototype: unknown = Array.isArray(source) ? null : Object.getPrototypeOf(source);

  if (prototype === Object.prototype || prototype === null) return undefined;
  if (isClosed(source)) throw createCloneError(source);
  if (ArrayBuffer.isView(source)) return copyView(source, tables);
  if (isError(source)) return copyError(source, tables);

  const parts = tryRead(() => listParts(source));

  if (parts !== undefined) return copyCollection(source, parts, tables);

  const leaf = tryRead(() => copyLeaf(source));

  return leaf === undefined ? undefined : keepCopy(source, leaf, tables);
}

function copyFields(source: object, tables: Tables) {
  const copy: Record<string, unknown> = keepCopy(source, Array.isArray(source) ? [] : {}, tables);

  if (Array.isArray(source)) copy.length = source.length;

  // The `Object.keys` of V4 calls each getter of the object. In Qt 5.15.2, `propertyIsEnumerable` stops the app on some proxies.
  for (const name of Object.getOwnPropertyNames(source)) {
    if (!Reflect.getOwnPropertyDescriptor(source, name)?.enumerable) continue;

    const value = copyValue(Reflect.get(source, name), tables);

    // An assignment to `__proto__` changes the prototype. In QML, an assignment to another name of the prototype fails, such as `toString`.
    if (name in copy) {
      Object.defineProperty(copy, name, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      copy[name] = value;
    }
  }

  return copy;
}

function copyValue(value: unknown, tables: Tables): unknown {
  if (typeof value === "function" || typeof value === "symbol") throw createCloneError(value);
  if (typeof value !== "object" || value === null) return value;

  const { sources, copies } = findTable(value, tables);
  const position = sources.indexOf(value);

  if (position !== -1) return copies[position];

  return copyData(value, tables) ?? copyFields(value, tables);
}

/** Copies a value as the HTML standard says, without `transfer`. */
export function hostStructuredClone(...values: readonly unknown[]) {
  if (values.length === 0) throw new TypeError("structuredClone needs a value.");

  return copyValue(values[0], { arrays: createTable(), others: createTable() });
}
