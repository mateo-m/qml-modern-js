/** An object that calls `create` at its first use, and then has the members of the result. */
export function createLazySchema<TSchema extends object>(create: () => TSchema) {
  let created: TSchema | undefined;

  const readCreated = () => {
    if (created === undefined) {
      created = create();
      Object.setPrototypeOf(schema, created);
    }

    return created;
  };

  const schema: TSchema = Object.create(
    new Proxy(
      {},
      {
        // A member of the schema can be a getter, and it must see the object that the caller holds.
        get: (_target, name, receiver) => Reflect.get(readCreated(), name, receiver),
        has: (_target, name) => Reflect.has(readCreated(), name),
      },
    ),
  );

  return schema;
}
