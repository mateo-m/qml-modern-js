import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build } from "esbuild";

import { convertZodDefaults, convertZodObjects } from "../src/zod.ts";

const folder = mkdtempSync(join(tmpdir(), "qml-modern-js-zod-"));

const CASES = `
import * as z from "zod";

z.config({ jitless: true });

const member = z.object({ name: z.string().min(1), image: z.string().optional() });

const schemas = {
  plain: z.object({
    title: z.string(),
    note: z.string().min(1).optional(),
    list: z.array(member).default([]),
    count: z.int().default(1),
    inner: z.string().default("a").optional(),
    exact: z.string().exactOptional(),
    nullable: z.string().nullable(),
    absent: z.undefined().optional(),
    checked: z.string().optional().refine((value) => value !== "bad"),
    needed: z.string().optional().refine((value) => value !== undefined),
    caught: z.number().catch(4),
    changed: z.string().optional().transform((value) => value ?? "made"),
    set: z.set(z.string()).default(new Set(["a"])),
  }),
  strict: z.strictObject({ a: z.string().optional(), b: z.array(z.string()).default(["x"]) }),
  open: z.looseObject({ a: z.string().optional() }),
  values: z.object({
    whole: z.int().min(0).max(9).optional(),
    share: z.number().gt(0).lt(1).optional(),
    rating: z.number().optional(),
    text: z.string().min(2).max(4).optional(),
    date: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
    tag: z.string().regex(/^[a-z]+$/).max(3).optional(),
    match: z.string().regex(/a/g).optional(),
    flag: z.boolean().optional(),
    kind: z.enum(["one", "two"]).optional(),
    trimmed: z.string().trim().optional(),
    made: z.coerce.number().optional(),
    link: z.url().optional(),
    mixed: z.union([z.string().min(3), z.number()]).optional(),
    counted: z.number().refine((value) => value !== 3).optional(),
  }),
};

const VALUES = [
  0, 3, 9, 10, 0.5, 1, -1, -0, NaN, Infinity, 2 ** 60, "", "a", "ab", "abc", "abcd", "abcde", " a ", "AB",
  "2024-02-29", "2023-02-29", "2024-02-29T10:00:00Z", "2024-02-29T10:00:00+02:00", "one", "https://a.b",
  true, false, null, undefined, [], {}, new String("abc"),
];

const inputs = [
  {},
  { title: "One", nullable: null, needed: "yes" },
  { title: "One", nullable: null, needed: "yes", note: undefined, list: undefined, inner: undefined },
  { title: "One", nullable: "n", needed: "yes", note: "", list: [{ name: "Ada" }, { name: "" }] },
  { title: 4, nullable: "n", exact: undefined, checked: "bad", caught: "no", count: "1" },
  { a: "one", b: ["y"], c: 3 },
  { a: 1 },
  null,
  ...VALUES.flatMap((value) => Object.keys(schemas.values.shape).map((key) => ({ [key]: value }))),
];

const list = [];

for (const [name, schema] of Object.entries(schemas)) {
  for (const input of inputs) {
    const read = schema.safeParse(input);
    list.push({ name, input, success: read.success, data: read.data, issues: read.error?.issues });
  }
}

const first = schemas.strict.parse({});
first.b.push("later");

export const results = list;
export const second = schemas.strict.parse({});
`;

async function readResults(name: string, converted: boolean) {
  const outfile = join(folder, `${name}.mjs`);

  await build({
    stdin: { contents: CASES, resolveDir: import.meta.dirname, loader: "js" },
    outfile,
    bundle: true,
    format: "esm",
    logLevel: "warning",
    plugins: converted
      ? [
          {
            name: "zod-parts",
            setup: (plugin) => {
              plugin.onLoad({ filter: /[/\\]v4[/\\]core[/\\]schemas\.js$/ }, ({ path }) => ({
                contents: convertZodObjects(readFileSync(path, "utf-8")),
              }));
              plugin.onLoad({ filter: /[/\\]v4[/\\]core[/\\]util\.js$/ }, ({ path }) => ({
                contents: convertZodDefaults(readFileSync(path, "utf-8")),
              }));
            },
          },
        ]
      : [],
  });

  const child = Bun.spawn(
    [
      "bun",
      "-e",
      `const read = await import(${JSON.stringify(outfile)}); console.log(Bun.inspect({ results: read.results, second: read.second }, { depth: 9 }))`,
    ],
    { cwd: import.meta.dirname, stdout: "pipe" },
  );

  return await new Response(child.stdout).text();
}

let plain = "";

let player = "";

beforeAll(async () => {
  [plain, player] = await Promise.all([readResults("plain", false), readResults("player", true)]);
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

test("the changed Zod gives the same answers and the same issues", () => {
  expect(plain).toContain("success: true");
  expect(plain).toContain("success: false");
  expect(player).toBe(plain);
});

test("a change to one default does not go to the next answer", () => {
  expect(player).toContain('second: {\n    b: [ "x" ],\n  }');
});
