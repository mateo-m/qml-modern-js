/** Gives a function that calls `make` at its first call, and then always gives that same value. */
export function createLazy<Value>(make: () => Value) {
  let made: { readonly value: Value } | undefined;
  let isMaking = false;

  return () => {
    if (made !== undefined) return made.value;
    if (isMaking) throw new Error("A lazy value cannot read itself while it is made.");

    isMaking = true;

    try {
      made = { value: make() };
    } finally {
      isMaking = false;
    }

    return made.value;
  };
}
