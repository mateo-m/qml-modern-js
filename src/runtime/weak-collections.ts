import { KeyMark } from "./marks.ts";

type WeakEntry<Key extends object, Value> = KeyMark<Key, Value | undefined>;

const isWeakKey = (key: unknown) =>
  (typeof key === "object" && key !== null) || typeof key === "function";

// The WeakMap of Qt 5.15 stops the app with SIGBUS when it reads a key that is no longer in memory. This class keeps the value on the key itself. It cannot have private fields, because esbuild turns a private field into a WeakMap in the step that adds this file.
class HostWeakMap<Key extends object, Value> {
  readonly slot = Symbol("WeakMap");
  readonly closedKeys = new Map<Key, WeakEntry<Key, Value>>();

  constructor(entries?: Iterable<readonly [Key, Value]> | null) {
    for (const [key, value] of entries ?? []) this.set(key, value);
  }

  findEntry(key: Key) {
    if (!isWeakKey(key)) return undefined;

    const entry: WeakEntry<Key, Value> | undefined = Reflect.get<object, symbol>(key, this.slot);

    // The entry can be inherited from the prototype of the key.
    return entry?.key === key ? entry : this.closedKeys.get(key);
  }

  get(key: Key) {
    return this.findEntry(key)?.value;
  }

  has(key: Key) {
    return this.findEntry(key)?.isPresent === true;
  }

  set(key: Key, value: Value) {
    if (!isWeakKey(key)) throw new TypeError("Invalid value used as weak map key");

    const entry = this.findEntry(key);

    if (entry) Object.assign(entry, { value, isPresent: true });
    else if (Object.isExtensible(key))
      Reflect.defineProperty(key, this.slot, { value: new KeyMark(key, value) });
    else this.closedKeys.set(key, new KeyMark(key, value));

    return this;
  }

  delete(key: Key) {
    const entry = this.findEntry(key);

    if (!entry?.isPresent) return false;
    Object.assign(entry, { value: undefined, isPresent: false });

    return true;
  }
}

class HostWeakSet<Key extends object> {
  readonly keys = new HostWeakMap<Key, true>();

  constructor(keys?: Iterable<Key> | null) {
    for (const key of keys ?? []) this.add(key);
  }

  add(key: Key) {
    this.keys.set(key, true);

    return this;
  }

  has(key: Key) {
    return this.keys.has(key);
  }

  delete(key: Key) {
    return this.keys.delete(key);
  }
}

export { HostWeakMap as WeakMap, HostWeakSet as WeakSet };
