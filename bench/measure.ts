/** The time of the fastest of three rounds, in milliseconds. */
export function measure(run: () => void) {
  let best = Number.POSITIVE_INFINITY;

  for (let round = 0; round < 3; round += 1) {
    const start = Date.now();

    run();
    best = Math.min(best, Date.now() - start);
  }

  return best;
}

export const repeat = (count: number, run: (index: number) => void) =>
  measure(() => {
    for (let index = 0; index < count; index += 1) run(index);
  });

type Collection = {
  has: (key: never) => boolean;
  get: (key: never) => unknown;
  set: (key: never, value: number) => unknown;
};

/** Writes 3,000 keys, and reads each one ten times. */
export function measureKeys(make: () => Collection, keys: readonly unknown[]) {
  const map = make();

  const write = measure(() => {
    for (let index = 0; index < keys.length; index += 1) map.set(keys[index] as never, index);
  });

  const read = repeat(10 * keys.length, (index) => {
    const key = keys[index % keys.length] as never;

    if (map.has(key)) map.get(key);
  });

  return { "write 3,000 keys": write, "30,000 reads": read };
}

export const textKeys = Array.from({ length: 3000 }, (_, index) => `key ${index}`);

export const objectKeys = Array.from({ length: 3000 }, (_, index) => ({ index }));

export const records = Array.from({ length: 5000 }, (_, index) => ({
  id: index,
  name: `row ${index}`,
  tags: ["a", "b"],
  on: index % 2 === 0,
}));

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
    "encode 90,000 letters": measure(() => encoder.encode(WORLD)),
    "decode 90,000 letters": measure(() => decoder.decode(bytes)),
  };
}

type Base64Kit = { encode: (text: string) => string; decode: (text: string) => string };

export function measureBase64({ encode, decode }: Base64Kit) {
  const coded = encode(ASCII);

  return {
    "encode 100,000 letters": measure(() => encode(ASCII)),
    "decode 100,000 letters": measure(() => decode(coded)),
    "5,000 short round trips": repeat(5000, () => decode(encode("user:password"))),
  };
}
