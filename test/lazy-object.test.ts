import { expect, test } from "bun:test";

import * as z from "zod";

import { createLazyObject } from "../src/runtime/lazy-object.ts";

test("creates the object one time, at its first use", () => {
  let creates = 0;

  class Counter {
    readonly #start = 1;

    get next() {
      return this.step + 1;
    }

    step = 1;

    readStart = () => this.#start;
  }

  const counter = createLazyObject(() => {
    creates += 1;

    return new Counter();
  });

  expect(creates).toBe(0);
  expect("next" in counter).toBe(true);
  counter.step = 5;
  expect([counter.next, counter.readStart(), counter instanceof Counter, creates]).toEqual([
    6,
    1,
    true,
    1,
  ]);
});

test("a lazy schema works as a part of another schema", () => {
  const schema = createLazyObject(() => z.object({ name: z.string() }));
  const list = z.object({ items: z.array(schema), last: schema.optional() });

  expect(list.parse({ items: [{ name: "a" }] })).toEqual({ items: [{ name: "a" }] });
  expect(list.safeParse({ items: [{}] }).success).toBe(false);
  expect(schema.extend({ year: z.number() }).safeParse({ name: "a" }).success).toBe(false);
});
