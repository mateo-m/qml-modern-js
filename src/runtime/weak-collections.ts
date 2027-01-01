import { fillMap, fillSet } from "./iteration.ts";
import { createMark, findMark, isObject } from "./marks.ts";

type Entry = { readonly value: unknown };

let lastMap = 0;

// The WeakMap of Qt 5.15 stops the app with SIGBUS when it reads a key that is no longer in memory. This class keeps the value on the key itself. It cannot have private fields, because esbuild turns a private field into a WeakMap in the step that adds this file.
class HostWeakMap {
  readonly slot: string;
  /** The entries of the keys that cannot hold a value. */
  readonly closedEntries = new Map<object, Entry>();

  get [Symbol.toStringTag]() {
    return "WeakMap";
  }

  constructor(entries?: Iterable<readonly [object, unknown]> | null) {
    lastMap += 1;
    this.slot = `map${lastMap}`;
    fillMap(this, entries);
  }

  findEntry(key: unknown) {
    if (!isObject(key)) return undefined;

    // A proxy can refuse a mark now, and accept one later from another collection.
    return findMark(key)?.entries[this.slot] ?? this.closedEntries.get(key);
  }

  get(key: unknown) {
    return this.findEntry(key)?.value;
  }

  has(key: unknown) {
    return this.findEntry(key) !== undefined;
  }

  set(key: unknown, value: unknown) {
    if (!isObject(key)) throw new TypeError("Invalid value used as weak map key");

    const mark = findMark(key) ?? createMark(key);

    if (mark === undefined) this.closedEntries.set(key, { value });
    else mark.entries[this.slot] = { value };

    return this;
  }

  delete(key: unknown) {
    if (!isObject(key) || !this.has(key)) return false;

    const mark = findMark(key);

    this.closedEntries.delete(key);
    if (mark !== undefined) mark.entries[this.slot] = undefined;

    return true;
  }
}

class HostWeakSet {
  readonly keys = new HostWeakMap();

  get [Symbol.toStringTag]() {
    return "WeakSet";
  }

  constructor(keys?: Iterable<object> | null) {
    fillSet(this, keys);
  }

  add(key: unknown) {
    this.keys.set(key, true);

    return this;
  }

  has(key: unknown) {
    return this.keys.has(key);
  }

  delete(key: unknown) {
    return this.keys.delete(key);
  }
}

export { HostWeakMap as WeakMap, HostWeakSet as WeakSet };
