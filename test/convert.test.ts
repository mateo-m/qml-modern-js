import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { convertForQml } from "../src/index.ts";
import { BUILD_LIMIT_MS, buildWith, load } from "./builds.ts";

test.each(["/*! This library uses Object.defineProperty */", "/*! @license (?<=a) */", "//! new WeakMap", "/*!*/\n//! @license /*!*/ new WeakMap"])(
  "the comment %s is not code",
  async (comment) => {
    expect(await convertForQml(`${comment}\nexport const one = 1;`)).toContain(comment.slice(3).replace("*/", "").trim());
  },
  BUILD_LIMIT_MS,
);

test(
  "a very long license is not code",
  async () => {
    const license = `/*! new WeakMap ${"Copyright ACME. ".repeat(34_000)}*/`;

    expect(await convertForQml(`${license}\nexport const one = 1;`)).toContain(license);
    await expect(convertForQml(`${license}\nexport const find = (text) => /(?<!a)b/.test(text);`)).rejects.toThrow("lookbehind");
  },
  BUILD_LIMIT_MS,
);

test.each(["//!", "/*!*/"])(
  "the comment %s does not hide a lookbehind",
  async (comment) => {
    await expect(convertForQml(`${comment}\nexport const find = (text) => /(?<!a)b/.test(text);`)).rejects.toThrow("lookbehind");
  },
  BUILD_LIMIT_MS,
);

test(
  "code with an import that the bundler left is an error",
  async () => {
    await expect(convertForQml('export { z } from "zod";')).rejects.toThrow('Could not resolve "zod"');
  },
  BUILD_LIMIT_MS,
);

// A package of the app can use the same copy of core-js-pure as this package.
test(
  "a clone changes nothing in core-js-pure, and it has the collections of the app",
  async () => {
    const source = dirname(fileURLToPath(import.meta.resolve("core-js-pure/package.json")));
    const getPath = (name: string) => JSON.stringify(join(source, "stable", name));

    await buildWith("esbuild", `
      const before = structuredClone(new Map([["a", 1]]));
      const keys = require(${getPath("object/keys")});
      const clone = require(${getPath("structured-clone")});
      export const read = () => [before instanceof Map, keys("ab"), clone({ a: 1 })];
    `);

    const { read } = await load();

    expect(read()).toEqual([true, ["0", "1"], { a: 1 }]);
  },
  BUILD_LIMIT_MS,
);
