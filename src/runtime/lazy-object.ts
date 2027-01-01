/** An object that calls `create` at its first use, and then has the members of the result. */
export function createLazyObject<Value extends object>(create: () => Value) {
  let created: Value | undefined;

  const readCreated = () => {
    if (created === undefined) {
      created = create();
      Object.setPrototypeOf(lazy, created);
    }

    return created;
  };

  const lazy: Value = Object.create(
    new Proxy(
      {},
      {
        // A member of the result can be a getter, and it must see the object that the caller holds.
        get: (_target, name, receiver) => Reflect.get(readCreated(), name, receiver),
        has: (_target, name) => Reflect.has(readCreated(), name),
      },
    ),
  );

  return lazy;
}
