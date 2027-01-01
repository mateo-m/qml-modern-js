/** What a collection of this package writes on an object that is a key. The object can inherit it, or get it from a copy, so the mark names its key. */
export class KeyMark<Key extends object, Value> {
  readonly key: Key;
  value: Value;
  isPresent = true;

  constructor(key: Key, value: Value) {
    this.key = key;
    this.value = value;
  }
}

// The build replaces each call of these functions in the bundle. The destructuring keeps a path to the functions of the engine.
const { getOwnPropertySymbols } = Object;

const isMark = (source: object, symbol: symbol) =>
  Reflect.getOwnPropertyDescriptor(source, symbol)?.value instanceof KeyMark;

function listOwnSymbols(source: object) {
  const symbols = getOwnPropertySymbols(source);

  return symbols.length === 0 ? symbols : symbols.filter((symbol) => !isMark(source, symbol));
}

const listOwnKeys = (source: object) => {
  const names: PropertyKey[] = Object.getOwnPropertyNames(source);

  return names.concat(listOwnSymbols(source));
};

function readDescriptors(source: object) {
  const descriptors = {};
  const keys = listOwnKeys(source);

  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index] ?? "";

    Reflect.defineProperty(descriptors, key, {
      value: Reflect.getOwnPropertyDescriptor(source, key),
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }

  return descriptors;
}

export {
  listOwnKeys as hostListOwnKeys,
  listOwnSymbols as hostListOwnSymbols,
  readDescriptors as hostReadDescriptors,
};
