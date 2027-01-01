export type Random = (limit: number) => number;

/** Whole numbers from 0 up to `limit`. Each engine gets the same ones. */
export function createRandom(seed: number): Random {
  let state = seed;

  return (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;

    return (state >>> 8) % limit;
  };
}

export const pick = <Item>(random: Random, items: readonly Item[]) =>
  items[random(items.length)] as Item;

/** The value of a call, or the kind of its error. The engines give other messages. */
export function attempt(run: () => unknown) {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof Error)) return ["thrown", String(error)];
    if (error.message.startsWith("test")) return ["thrown", error.message];

    return ["thrown", error instanceof TypeError ? "TypeError" : error.name];
  }
}
