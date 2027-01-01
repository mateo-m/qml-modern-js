// `Date.now` counts whole milliseconds, so a short operation runs again until its sum is long enough.
const SAMPLE_MS = 20;

/** The time of one call of `run` in milliseconds, in the fastest of three samples. Each call gets a new input, and its preparation is not in the time. */
export function measure<Input>(run: (input: Input) => void, prepare: () => Input) {
  let best = Number.POSITIVE_INFINITY;

  for (let sample = 0; sample < 3; sample += 1) {
    let total = 0;
    let count = 0;

    while (total < SAMPLE_MS) {
      const input = prepare();
      const start = Date.now();

      run(input);
      total += Date.now() - start;
      count += 1;
    }

    best = Math.min(best, total / count);
  }

  return best;
}

export const measureCall = (run: () => void) => measure(run, () => undefined);

export const repeat = (count: number, run: (index: number) => void) =>
  measureCall(() => {
    for (let index = 0; index < count; index += 1) run(index);
  });

type Kit<Collection, Key> = {
  readonly make: () => Collection;
  readonly makeKey: (index: number) => Key;
  readonly write: (collection: Collection, key: Key) => void;
  readonly read: (collection: Collection, key: Key) => void;
  readonly findName: string;
};

export function measureKeys<Collection, Key>({ make, makeKey, write, read, findName }: Kit<Collection, Key>) {
  // A collection can keep a mark on its keys, so each one gets new keys.
  const prepare = () => ({
    collection: make(),
    keys: Array.from({ length: 3000 }, (_, index) => makeKey(index)),
  });

  const fill = ({ collection, keys }: ReturnType<typeof prepare>) => {
    for (let index = 0; index < keys.length; index += 1) write(collection, keys[index] as Key);
  };

  const full = prepare();

  fill(full);

  return {
    "write 3,000 new keys": measure(fill, prepare),
    [findName]: repeat(30_000, (index) => {
      read(full.collection, full.keys[index % 3000] as Key);
    }),
  };
}

type AnyMap<Key> = {
  has: (key: Key) => boolean;
  get: (key: Key) => unknown;
  set: (key: Key, value: number) => unknown;
};

const measurePairs = <Key>(make: () => AnyMap<Key>, makeKey: (index: number) => Key) =>
  measureKeys({
    make,
    makeKey,
    write: (map, key) => void map.set(key, 1),
    read: (map, key) => void (map.has(key) && map.get(key)),
    findName: "find 30,000 keys with `has` and `get`",
  });

export const measureMap = (make: () => AnyMap<string>) =>
  measurePairs(make, (index) => `key ${index}`);

export const measureWeakMap = (make: () => AnyMap<object>) =>
  measurePairs(make, (index) => ({ index }));

type AnySet = { has: (key: string) => boolean; add: (key: string) => unknown };

export const measureSet = (make: () => AnySet) =>
  measureKeys({
    make,
    makeKey: (index) => `key ${index}`,
    write: (set, key) => void set.add(key),
    read: (set, key) => void set.has(key),
    findName: "find 30,000 keys with `has`",
  });

const makeRecords = (length: number) =>
  Array.from({ length }, (_, index) => ({
    id: index,
    name: `row ${index}`,
    tags: ["a", "b"],
    on: index % 2 === 0,
  }));

export const measureClone = (clone: (value: unknown) => unknown) =>
  Object.fromEntries(
    [100, 1000, 5000, 10_000].map((length) => {
      const records = makeRecords(length);

      return [`${length} records`, measureCall(() => clone(records))];
    }),
  );

const ASCII = "abcdefghij".repeat(10_000);

const WORLD = "é€ab😀".repeat(15_000);

const SHORT = "café €5";

type TextKit = {
  encoder: { encode: (text: string) => Uint8Array };
  decoder: { decode: (bytes: Uint8Array) => string };
};

export function measureText({ encoder, decoder }: TextKit) {
  const bytes = encoder.encode(WORLD);

  return {
    "5,000 short round trips": repeat(5000, () => decoder.decode(encoder.encode(SHORT))),
    "encode 90,000 letters": measureCall(() => encoder.encode(WORLD)),
    "decode 90,000 letters": measureCall(() => decoder.decode(bytes)),
  };
}

type Base64Kit = { encode: (text: string) => string; decode: (text: string) => string };

export function measureBase64({ encode, decode }: Base64Kit) {
  const coded = encode(ASCII);

  return {
    "encode 100,000 letters": measureCall(() => encode(ASCII)),
    "decode 100,000 letters": measureCall(() => decode(coded)),
    "5,000 short round trips": repeat(5000, () => decode(encode("user:password"))),
  };
}
