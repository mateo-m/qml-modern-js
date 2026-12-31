import { expect, test } from "bun:test";

import { convertSchemasToLazy } from "../src/lazy-schemas.ts";

const convert = (code: string) =>
  convertSchemasToLazy(`import { z } from "zod";\n${code}`, "file.ts", "lazy");

test("converts a schema, a schema from a schema, and the schemas in a table", async () => {
  expect(await convert("export const nameSchema = z.string();")).toContain(
    "createLazySchema(() => z.string())",
  );
  expect(await convert("const longSchema = nameSchema.min(3);")).toContain(
    "createLazySchema(() => nameSchema.min(3))",
  );
  expect(await convert("const table = { a: { b: z.string() } } satisfies Table;")).toContain(
    "b: /* @__PURE__ */createLazySchema(() => z.string())",
  );
});

test("does not convert a parsed value or a function", async () => {
  expect(await convert("const value = nameSchema.parse(1);")).not.toContain("createLazySchema(");
  expect(await convert("const createSchema = () => z.string();")).not.toContain(
    "createLazySchema(",
  );
});

test("imports Zod as a namespace, which keeps only its used parts in the bundle", async () => {
  expect(await convert("")).toContain('import * as z from "zod";');
});
