import { hostListOwnKeys, isObject } from "./marks.ts";

type List = ArrayLike<unknown>;

const { [Symbol.iterator]: readArray } = Array.prototype;

const { [Symbol.iterator]: readTypedArray } = Uint8Array.prototype;

const stepper: Iterator<unknown> = Object.getPrototypeOf([][Symbol.iterator]());

const { next: readNext } = stepper;

const isList = (source: unknown): source is List =>
  Array.isArray(source) || ArrayBuffer.isView(source);

/** Gives an array or a typed array back when an index loop reads the same items as its iterator. An array with its own iterator comes back as another object, which opens the iterator that was read here. */
function openItems(source: Iterable<unknown>): List | Iterable<unknown> {
  if (!isList(source)) return source;

  const { [Symbol.iterator]: open } = source;
  const isKnown = open === (Array.isArray(source) ? readArray : readTypedArray);

  return isKnown && stepper.next === readNext
    ? source
    : { [Symbol.iterator]: () => open.call(source) };
}

// In Qt 5.15, one step of an iterator is about 40 times slower than one step of an index loop.
function visitItems(source: Iterable<unknown>, visit: (item: unknown, index: number) => void) {
  const items = openItems(source);

  if (isList(items)) {
    for (let index = 0; index < items.length; index += 1) visit(items[index], index);

    return;
  }

  let index = 0;

  for (const item of items) {
    visit(item, index);
    index += 1;
  }
}

type MapTarget = { readonly set: (key: unknown, value: unknown) => unknown };

type SetTarget = { readonly add: (value: unknown) => unknown };

// The constructors of the collections call these two functions. In V4, an arrow function in a constructor after `super()` has no `this`.
export function fillMap(map: MapTarget, entries: Iterable<unknown> | null | undefined) {
  visitItems(entries ?? [], (entry) => {
    if (!isObject(entry)) throw new TypeError(`${String(entry)} is not an entry of a map.`);
    const { 0: key, 1: value } = entry as List;

    map.set(key, value);
  });
}

export function fillSet(set: SetTarget, values: Iterable<unknown> | null | undefined) {
  visitItems(values ?? [], (value) => set.add(value));
}

/** The items of a spread, or the first `count` items for an array pattern. */
function readItems(source: Iterable<unknown>, count?: number) {
  const items = openItems(source);

  if (!isList(items)) return count === undefined ? [...items] : takeItems(items, count);
  if (count !== undefined) return items;

  const copy: unknown[] = [];

  for (let index = 0; index < items.length; index += 1) copy.push(items[index]);

  return copy;
}

function takeItems(items: Iterable<unknown>, count: number) {
  const taken: unknown[] = [];

  if (count === 0) return taken;
  for (const item of items) if (taken.push(item) === count) break;

  return taken;
}

let hasProxy = false;

/** The `Proxy` of the engine. It also tells `listNames` that an object can now be a proxy. */
class HostProxy {
  constructor(target: object, handler: ProxyHandler<object>) {
    hasProxy = true;

    return new Proxy(target, handler);
  }

  static revocable(target: object, handler: ProxyHandler<object>) {
    hasProxy = true;

    return Proxy.revocable(target, handler);
  }
}

/** The names of the object and of its prototypes for a `for...in` loop. The loop of the engine is 30 times faster for an object with many hidden names. But for a proxy, it can stop the app, give no names, or throw. */
function listNames(source: unknown) {
  const names: string[] = [];

  if (!hasProxy) {
    for (const name in source as object) names.push(name);

    return names;
  }

  const known: Record<string, true> = Object.create(null);
  let owner = isObject(source) ? source : Object(source ?? Object.create(null));

  while (owner !== null) {
    // Nearly every chain ends here, with 12 names that a loop never gives.
    if (owner === Object.prototype && Object.keys(owner).length === 0) break;

    for (const name of hostListOwnKeys(owner)) {
      if (typeof name === "symbol" || known[name]) continue;
      known[name] = true;
      names.push(name);
    }
    owner = Object.getPrototypeOf(owner);
  }

  return names;
}

/** Tells if a `for...in` loop gives this name now. In Qt 5.15.2, `propertyIsEnumerable` stops the app on some proxies. */
function hasName(source: unknown, name: string) {
  for (let owner = Object(source); owner !== null; owner = Object.getPrototypeOf(owner)) {
    const property = Reflect.getOwnPropertyDescriptor(owner, name);

    if (property !== undefined) return property.enumerable === true;
  }

  return false;
}

// The build replaces each `Array.from` in the bundle. This destructuring keeps a path to the function of the engine.
const { from } = Array;

const hasIterator = ({ [Symbol.iterator]: open }: { readonly [Symbol.iterator]?: unknown }) =>
  open !== undefined && open !== null;

const keepItem = (item: unknown) => item;

// In Qt 5.15, `Array.from(list, undefined)` throws. The default value here handles that call. In V4, `Array.from` also reads a string by its halves of a character, and the spread does not.
function createArray(
  source: Iterable<unknown>,
  convert: (item: unknown, index: number) => unknown = keepItem,
  self?: unknown,
) {
  // A list without an iterator still has its positions here. A spread throws for it.
  const items =
    isList(source) && !hasIterator(source)
      ? source
      : openItems(typeof source === "string" ? [...source] : source);

  if (!isList(items) || typeof convert !== "function") {
    return from.call(Array, items, convert, self);
  }

  const created: unknown[] = [];

  for (let index = 0; index < items.length; index += 1) {
    created.push(convert.call(self, items[index], index));
  }

  return created;
}

export {
  createArray as hostCreateArray,
  hasName as hostHasName,
  isList as hostIsList,
  listNames as hostListNames,
  HostProxy as Proxy,
  openItems as hostOpenItems,
  readItems as hostReadItems,
};
