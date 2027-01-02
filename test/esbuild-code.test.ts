import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

import { build, transform } from "esbuild";
import type { BuildOptions, Plugin } from "esbuild";

import { qmlModernJs } from "../src/esbuild.ts";
import { BUILD_LIMIT_MS, entry, folder, outfile, readText } from "./builds.ts";

test(
  "esbuild converts an entry with a longer extension than the files that it copies",
  async () => {
    const core = join(folder, "app.core.js");
    const script = join(folder, "script.js");
    const given = join(folder, "given.js");
    const code = "export const greet = (name) => `Hello ${name}!`;";
    const give: Plugin = {
      name: "give",
      setup: ({ onLoad }) => onLoad({ filter: /given\.js$/ }, () => ({ contents: code, loader: "js" })),
    };

    for (const path of [core, script, given]) await Bun.write(path, code);

    const { outputFiles } = await build({
      entryPoints: [core, script, given],
      outdir: join(folder, "loaders"),
      loader: { ".js": "copy", ".core.js": "js" },
      write: false,
      plugins: [give, qmlModernJs()],
    });
    const getText = (name: string) => outputFiles.find(({ path }) => basename(path).startsWith(name))?.text;

    expect(getText("app.core")).toContain(".concat(");
    expect(getText("script")).toBe(code);
    expect(getText("given")).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild converts only the code that it makes, also when a plugin chooses what it copies",
  async () => {
    const code = "export const greet = (name) => `Hello ${name}!`;";
    const effect = "globalThis.greet = (name) => `Hello ${name}!`;";
    const copied = join(folder, "copied.js");
    const silent = join(folder, "silent.js");
    const copy: Plugin = {
      name: "copy",
      setup: ({ onLoad }) => {
        onLoad({ filter: /copied\.js$/ }, () => ({ contents: code, loader: "copy" }));
        onLoad({ filter: /silent\.js$/ }, () => ({ contents: effect, loader: "js" }));
      },
    };

    await Bun.write(copied, code);
    await Bun.write(silent, effect);

    const { outputFiles } = await build({
      entryPoints: [copied, silent],
      outdir: join(folder, "chosen"),
      banner: { js: "/* mine */" },
      loader: { ".js": "copy" },
      write: false,
      plugins: [copy, qmlModernJs()],
    });
    const [first, second] = outputFiles.map(({ text }) => text);

    expect(first).toBe(code);
    expect(second).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

const changeOutputs = (change: (code: string) => Promise<string>): Plugin => ({
  name: "change",
  setup: ({ onEnd }) =>
    onEnd(async ({ metafile, outputFiles = [] }) => {
      const details = Object.values(metafile?.outputs ?? {});

      for (const [index, file] of outputFiles.entries()) {
        file.contents = new TextEncoder().encode(await change(file.text));
        Object.assign(details[index] ?? {}, { bytes: file.contents.length });
      }
    }),
});

test.each(["export const greet = (name) => `Hello ${name}!`;", "globalThis.greet = (name) => `Hello ${name}!`;"])(
  "esbuild converts code that another plugin made shorter: %s",
  async (code) => {
    const shorten = changeOutputs(async (text) => (await transform(text, { minify: true })).code);

    await Bun.write(entry, code);
    await build({ entryPoints: [entry], outfile, plugins: [shorten, qmlModernJs()] });

    expect(readText(outfile)).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild converts a script and leaves a copy alone, whatever an earlier plugin does to them",
  async () => {
    const script = join(folder, "same-length.js");
    const worker = join(folder, "same-length.worker.js");
    const code = "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(`Hello ${e}!`);\n";
    const changes = [
      async (text: string) => text,
      async (text: string) => (await transform(text, { minify: true })).code,
      // This removes each comment, and the script then has the length of its source.
      async (text: string) => (await transform(text, { target: "es2017" })).code,
      async (text: string) => (await transform(text, { target: "es2017", minify: true })).code,
      async (text: string) => `// Mine\n${text}`,
    ];

    for (const path of [script, worker]) await Bun.write(path, code);

    for (const [index, change] of changes.entries()) {
      const outdir = join(folder, `same-length-${index}`);

      await build({
        entryPoints: [script, worker],
        outdir,
        loader: { ".worker.js": "copy" },
        plugins: [changeOutputs(change), qmlModernJs()],
      });

      const converted = readText(join(outdir, "same-length.mjs"));

      expect(converted).toContain(".concat(");
      expect(readText(join(outdir, "same-length.worker.js"))).toBe(await change(code));

      const copies = join(folder, `copies-${index}`);

      await build({ entryPoints: [worker], outdir: copies, loader: { ".worker.js": "copy" }, plugins: [changeOutputs(change), qmlModernJs()] });
      expect(readText(join(copies, "same-length.worker.js"))).toBe(await change(code));
    }
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild keeps your own list of files to inject",
  async () => {
    const shim = join(folder, "shim.js");

    await Bun.write(shim, "export const shared = (name) => `Hello ${name}!`;");
    await Bun.write(entry, 'globalThis.greeting = shared("you");');
    await build({ entryPoints: [entry], outfile, inject: [shim], plugins: [qmlModernJs()] });

    expect(readText(outfile)).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild converts a script that is also in your list of files to inject",
  async () => {
    const source = join(folder, "both");
    const outdir = join(folder, "both-out");

    await Bun.write(join(source, "last.js"), "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(`Hello ${e}!`);");
    await Bun.write(join(source, "double.js"), "const send = WorkerScript.onMessage; WorkerScript.onMessage = (e) => send(`${e} ${e}`);");
    await Bun.write(join(source, "note.txt"), "`${1}`");
    await build({
      absWorkingDir: source,
      entryPoints: ["./*"],
      inject: ["./last.js", "zod"],
      outdir,
      loader: { ".txt": "copy" },
      nodePaths: [join(import.meta.dir, "..", "node_modules")],
      plugins: [qmlModernJs()],
    });

    expect(readText(join(outdir, "last.mjs"))).toContain(".concat(");
    expect(readText(join(outdir, "double.mjs"))).toContain(".concat(");
    expect(readText(join(outdir, "note.txt"))).toBe("`${1}`");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild tells a copy from a script that is also injected, whatever an earlier plugin does to them",
  async () => {
    const source = join(folder, "injected-lengths");
    // esbuild gives this code back with the same length.
    const code = "globalThis.greet = (e) => `Hello ${e}!`;\n";
    const notice = async (text: string) => `/* Mine */\n${text}`;

    for (const name of ["shim.js", "shim.mjs", "copy.worker.js", "copy.worker.mjs", "other.js"]) await Bun.write(join(source, name), code);

    for (const [minify, change, extension] of [
      [false, async (text: string) => text, ".js"],
      [false, notice, ".js"],
      [true, async (text: string) => text, ".js"],
      [true, notice, ".js"],
      [false, async (text: string) => text, ".mjs"],
      [false, notice, ".mjs"],
    ] satisfies [boolean, (text: string) => Promise<string>, string][]) {
      const { outputFiles } = await build({
        absWorkingDir: source,
        entryPoints: [`./shim${extension}`, `./copy.worker${extension}`, "./other.js"],
        inject: [`./shim${extension}`],
        loader: { ".worker.js": "copy", ".worker.mjs": "copy" },
        minify,
        outdir: "out",
        plugins: [changeOutputs(change), qmlModernJs()],
        write: false,
      });
      const [script, copy] = outputFiles.map(({ text }) => text);

      expect(script).toContain(".concat(");
      expect(copy).toBe(await change(code));
    }
  },
  BUILD_LIMIT_MS,
);

const worker = "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(`Hello ${e}!`);";

const serveWorkers: Plugin = {
  name: "serve",
  setup({ onLoad, onResolve, onStart }) {
    const ready = new Map<string, string>();

    onStart(async () => {
      await Bun.sleep(50);
      ready.set("late", join(folder, "generated.js"));
    });
    onResolve({ filter: /^found$/ }, ({ resolveDir }) => ({ path: join(resolveDir, "last.mjs") }));
    onResolve({ filter: /^late$/ }, ({ path }) => ({ path: ready.get(path) ?? "" }));
    onResolve({ filter: /^virtual:/ }, ({ path }) => ({ path: path.slice(8), namespace: "virtual" }));
    onLoad({ filter: /./, namespace: "virtual" }, () => ({ contents: worker }));
    onResolve({ filter: /^generated$/ }, () => ({ path: join(folder, "generated.js") }));
    onLoad({ filter: /generated\.js$/ }, () => ({ contents: worker }));
  },
};

const copyRaw: Plugin = {
  name: "raw",
  setup({ onLoad, onResolve }) {
    onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({ path: join(resolveDir, path.slice(0, -4)), suffix: "?raw" }));
    onResolve({ filter: /^raw:/ }, ({ path }) => ({ path: path.slice(4), namespace: "raw" }));
    onLoad({ filter: /./, namespace: "raw" }, () => ({ contents: worker, loader: "copy" }));
    onLoad({ filter: /last\.js$/ }, ({ suffix }) => (suffix === "?raw" ? { contents: worker, loader: "copy" } : undefined));
  },
};

test.each([
  ["as the only code", { code: "./last.js" }, {}],
  ["next to other code", { code: "./last.js", other: "./other.js" }, {}],
  ["from a plugin", { code: "virtual:last" }, {}],
  ["at a path without a file", { code: "generated", other: "./other.js" }, {}],
  ["with a longer extension than a copied file", { code: "./special.worker.js", copy: "./last.js" }, { ".worker.js": "js", ".js": "copy" }],
  ["with the extension of the result", { code: "./last.mjs", copy: "./vendor.copy.mjs", other: "./other.js" }, { ".copy.mjs": "copy" }],
  ["with the extension of the result, as the only code", { code: "./last.mjs", copy: "./vendor.copy.mjs" }, { ".copy.mjs": "copy" }],
  ["at a path that a plugin finds, with the extension of the result", { code: "found" }, {}],
  ["with a suffix", { code: "./last.js#worker", other: "./other.js" }, {}],
  ["with a suffix, as the only code", { code: "./last.js?worker" }, {}],
  ["from a plugin that gets ready late", { code: "late", copy: "raw:last" }, {}],
  ["next to a raw copy", { code: "./last.js", copy: "./last.js?raw" }, {}],
  ["next to a copy with the same name from a plugin", { code: "virtual:last", copy: "raw:last" }, {}],
] satisfies [string, Record<"code", string> & Record<string, string>, BuildOptions["loader"]][])(
  "esbuild converts a script that is also injected, %s",
  async (_, entryPoints, loader) => {
    const source = join(folder, "injected");

    for (const name of ["last.js", "last.mjs", "other.js", "special.worker.js", "vendor.copy.mjs"]) await Bun.write(join(source, name), worker);

    const { outputFiles } = await build({
      absWorkingDir: source,
      entryPoints,
      inject: [entryPoints.code],
      loader,
      outdir: "out",
      plugins: [serveWorkers, copyRaw, qmlModernJs()],
      write: false,
    });
    const converted = outputFiles.map(({ path, text }) => [basename(path).split(".")[0], text !== worker]);

    expect(Object.fromEntries(converted)).toEqual(Object.fromEntries(Object.keys(entryPoints).map((name) => [name, name !== "copy"])));
  },
  BUILD_LIMIT_MS,
);

/** An optimizer that changes what it finds and, as it must, reports the new size. */
const changeOutput = (pattern: RegExp, change: (text: string) => string): Plugin => ({
  name: "optimize",
  setup: ({ onEnd }) =>
    onEnd(({ metafile, outputFiles = [] }) => {
      for (const file of outputFiles) {
        if (!pattern.test(file.path)) continue;

        file.contents = new TextEncoder().encode(change(file.text));

        const [, details] = Object.entries(metafile?.outputs ?? {}).find(([name]) => basename(name) === basename(file.path)) ?? [];

        Object.assign(details ?? {}, { bytes: file.contents.length });
      }
    }),
});

test(
  "esbuild leaves a file alone that the code loads by its address, also when an earlier plugin makes it smaller",
  async () => {
    const source = join(folder, "assets");

    await Bun.write(join(source, "cities.json"), '[\n  "Paris",\n  "Nice"\n]\n');
    await Bun.write(join(source, "helpers.js"), "export const shared = (name) => `Hello ${name}!`;");
    await Bun.write(join(source, "core.js"), 'import url from "./cities.json"; export const text = shared(url);');

    const { outputFiles } = await build({
      absWorkingDir: source,
      entryPoints: ["./core.js"],
      inject: ["./helpers.js"],
      loader: { ".json": "file" },
      outdir: "out",
      plugins: [changeOutput(/\.json$/, (text) => JSON.stringify(JSON.parse(text))), qmlModernJs()],
      write: false,
    });

    expect(outputFiles.find(({ path }) => path.endsWith(".json"))?.text).toBe('["Paris","Nice"]');
    expect(outputFiles.find(({ path }) => path.endsWith("core.mjs"))?.text).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test.each(["./qmldir", "./Main.qml", "./Main.qml?raw", "./Main.qml#v1"])(
  "esbuild leaves the copy of %s alone when an earlier plugin adds to it",
  async (copy) => {
    const source = join(folder, "copies");

    await Bun.write(join(source, "qmldir"), "module Demo\n");
    await Bun.write(join(source, "Main.qml"), "import QtQuick 2.15\nItem {}\n");
    await Bun.write(join(source, "helpers.js"), "export const shared = (name) => `Hello ${name}!`;");
    await Bun.write(join(source, "core.js"), 'export const text = shared("you");');

    const { outputFiles } = await build({
      absWorkingDir: source,
      entryPoints: [copy, "./core.js"],
      inject: ["./helpers.js"],
      loader: { "": "copy", ".qml": "copy" },
      outdir: "out",
      plugins: [changeOutput(/qmldir|Main/, (text) => `// Mine\n${text}`), qmlModernJs()],
      write: false,
    });

    expect(outputFiles.find(({ path }) => /qmldir|Main/.test(path))?.text).toStartWith("// Mine\n");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild works after a plugin that finds each entry point itself",
  async () => {
    const source = join(folder, "roots");
    const find: Plugin = {
      name: "find",
      setup: ({ onResolve }) => onResolve({ filter: /./ }, ({ kind, path }) => (kind === "entry-point" ? { path: join(source, "src", path) } : undefined)),
    };

    await Bun.write(join(source, "src", "core.ts"), "export const greet = (name: string) => `Hello ${name}!`;");
    await Bun.write(join(source, "src", "last.ts"), worker);

    const { outputFiles } = await build({
      absWorkingDir: source,
      entryPoints: ["core.ts", "last.ts"],
      inject: ["last.ts"],
      outdir: "out",
      plugins: [find, qmlModernJs()],
      write: false,
    });

    for (const { text } of outputFiles) expect(text).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild converts an injected script that an earlier plugin loads as code, next to copied scripts",
  async () => {
    const source = join(folder, "overridden");
    const last = "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(e.items.at(-1));\n";
    const load: Plugin = {
      name: "load",
      setup: ({ onLoad }) => onLoad({ filter: /last\.js$/ }, () => ({ contents: last, loader: "js" })),
    };

    for (const name of ["last.js", "vendor.js"]) await Bun.write(join(source, name), last);

    const { outputFiles } = await build({
      absWorkingDir: source,
      entryPoints: ["last.js", "vendor.js"],
      inject: ["last.js"],
      loader: { ".js": "copy" },
      outdir: "out",
      plugins: [load, qmlModernJs()],
      write: false,
    });

    expect(outputFiles.find(({ path }) => path.endsWith("last.mjs"))?.text).not.toContain(".at(-1)");
    expect(outputFiles.find(({ path }) => path.endsWith("vendor.js"))?.text).toBe(last);
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild keeps an object that you define",
  async () => {
    const options = { define: { SETTINGS: '{"name":"you"}' } };

    await Bun.write(entry, "export const text = `Hello ${SETTINGS.name}!`;");
    await build({ entryPoints: [entry], outfile, ...options, plugins: [qmlModernJs()] });

    const { text } = await import(`${pathToFileURL(outfile).href}?settings`);

    expect(text).toBe("Hello you!");
    expect(readText(outfile)).not.toContain("qmlModernJsCode");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild leaves a copied file alone that unused code imports",
  async () => {
    const source = join(folder, "views");
    const view = "import QtQuick 2.15\nItem {}";

    await Bun.write(join(source, "package.json"), '{ "sideEffects": false }');
    await Bun.write(join(source, "Screen.qml"), view);
    await Bun.write(join(source, "screen.js"), 'export { default as screen } from "./Screen.qml";');
    await Bun.write(join(source, "shared.js"), 'export { screen } from "./screen.js"; export const label = "app";');
    await Bun.write(join(source, "helpers.js"), "export const shared = (name) => `Hello ${name}!`;");
    await Bun.write(join(source, "core.js"), 'import { label } from "./shared.js"; export const text = shared(label);');

    const { outputFiles } = await build({
      absWorkingDir: source,
      entryPoints: ["./core.js", "./Screen.qml"],
      external: ["*.qml"],
      inject: ["./helpers.js"],
      loader: { ".qml": "copy" },
      outdir: "out",
      plugins: [qmlModernJs()],
      write: false,
    });

    expect(outputFiles.find(({ path }) => path.endsWith("Screen.qml"))?.text).toBe(view);
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild keeps a copied source map next to a copied script, and gives none of its own",
  async () => {
    const source = join(folder, "maps");

    for (const name of ["copied.js", "copied.js.map"]) await Bun.write(join(source, name), "`${1}`");

    await Bun.write(join(source, "app.ts"), "export const one = 1;");
    await Bun.write(join(source, "app.css"), "a { color: red }");

    const { metafile, outputFiles } = await build({
      absWorkingDir: source,
      entryPoints: ["./app.ts", "./app.css", "./copied.js", "./copied.js.map"],
      loader: { ".js": "copy", ".map": "copy" },
      metafile: true,
      outdir: "out",
      plugins: [qmlModernJs()],
      write: false,
    });
    const names = ["app.css", "app.mjs", "copied.js", "copied.js.map"];

    expect(outputFiles.map(({ path }) => basename(path)).sort()).toEqual(names);
    expect(Object.keys(metafile.outputs).map((name) => basename(name)).sort()).toEqual(names);
    expect(outputFiles.find(({ path }) => path.endsWith("copied.js"))?.text).toBe("`${1}`");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild accepts a damaged source map, and a copy with the name of a source map",
  async () => {
    const source = join(folder, "damaged");

    await Bun.write(join(source, "core.js"), "export const greet = (name) => `Hello ${name}!`;\n//# sourceMappingURL=core.js.map");
    for (const name of ["core.js.map", "core.mjs.map"]) await Bun.write(join(source, name), "no JSON");

    await build({
      absWorkingDir: source,
      entryPoints: ["core.js", "core.mjs.map"],
      outdir: "out",
      loader: { ".map": "copy" },
      plugins: [qmlModernJs()],
    });

    expect(readText(join(source, "out", "core.mjs"))).toContain(".concat(");
    expect(readText(join(source, "out", "core.mjs.map"))).toBe("no JSON");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild writes its files when the working folder is a link",
  async () => {
    const source = join(folder, "behind");
    const link = join(folder, "link-to-behind");

    await Bun.write(join(source, "app.ts"), "export const greet = (name: string) => `Hello ${name}!`;");
    symlinkSync(source, link, "junction");
    await build({ absWorkingDir: link, entryPoints: ["./app.ts"], outfile: "out/app.mjs", plugins: [qmlModernJs()] });

    expect(readFileSync(join(source, "out", "app.mjs"), "utf8")).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild writes nothing over an input outside a linked working folder",
  async () => {
    const source = join(folder, "project", "src");
    const link = join(folder, "workspace", "app");
    const core = join(folder, "project", "core.mjs");
    const code = "export const greet = (name) => `Hello ${name}!`;";

    await Bun.write(core, code);
    await Bun.write(join(source, "core.ts"), 'export { greet } from "../core.mjs";');
    mkdirSync(join(folder, "workspace"));
    symlinkSync(source, link, "junction");

    const options = { absWorkingDir: link, entryPoints: ["./core.ts"], logLevel: "silent", outfile: "../core.mjs", plugins: [qmlModernJs()] } satisfies BuildOptions;

    await expect(build(options)).rejects.toThrow("is also an input of the build");
    expect(readText(core)).toBe(code);
  },
  BUILD_LIMIT_MS,
);

test.each(["export const greet = (name) => `Hello ${name}!`;", "globalThis.greet = (name) => `Hello ${name}!`;"])(
  "esbuild converts the code that an earlier plugin puts in the place of its own: %s",
  async (code) => {
    await Bun.write(entry, "export const greet = () => 1;");
    await build({ entryPoints: [entry], outfile, plugins: [changeOutputs(async () => code), qmlModernJs()] });

    expect(readText(outfile)).toContain(".concat(");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild gives other plugins its own code, with nothing added",
  async () => {
    const code = '"use client";WorkerScript.onMessage=e=>WorkerScript.sendMessage(e);\n';
    const seen: string[] = [];
    const read = changeOutputs(async (text) => {
      seen.push(text);

      return text;
    });

    await Bun.write(entry, code);
    await build({ entryPoints: [entry], outfile, minify: true, plugins: [read, qmlModernJs()] });

    expect(seen).toEqual([code]);
    expect(readText(outfile)).toContain("use client");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild keeps a condition that an earlier plugin puts before the code",
  async () => {
    const guarded = join(folder, "guarded.mjs");
    const guard = changeOutputs(async (code) => `if (typeof WorkerScript !== "undefined")\n${code}`);

    await Bun.write(entry, "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(`Hello ${e}!`);");
    await build({ entryPoints: [entry], outfile: guarded, plugins: [guard, qmlModernJs()] });
    expect(readText(guarded)).toContain(".concat(");
    // Without the condition, this throws for the missing `WorkerScript`.
    await import(pathToFileURL(guarded).href);
  },
  BUILD_LIMIT_MS,
);

test.each([
  { banner: "#!/usr/bin/env node", footer: "// Mine" },
  { banner: "var globalThis = globalThis || this;", footer: "" },
  { banner: "if (typeof WorkerScript !== 'undefined')", footer: "" },
  { banner: "", footer: "var globalThis = 1" },
  { banner: '"Copyright Example";', footer: "" },
])(
  "esbuild keeps what your banner and footer do: %p",
  async ({ banner, footer }) => {
    const marked = join(folder, "marked.mjs");
    const options = { banner: { js: banner }, footer: { js: footer } };

    await Bun.write(entry, "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(`Hello ${e}!`);");
    await build({ entryPoints: [entry], outfile: marked, ...options, plugins: [qmlModernJs()] });

    const code = readText(marked);

    expect(code).toContain(".concat(");
    if (banner.includes("Copyright")) expect(code).toContain("Copyright Example");
    expect(options).toEqual({ banner: { js: banner }, footer: { js: footer } });
    // Without the condition of the banner, this throws for the missing `WorkerScript`.
    if (banner.startsWith("if")) await import(pathToFileURL(marked).href);
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild keeps a notice at the end of a footer without a semicolon",
  async () => {
    const noted = join(folder, "noted.mjs");

    await Bun.write(entry, "export const greet = (name) => `Hello ${name}!`;");
    await build({ entryPoints: [entry], outfile: noted, footer: { js: "globalThis.ready = true\n//! Mine" }, legalComments: "eof", plugins: [qmlModernJs()] });

    expect(readText(noted)).toContain("//! Mine");
  },
  BUILD_LIMIT_MS,
);

test.each(["", "export const reason = 1;"])(
  "esbuild converts minified code that always throws: %p",
  async (start) => {
    const thrown = join(folder, "thrown.mjs");
    const shorten = changeOutputs(async (code) => (await transform(code, { minify: true })).code);

    // Without an export, this has the same size before and after the build, as a copy has.
    await Bun.write(entry, `${start}throw new Error(["Not available"].at(-1));\n`);
    await build({ entryPoints: [entry], outfile: thrown, plugins: [shorten, qmlModernJs()] });

    const code = readText(thrown);

    expect(code).toContain("Not available");
    expect(code).not.toContain(".at(-1)");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild writes the legal comments of a package to a file of their own",
  async () => {
    const outdir = join(folder, "legal");

    await Bun.write(entry, "/*! Mine */\nexport const greet = (name) => `Hello ${name}!`;");
    await build({ entryPoints: [entry], outdir, legalComments: "external", plugins: [qmlModernJs()] });

    expect(readText(join(outdir, "entry.mjs"))).toContain(".concat(");
    expect(readText(join(outdir, "entry.mjs.LEGAL.txt"))).toContain("Mine");
  },
  BUILD_LIMIT_MS,
);

test.each([{ sourcemap: "inline" }, { define: {} }] satisfies BuildOptions[])(
  "esbuild stops when a later plugin sets %p",
  async (option) => {
    const stopped = join(folder, "stopped.mjs");
    const later: Plugin = { name: "later", setup: ({ initialOptions }) => void Object.assign(initialOptions, option) };

    await Bun.write(entry, "export const greet = (name) => `Hello ${name}!`;");
    await expect(build({ entryPoints: [entry], outfile: stopped, logLevel: "silent", plugins: [qmlModernJs(), later] })).rejects.toThrow("Put this plugin after it");
    expect(existsSync(stopped)).toBe(false);
  },
  BUILD_LIMIT_MS,
);
