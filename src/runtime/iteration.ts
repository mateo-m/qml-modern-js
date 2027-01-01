import { Map as HostMap, Set as HostSet } from "./collections.ts";

const isCollection = (source: object): source is ReadonlyMap<unknown, unknown> =>
  source instanceof HostSet || source instanceof HostMap;

const isIterable = (source: Iterable<unknown> | ArrayLike<unknown>): source is Iterable<unknown> =>
  typeof source === "string" || Symbol.iterator in source;

/** The items of an iterator for an index loop, which reads `length` one time before each round. So the iterator gives an item only when the loop needs it, as in a `for...of` loop. */
class OpenItems {
  [index: number]: unknown;
  iterator: Iterator<unknown> | undefined;
  count = 0;

  constructor(source: Iterable<unknown>) {
    this.iterator = source[Symbol.iterator]();
  }

  get length() {
    const { iterator, count } = this;

    // A loop does not close an iterator that ended or failed.
    this.iterator = undefined;

    const step = iterator?.next();

    if (step === undefined || step.done) return 0;

    const item: unknown = step.value;

    this.iterator = iterator;
    this[count] = item;
    if (count > 0) this[count - 1] = undefined;
    this.count = count + 1;

    return this.count;
  }
}

/** Tell the iterator of a loop that the loop ended before the last item. */
function closeItems(items: ArrayLike<unknown>) {
  if (items instanceof OpenItems) items.iterator?.return?.();
}

// In Qt 5.15, one step of an iterator is about 60 times slower than one step of an index loop. So this function uses the iterator only when the source has no faster form. An array comes back as it is, without a copy.
function listItems(source: Iterable<unknown>, isLoop?: boolean) {
  let items: ArrayLike<unknown> = [];

  if (Array.isArray(source)) items = source;
  else if (source instanceof HostMap) items = listEntries(source);
  else if (source instanceof HostSet) items = listValues(source);
  else if (source instanceof Uint8Array) items = Array.prototype.slice.call(source);
  else if (typeof source === "string" && !/[\uD800-\uDFFF]/.test(source)) items = source.split("");
  else items = isLoop ? new OpenItems(source) : [...source];

  return items;
}

function listEntries(
  source: { entries(): Iterable<readonly [unknown, unknown]> },
  isLoop?: boolean,
) {
  const entries: (readonly [unknown, unknown])[] = [];

  if (Array.isArray(source)) {
    for (let index = 0; index < source.length; index += 1) entries.push([index, source[index]]);
  } else if (isCollection(source)) {
    source.forEach((value, key) => {
      entries.push([key, value]);
    });
  } else {
    return listItems(source.entries(), isLoop);
  }

  return entries;
}

function listValues(source: { values(): Iterable<unknown> }, isLoop?: boolean) {
  if (Array.isArray(source)) return source;

  if (!isCollection(source)) return listItems(source.values(), isLoop);

  const values: unknown[] = [];

  source.forEach((value) => {
    values.push(value);
  });

  return values;
}

function listKeys(source: { keys(): Iterable<unknown> }, isLoop?: boolean) {
  const keys: unknown[] = [];

  if (Array.isArray(source)) {
    for (let index = 0; index < source.length; index += 1) keys.push(index);
  } else if (isCollection(source)) {
    source.forEach((_, key) => {
      keys.push(key);
    });
  } else {
    return listItems(source.keys(), isLoop);
  }

  return keys;
}

const isPlain = (source: object) => {
  const prototype: unknown = Object.getPrototypeOf(source);

  return prototype === Object.prototype || prototype === null;
};

const { propertyIsEnumerable: isEnumerable } = Object.prototype;

function listNames(source: object | null | undefined) {
  if (source === null || source === undefined) return [];

  if (isPlain(source)) {
    // The `Object.keys` of QML calls each getter of the object.
    const ownNames = Object.getOwnPropertyNames(source);

    return ownNames.every(isEnumerable, source) ? ownNames : ownNames.filter(isEnumerable, source);
  }

  const names: string[] = [];

  // A `for...in` loop also gives the names of the prototype
  for (const name in source) names.push(name);

  return names;
}

// The build turns each `Array.from` into a call to `createArray`. This destructuring keeps a path to the function of the engine.
const { from: createNativeArray } = Array;

const keepItem = (item: unknown) => item;

// In Qt 5.15, `Array.from(list, undefined)` throws. The default value here handles that call.
function createArray(
  source: Iterable<unknown> | ArrayLike<unknown>,
  convert: (item: unknown, index: number) => unknown = keepItem,
) {
  if (!isIterable(source)) return createNativeArray.call(Array, source, convert);

  const items = listItems(source);
  const converted: unknown[] = [];

  for (let index = 0; index < items.length; index += 1)
    converted.push(convert(items[index], index));

  return converted;
}

function createMap(entries: Iterable<readonly [unknown, unknown]> | null | undefined) {
  const map = new HostMap();
  const items = listItems(entries ?? []);

  for (let index = 0; index < items.length; index += 1) {
    const entry = items[index];

    if (Array.isArray(entry)) map.set(entry[0], entry[1]);
  }

  return map;
}

function createSet(values: Iterable<unknown> | null | undefined) {
  const set = new HostSet();
  const items = listItems(values ?? []);

  for (let index = 0; index < items.length; index += 1) set.add(items[index]);

  return set;
}

export {
  closeItems as hostCloseItems,
  createArray as hostCreateArray,
  createMap as hostCreateMap,
  createSet as hostCreateSet,
  listEntries as hostListEntries,
  listItems as hostListItems,
  listKeys as hostListKeys,
  listNames as hostListNames,
  listValues as hostListValues,
};
