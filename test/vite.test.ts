import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { build as buildWithVite } from "vite";
import type { Rolldown } from "vite";

import { qmlModernJs as qmlModernJsForVite } from "../src/vite.ts";
import { BUILD_LIMIT_MS, buildWith, entry, folder, load, outfile, readText } from "./builds.ts";

test(
  "Vite gives one file without a source map for each output, and converts what other plugins add",
  async () => {
    const outDir = join(folder, "outputs");

    await Bun.write(join(folder, "later.ts"), "export const answer = 21;");
    await Bun.write(entry, 'export const read = async () => (await import("./later.ts")).answer;');
    await Bun.write(join(outDir, "core.mjs"), "mine");
    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [
        {
          name: "add",
          enforce: "post",
          generateBundle: {
            order: "post",
            handler(_, bundle) {
              for (const file of Object.values(bundle)) {
                if (file.type === "chunk") file.code += "\nexport const greet = (name) => `Hello ${name}!`;";
              }
            },
          },
        },
        qmlModernJsForVite(),
      ],
      build: {
        lib: { entry, formats: ["es"], fileName: () => "core.mjs" },
        outDir,
        rolldownOptions: {
          output: ["one.mjs", "two.mjs"].map((entryFileNames) => ({ format: "es", entryFileNames, sourcemap: true })),
        },
      },
    });

    expect(readdirSync(outDir).toSorted()).toEqual(["core.mjs", "one.mjs", "two.mjs"]);
    expect(readText(join(outDir, "core.mjs"))).toBe("mine");

    for (const name of ["one.mjs", "two.mjs"]) expect(readText(join(outDir, name))).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test.each([
  ["a name", "qml-modern-js/runtime"],
  ["a list", ["left-out", /^qml-modern-js/]],
  ["a function", (id: string) => id.startsWith("qml-modern-js")],
  ["a function that reads the importer", (id: string, importer: string | undefined) => importer !== undefined && id.startsWith("qml-modern-js")],
])(
  "Vite puts the runtime in the core when `external` has it in %s",
  async (_, external) => {
    await Bun.write(join(folder, "timers.cjs"), 'exports.install = (start) => require("qml-modern-js/runtime").installHostTimers({ start, stop() {} });');
    await Bun.write(entry, `
      import { install } from "./timers.cjs";
      export const run = () => { const steps = []; install((handle) => steps.push(handle)); setTimeout(() => {}, 5); return steps; };
    `);
    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [
        { name: "late", enforce: "post", options: { order: "post", handler: (options) => ({ ...options, external }) } },
        qmlModernJsForVite(),
      ],
      build: { lib: { entry, formats: ["es"], fileName: () => "core.mjs" }, outDir: dirname(outfile) },
    });

    expect((await load()).run()).toEqual([1]);
  },
  BUILD_LIMIT_MS,
);

test(
  "Vite stops for a library that also has a format that QML cannot import",
  async () => {
    await Bun.write(entry, "export const one = 1;");
    await expect(
      buildWithVite({
        root: folder,
        configFile: false,
        logLevel: "silent",
        plugins: [qmlModernJsForVite()],
        build: { lib: { entry, name: "core", fileName: "core" }, outDir: join(folder, "formats") },
      }),
    ).rejects.toThrow('`formats: ["es"]`');
  },
  BUILD_LIMIT_MS,
);

test(
  "Vite converts what a plugin of the output adds",
  async () => {
    await Bun.write(entry, "export const one = 1;");
    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [qmlModernJsForVite()],
      build: {
        lib: { entry, formats: ["es"], fileName: () => "core.mjs" },
        outDir: dirname(outfile),
        rolldownOptions: {
          output: {
            plugins: [
              {
                name: "add",
                generateBundle: {
                  order: "post",
                  handler(_, bundle) {
                    for (const file of Object.values(bundle)) {
                      if (file.type === "chunk") file.code += "\nexport const greet = (name) => `Hello ${name}!`;";
                    }
                  },
                },
              },
            ],
          },
        },
      },
    });

    expect(readText(outfile)).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "Vite converts what a plugin adds that another plugin gave to the output",
  async () => {
    const add: Rolldown.Plugin = {
      name: "add",
      generateBundle: {
        order: "post",
        handler(_, bundle) {
          for (const file of Object.values(bundle)) {
            if (file.type === "chunk") file.code += "\nexport const greet = (name) => `Hello ${name}!`;";
          }
        },
      },
    };

    await Bun.write(entry, "export const one = 1;");
    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [
        {
          name: "give",
          enforce: "post",
          outputOptions: { order: "post", handler: (options) => ({ ...options, plugins: [options.plugins, add] }) },
        },
        qmlModernJsForVite(),
      ],
      build: { lib: { entry, formats: ["es"], fileName: () => "core.mjs" }, outDir: dirname(outfile) },
    });

    expect(readText(outfile)).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "Vite keeps the files of the app, also those with a name from `public`",
  async () => {
    const screen = join(dirname(outfile), "Main.qml");

    await Bun.write(screen, "Item {}");
    await Bun.write(join(folder, "public", "Main.qml"), "Text {}");
    await buildWith("vite", "export const one = 1;");

    expect(readFileSync(screen, "utf-8")).toBe("Item {}");
  },
  BUILD_LIMIT_MS,
);
