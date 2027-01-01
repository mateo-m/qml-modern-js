// The build replaces each call of this function in the bundle. The destructuring keeps a path to the function of the engine.
const { ownKeys } = Reflect;

// One symbol for all collections, so that a list of keys can leave it out without a question to the object.
const MARK = Symbol("qml-modern-js");

let lastSlot = 0;

/** What the collections of this package write on an object that is a key. The object can inherit it from its prototype, or a proxy can read it from its target, so the mark names its key. */
class Mark {
  readonly key: object;
  // A slot is a string and not a symbol. When Qt 5.15 frees a symbol, its count of the memory in use becomes wrong, and it can then run the garbage collector at each new object.
  readonly slot: string;
  /** The entry of the key in each `WeakMap`. */
  readonly entries: Record<string, { readonly value: unknown } | undefined> = Object.create(null);

  constructor(key: object) {
    lastSlot += 1;
    this.key = key;
    this.slot = `object${lastSlot}`;
  }
}

export const isObject = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

export function findMark(key: { readonly [MARK]?: Mark }) {
  const { [MARK]: mark } = key;

  return mark?.key === key ? mark : undefined;
}

/** Gives undefined for a key that cannot hold a mark, such as a frozen object, or a proxy whose target has one. A trap of a proxy can also throw. */
export function createMark(key: object) {
  try {
    if (Reflect.getOwnPropertyDescriptor(key, MARK) !== undefined) return undefined;

    // The `ownKeys` trap of a proxy can leave out only a property that is configurable.
    Reflect.defineProperty(key, MARK, { value: new Mark(key), configurable: true });

    return findMark(key);
  } catch {
    return undefined;
  }
}

const isNotMark = (key: unknown) => key !== MARK;

const isSymbol = (key: unknown) => typeof key === "symbol" && key !== MARK;

// The `Object.getOwnPropertySymbols` of V4 asks a proxy for the descriptor of each key.
export const hostListOwnSymbols = (source: unknown) => ownKeys(toOwner(source)).filter(isSymbol);

export const hostListOwnKeys = (source: object) => ownKeys(source).filter(isNotMark);

/** The object for a value, and null or undefined as it is. So the engine gives its own error for the last two. */
const toOwner = (source: unknown) =>
  source === null || source === undefined ? source : Object(source);

export function hostReadDescriptors(source: unknown) {
  const owner = toOwner(source);
  const keys = hostListOwnKeys(owner);
  const descriptors = {};

  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index] ?? "";
    const value = Reflect.getOwnPropertyDescriptor(owner, key);

    if (value === undefined) continue;
    Reflect.defineProperty(descriptors, key, {
      value,
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }

  return descriptors;
}
