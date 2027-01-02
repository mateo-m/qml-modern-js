import { afterAll, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build, context } from "esbuild";
import type { BuildOptions } from "esbuild";
import { build as buildWithVite } from "vite";

import { qmlModernJs } from "../src/esbuild.ts";
import { convertForQml } from "../src/index.ts";
import { qmlModernJs as qmlModernJsForVite } from "../src/vite.ts";

// A build takes longer than the usual limit of 5 seconds on a busy computer.
const BUILD_LIMIT_MS = 60_000;

const folder = mkdtempSync(join(tmpdir(), "qml-modern-js-"));

const entry = join(folder, "entry.ts");

const outfile = join(folder, "app", "core.mjs");

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const bundlers = {
  esbuild: async (options: BuildOptions = {}) => {
    await build({ entryPoints: [entry], outfile, sourcemap: true, logLevel: "silent", plugins: [qmlModernJs()], ...options });
  },
  vite: async () => {
    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [qmlModernJsForVite()],
      build: { lib: { entry, formats: ["es"], fileName: () => "core.mjs" }, outDir: dirname(outfile), sourcemap: true },
    });
  },
};

const names = ["esbuild", "vite"] as const;

async function buildWith(name: keyof typeof bundlers, code: string) {
  await Bun.write(entry, code);
  await bundlers[name]();

  return readFileSync(outfile, "utf-8");
}

let loads = 0;

// Bun keeps a module by its path, so each bundle gets its own.
async function load() {
  const path = join(folder, `loaded-${++loads}.mjs`);

  copyFileSync(outfile, path);

  return await import(pathToFileURL(path).href);
}

const createFinder = (pattern: string) =>
  `export const find = (text: string) => /${pattern}/.test(text);`;

test.each(["(?<=a)b", "(?<!a)b"])(
  "the build stops at the lookbehind in /%s/",
  async (pattern) => {
    await expect(buildWith("esbuild", createFinder(pattern))).rejects.toThrow("lookbehind");
    await expect(buildWith("vite", createFinder(pattern))).rejects.toThrow("lookbehind");
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, a template string becomes a call of concat",
  async (name) => {
    const code = await buildWith(name, "export const greet = (name: string) => `Hello ${name}!`;");

    expect(code).toContain('"Hello ".concat(');
  },
  BUILD_LIMIT_MS,
);

// Better Auth reads `navigator.onLine` when `navigator` exists, and then thinks that there is no connection.
test.each(names)(
  "with %s, a package finds no navigator of a browser",
  async (name) => {
    const code = await buildWith(name, 'export const isBrowser = () => typeof navigator !== "undefined";');

    expect(code).toMatch(/typeof navigator\b/);
  },
  BUILD_LIMIT_MS,
);

test(
  "the build accepts a group without a name",
  async () => {
    expect(await buildWith("esbuild", createFinder("(?:a)b"))).toContain("(?:a)b");
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, the timers of the app are the timers of setTimeout",
  async (name) => {
    await buildWith(name, `
      import { fireHostTimer, installHostTimers } from "qml-modern-js/runtime";
      export const run = () => {
        const steps: string[] = [];
        installHostTimers({ start: (handle) => steps.push("start " + handle), stop: () => undefined });
        setTimeout(() => steps.push("run"), 5);
        fireHostTimer(1);
        return steps;
      };
    `);

    const { run } = await load();

    expect(run()).toEqual(["start 1", "run"]);
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, the bundle has the production code of a package, and not its code for browsers",
  async (name) => {
    const packageFolder = join(folder, "node_modules", "two-builds");

    await Bun.write(
      join(packageFolder, "package.json"),
      JSON.stringify({
        name: "two-builds",
        main: "main.js",
        browser: "browser.js",
        exports: { browser: "./browser.js", default: "./main.js" },
      }),
    );
    await Bun.write(join(packageFolder, "browser.js"), 'export const place = "browser";');
    await Bun.write(
      join(packageFolder, "main.js"),
      'export const place = process.env.NODE_ENV === "production" ? "main" : "development";',
    );

    const code = await buildWith(name, 'export { place } from "two-builds";');

    expect(code).toContain('"main"');
    expect(code).not.toMatch(/"browser"|"development"/);
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, there is no source map, because it would not fit",
  async (name) => {
    expect(await buildWith(name, "export const one = 1;")).not.toContain("sourceMappingURL");
    expect(existsSync(`${outfile}.map`)).toBe(false);
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild gives the code and writes nothing when write is false",
  async () => {
    rmSync(dirname(outfile), { recursive: true, force: true });
    await Bun.write(entry, "export const one = `${1}!`;");

    const { outputFiles } = await build({ entryPoints: [entry], outfile, write: false, plugins: [qmlModernJs()] });

    expect(outputFiles[0]?.text).toContain("one");
    expect(outputFiles[0]?.text).not.toContain("${1}");
    expect(existsSync(outfile)).toBe(false);
  },
  BUILD_LIMIT_MS,
);

test(
  "a context of esbuild builds again after a change",
  async () => {
    const bundler = await context({ entryPoints: [entry], outfile, plugins: [qmlModernJs()] });

    try {
      for (const word of ["first", "second"]) {
        await Bun.write(entry, `export const word = "${word}";`);
        await bundler.rebuild();
        expect(readFileSync(outfile, "utf-8")).toContain(`"${word}"`);
      }
    } finally {
      await bundler.dispose();
    }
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
