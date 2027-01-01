// In Qt 5.15.2, a new method on Array.prototype can break array calls that ran before it, and can stop the app. So the build turns each call of these methods into a call of the function here.

type List = readonly unknown[];

type Test = (value: unknown, index: number, list: List) => boolean;

type Target = Readonly<Record<string, (...values: unknown[]) => unknown>>;

const METHODS: Readonly<Record<string, (list: List, ...values: never[]) => unknown>> = {
  at: (list, index: number) => {
    const whole = Math.trunc(index) || 0;

    return list[whole < 0 ? list.length + whole : whole];
  },
  flat: (list, depth = 1) => addValues([], list, depth),
  flatMap: (list, map: (value: unknown, index: number, list: List) => unknown, self?: unknown) =>
    addValues([], list.map(map, self), 1),
  findLast: (list, match: Test, self?: unknown) => list[findLastIndex(list, match, self)],
  findLastIndex,
  toSorted: (list, compare?: (one: unknown, other: unknown) => number) =>
    list.slice().sort(compare),
  toSpliced: (list, ...change: [number, number, ...unknown[]]) => {
    const copy = list.slice();

    copy.splice(...change);

    return copy;
  },
  toReversed: (list) => list.slice().reverse(),
};

function addValues(flattened: unknown[], list: List, depth: number) {
  list.forEach((value) => {
    if (depth >= 1 && Array.isArray(value)) addValues(flattened, value, depth - 1);
    else flattened.push(value);
  });

  return flattened;
}

function findLastIndex(list: List, match: Test, self?: unknown) {
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (match.call(self, list[index], index, list)) return index;
  }

  return -1;
}

const isArray = (target: List | Target): target is List => Array.isArray(target);

/** Runs a method that Qt 5.15 does not have on arrays. Another object can have its own method with this name. */
export function hostCallMethod(target: List | Target, name: string, ...values: never[]) {
  if (isArray(target)) return METHODS[name]?.(target, ...values);

  const method = target[name];

  if (typeof method !== "function") throw new TypeError(`${name} is not a function`);

  return method.apply(target, values);
}

/** The `apply` of a function gives undefined for each item of a typed array. Reflect.apply reads the items, but needs a list. */
export const hostApply = (
  run: (...values: never[]) => unknown,
  self: unknown,
  values?: ArrayLike<unknown> | null,
) => Reflect.apply(run, self, values ?? []);
