import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { build } from "esbuild";
import { build as buildWithVite } from "vite";

import { qmlModernJs } from "../src/esbuild.ts";
import { qmlModernJs as qmlModernJsForVite } from "../src/vite.ts";
import { BUILD_LIMIT_MS, buildWith, createFinder, entry, folder, load, names, outfile } from "./builds.ts";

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

// Bun and Node.js have their own `TextDecoder`, and QML has none.
test.each(names)(
  "with %s, a test outside QML can load a core that reads bytes at its start",
  async (name) => {
    await buildWith(name, `
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      export const copy = (text: string) => decoder.decode(encoder.encode(text));
    `);

    const { copy } = await load();

    expect(copy("aé€😀")).toBe("aé€😀");
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, the text classes do not use the ones that an app puts on globalThis",
  async (name) => {
    await buildWith(name, `
      for (const name of ["TextDecoder", "TextEncoder"]) {
        Object.defineProperty(globalThis, name, {
          get() {
            throw new Error("read " + name);
          },
        });
      }

      export const copy = (text: string, label: string) => new TextDecoder(label).decode(new TextEncoder().encode(text));
    `);

    const { copy } = await load();

    expect(copy("aé€😀", "utf-8")).toBe("aé€😀");
    expect(copy("a", "windows-1252")).toBe("a");
    expect(copy("ab", "utf-16le")).toBe("扡");
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, an app can put the text classes on globalThis",
  async (name) => {
    await buildWith(name, `
      for (const [key, value] of Object.entries({ TextDecoder, TextEncoder })) {
        if (!(key in globalThis)) Object.assign(globalThis, { [key]: value });
      }

      const encoder = new globalThis.TextEncoder();
      const decoder = new globalThis.TextDecoder();
      export const copy = (text: string) => decoder.decode(encoder.encode(text));
    `);

    const { copy } = await load();

    expect(copy("aé€😀")).toBe("aé€😀");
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
        exports: { browser: "./browser.js", module: "./browser.js", default: "./main.js" },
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
  "with %s, code that needs BigInt or Node.js throws an error only when the app runs it",
  async (name) => {
    await buildWith(name, `
      declare const process: { env: Record<string, string> };
      export const add = () => 1n + 2n;
      export const readPlace = () => process.env.PLACE;
      export const one = 1;
    `);

    const app = await load();

    expect(app.one).toBe(1);
    expect(app.readPlace).toThrow();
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

test.each(names)(
  "with %s, the first line of a script stays out",
  async (name) => {
    const code = await buildWith(name, "#!/usr/bin/env node\nexport const one = 1;");

    expect(code).not.toContain("#!");
  },
  BUILD_LIMIT_MS,
);

test(
  "both plugins warn about a package that the app does not have, and the app can work without it",
  async () => {
    await Bun.write(entry, `
      declare const require: (name: string) => { size: number };
      export const read = () => { try { return require("left-out").size; } catch { return 0; } };
    `);

    const external = ["left-out"];
    const { warnings } = await build({
      entryPoints: [entry],
      outfile,
      external,
      logLevel: "silent",
      plugins: [qmlModernJs()],
    });

    expect(warnings.map(({ text }) => text)).toEqual([expect.stringContaining('"left-out"')]);
    expect((await load()).read()).toBe(0);

    const seen: string[] = [];

    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [qmlModernJsForVite()],
      build: {
        lib: { entry, formats: ["es"], fileName: () => "core.mjs" },
        outDir: dirname(outfile),
        rolldownOptions: { external, onwarn: ({ message }) => void seen.push(message) },
      },
    });

    expect(seen.join()).toContain('"left-out"');
    expect((await load()).read()).toBe(0);
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, a CommonJS package shares the runtime of the app",
  async (name) => {
    const packageFolder = join(folder, "node_modules", "old-timers");

    await Bun.write(join(packageFolder, "package.json"), '{ "name": "old-timers", "main": "index.cjs" }');
    await Bun.write(
      join(packageFolder, "index.cjs"),
      `const { installHostTimers } = require("qml-modern-js/runtime");
      module.exports = (start) => installHostTimers({ start, stop: () => undefined });`,
    );
    await buildWith(name, `
      import install from "old-timers";
      import { fireHostTimer } from "qml-modern-js/runtime";
      export const run = () => {
        const steps: string[] = [];
        install((handle: number) => steps.push("start " + handle));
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
  "with %s, code for Node.js behind a check stays out",
  async (name) => {
    await buildWith(name, `
      declare const process: unknown, require: (name: string) => { platform: () => string };
      export const read = () => (typeof process === "undefined" ? "safe" : require("node:os").platform());
    `);

    const { read } = await load();

    expect(read()).toBe("safe");
  },
  BUILD_LIMIT_MS,
);

test.each(names)(
  "with %s, a file that the app imports later is in the same bundle",
  async (name) => {
    await Bun.write(join(folder, "later.ts"), "export const answer = 21;");
    await buildWith(name, 'export const read = async () => (await import("./later.ts")).answer;');

    const { read } = await load();

    expect(await read()).toBe(21);
  },
  BUILD_LIMIT_MS,
);
