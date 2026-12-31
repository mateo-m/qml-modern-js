import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildForQml } from "../src/build.ts";

// A build takes longer than the usual limit of 5 seconds on a busy computer.
const BUILD_LIMIT_MS = 60_000;

const folder = mkdtempSync(join(tmpdir(), "qml-modern-js-"));

afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function build(code: string) {
  const entry = join(folder, "entry.ts");

  await Bun.write(entry, code);

  return await buildForQml({ entry, outfile: join(folder, "core.mjs") });
}

const createFinder = (pattern: string) =>
  `export const find = (text: string) => /${pattern}/.test(text);`;

test.each(["(?<=a)b", "(?<!a)b"])(
  "the build stops at the lookbehind in /%s/",
  async (pattern) => {
    await expect(build(createFinder(pattern))).rejects.toThrow("lookbehind");
  },
  BUILD_LIMIT_MS,
);

test(
  "a template string becomes a call of concat",
  async () => {
    const code = await build("export const greet = (name: string) => `Hello ${name}!`;");

    expect(code).toContain('"Hello ".concat(');
  },
  BUILD_LIMIT_MS,
);

// Better Auth reads `navigator.onLine` when `navigator` exists, and then thinks that there is no connection.
test(
  "a package finds no navigator of a browser",
  async () => {
    const code = await build('export const isBrowser = () => typeof navigator !== "undefined";');

    expect(code).toMatch(/typeof navigator\b/);
  },
  BUILD_LIMIT_MS,
);

test(
  "the build accepts a group without a name",
  async () => {
    expect(await build(createFinder("(?:a)b"))).toContain("(?:a)b");
  },
  BUILD_LIMIT_MS,
);
