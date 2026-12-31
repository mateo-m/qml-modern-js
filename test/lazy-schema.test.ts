import { expect, test } from "bun:test";

import { z } from "zod";

import { createLazySchema } from "../src/runtime/lazy-schema.ts";

function createCountedSchema() {
  let creates = 0;

  const schema = createLazySchema(() => {
    creates += 1;

    return z.object({ name: z.string() });
  });

  return { schema, countCreates: () => creates };
}

test("creates the schema one time, at its first use", () => {
  const { schema, countCreates } = createCountedSchema();

  expect(countCreates()).toBe(0);
  expect(schema.parse({ name: "a" })).toEqual({ name: "a" });
  expect(schema.safeParse({ name: 1 }).success).toBe(false);
  expect(countCreates()).toBe(1);
});

test("works as a part of a different schema", () => {
  const { schema } = createCountedSchema();
  const list = z.object({ items: z.array(schema), last: schema.optional() });

  expect(list.parse({ items: [{ name: "a" }] })).toEqual({ items: [{ name: "a" }] });
  expect(list.safeParse({ items: [{}] }).success).toBe(false);
  expect(schema.extend({ year: z.number() }).safeParse({ name: "a" }).success).toBe(false);
  expect(schema instanceof z.ZodObject).toBe(true);
});
