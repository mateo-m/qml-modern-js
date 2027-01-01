import * as z from "zod";

const userSchema = z.object({
  name: z.string().trim().min(1),
  age: z.int().min(0).optional(),
  tags: z.array(z.string()).default([]),
  role: z.enum(["reader", "writer"]).default("reader"),
  site: z.url().optional(),
  born: z.union([z.iso.date(), z.iso.datetime()]).optional(),
});

const treeSchema = z.strictObject({
  users: z.array(userSchema),
  byName: z.record(z.string(), userSchema).optional(),
  kind: z.discriminatedUnion("type", [
    z.object({ type: z.literal("one"), value: z.number() }),
    z.object({ type: z.literal("many"), values: z.tuple([z.string(), z.boolean()]) }),
  ]),
});

const readTree = (input: unknown) => {
  const read = treeSchema.safeParse(input);

  return read.success ? read.data : read.error.issues;
};

/** These checks also run with the other versions of Zod that the Wiki names. */
export const zodChecks = {
  "Zod reads a good value": () =>
    readTree({
      users: [{ name: " Ada ", age: 36, site: "https://example.org" }, { name: "Bo", tags: ["x"] }],
      byName: { ada: { name: "Ada", role: "writer", born: "1815-12-10" } },
      kind: { type: "many", values: ["a", true] },
    }),
  "a compiled Zod schema reads a list": () => {
    const schema = z.compile(
      z.array(z.object({ id: z.number(), name: z.string().optional(), on: z.boolean().default(true) })),
    );

    return [
      schema.parse([{ id: 1 }, { id: 2, name: "two", on: false }]),
      schema.safeParse([{ id: "1" }]).error?.issues,
    ];
  },
  "Zod names each problem": () =>
    readTree({
      users: [{ name: "", age: 1.5, site: "bad" }, { tags: "x" }],
      kind: { type: "none" },
      extra: 1,
    }),
};
