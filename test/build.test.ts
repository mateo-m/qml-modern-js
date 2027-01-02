import { afterAll, expect, spyOn, test } from "bun:test";
import { copyFileSync, existsSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build, context, transform } from "esbuild";
import type { BuildOptions, Plugin } from "esbuild";
import { build as buildWithVite } from "vite";
import type { Rolldown } from "vite";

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

test.each(["core.mjs", "core.cjs", undefined])(
  "esbuild converts the code of the entry for the outfile %p",
  async (name) => {
    await Bun.write(entry, "export const greet = (name: string) => `Hello ${name}!`;");

    const { outputFiles, metafile } = await build({
      entryPoints: [entry],
      ...(name ? { outfile: join(folder, name) } : {}),
      write: false,
      metafile: true,
      plugins: [qmlModernJs()],
    });
    const [output] = Object.values(metafile.outputs);

    expect(outputFiles[0]?.text).toContain(".concat(");
    expect(output?.bytes).toBe(outputFiles[0]?.contents.length);
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild leaves the files that the app imports as they are",
  async () => {
    const worker = "WorkerScript.onMessage = (data) => WorkerScript.sendMessage(`${data}`);";

    await Bun.write(join(folder, "worker.js"), worker);
    await Bun.write(join(folder, "worker.ts"), 'import path from "./worker.js"; export const read = () => path;');

    const { outputFiles } = await build({
      entryPoints: [join(folder, "worker.ts")],
      outfile,
      loader: { ".js": "file" },
      write: false,
      plugins: [qmlModernJs()],
    });

    expect(outputFiles.map(({ text }) => text)).toContain(worker);
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild gives a file the same hash in each build, and leaves no mark in it",
  async () => {
    const getFile = async () => {
      const options: BuildOptions = { entryPoints: [entry], outdir: folder, entryNames: "[name]-[hash]", write: false };
      const { outputFiles } = await build({ ...options, plugins: [qmlModernJs()] });

      return outputFiles?.[0];
    };

    await Bun.write(entry, "export const one = 1;");

    const first = await getFile();

    expect((await getFile())?.path).toBe(first?.path);
    expect(first?.text).not.toContain("converts this file");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild copies a QML file next to the code",
  async () => {
    const screen = join(folder, "Screen.qml");

    await Bun.write(screen, "Item {}");
    await Bun.write(entry, "export const one = 1;");
    await Bun.write(join(folder, "look.css"), "a { color: red }");

    const { outputFiles } = await build({
      entryPoints: [screen, entry, join(folder, "look.css")],
      outdir: join(folder, "copies"),
      loader: { ".qml": "copy" },
      write: false,
      plugins: [qmlModernJs()],
    });

    expect(outputFiles.map(({ path }) => basename(path))).toEqual(["Screen.qml", "entry.mjs", "look.css"]);
    expect(outputFiles[0]?.text).toBe("Item {}");
    expect(outputFiles[2]?.text).toContain("color: red");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild asks for a place when it has none",
  async () => {
    await Bun.write(entry, "export const one = 1;");
    await expect(build({ entryPoints: [entry], logLevel: "silent", plugins: [qmlModernJs()] })).rejects.toThrow("`outfile`");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild writes nothing over an input",
  async () => {
    const source = join(folder, "source.mjs");
    const options = { entryPoints: [source], outfile: source, logLevel: "silent" } satisfies BuildOptions;

    await Bun.write(source, "export const one = 1;");
    await expect(build({ ...options, plugins: [qmlModernJs()] })).rejects.toThrow("is also an input");
    expect(readFileSync(source, "utf-8")).toBe("export const one = 1;");

    await build({ ...options, allowOverwrite: true, plugins: [qmlModernJs()] });
    expect(readFileSync(source, "utf-8")).not.toBe("export const one = 1;");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild writes no file when one of them has an error",
  async () => {
    const good = join(folder, "good.ts");
    const bad = join(folder, "bad.ts");
    const outdir = join(folder, "two");
    const options: BuildOptions = { entryPoints: [good, bad], outdir, logLevel: "silent" };

    await Bun.write(good, "export const one = 1;");
    await Bun.write(bad, createFinder("(?<=a)b"));
    await expect(build({ ...options, plugins: [qmlModernJs()] })).rejects.toThrow("lookbehind");

    const refuse: Plugin = { name: "refuse", setup: ({ onEnd }) => onEnd(() => ({ errors: [{ text: "Refused" }] })) };

    await expect(build({ ...options, entryPoints: [good], plugins: [refuse, qmlModernJs()] })).rejects.toThrow("Refused");
    expect(existsSync(outdir)).toBe(false);
  },
  BUILD_LIMIT_MS,
);

const readText = (path: string) => readFileSync(path, "utf-8");

test(
  "esbuild stops for options that another build already used, and writes nothing",
  async () => {
    const place = join(folder, "again.mjs");
    const options: BuildOptions = { entryPoints: [entry], outfile: place, logLevel: "silent", plugins: [qmlModernJs()] };

    await Bun.write(entry, "export const one = 1;");
    await build(options);
    await Bun.write(place, "old");

    for (const again of [options, { ...options, write: false }]) {
      await expect(build(again)).rejects.toThrow("Make new options for each build");
    }

    expect(readText(place)).toBe("old");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild does not write a file that another plugin adds to the result",
  async () => {
    const screen = join(folder, "Added.qml");
    const added = { path: screen, contents: new Uint8Array(), hash: "", text: "" };
    const add: Plugin = {
      name: "add",
      setup: ({ onEnd }) => onEnd(({ outputFiles }) => void outputFiles?.push(added)),
    };

    await Bun.write(screen, "Item {}");
    await Bun.write(entry, "export const one = 1;");
    await build({ entryPoints: [entry], outfile, plugins: [add, qmlModernJs()] });

    expect(readText(screen)).toBe("Item {}");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild stops when another plugin removes the details of the build",
  async () => {
    const remove: Plugin = {
      name: "remove",
      setup: ({ onEnd }) => onEnd((result) => void Reflect.deleteProperty(result, "metafile")),
    };

    await expect(
      build({ entryPoints: [entry], outfile, logLevel: "silent", plugins: [remove, qmlModernJs()] }),
    ).rejects.toThrow("no `metafile`");
  },
  BUILD_LIMIT_MS,
);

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

test(
  "esbuild writes nothing over an input that has a second path",
  async () => {
    const real = join(folder, "real");
    const link = join(folder, "link");

    await Bun.write(join(real, "core.mjs"), "export const one = 1;");
    symlinkSync(real, link, "junction");

    for (const [from, to] of [[real, link], [link, real]] as const) {
      const options = { entryPoints: [join(from, "core.mjs")], outfile: join(to, "core.mjs") };

      await expect(build({ ...options, logLevel: "silent", plugins: [qmlModernJs()] })).rejects.toThrow("is also an input");
    }

    expect(readText(join(real, "core.mjs"))).toBe("export const one = 1;");
  },
  BUILD_LIMIT_MS,
);

test(
  "esbuild writes nothing over an input that has a second name",
  async () => {
    const first = join(folder, "first-name.mjs");
    const second = join(folder, "second-name.mjs");

    await Bun.write(first, "export const one = 1;");
    linkSync(first, second);
    await expect(
      build({ entryPoints: [first], outfile: second, logLevel: "silent", plugins: [qmlModernJs()] }),
    ).rejects.toThrow("is also an input");
    expect(readText(first)).toBe("export const one = 1;");
  },
  BUILD_LIMIT_MS,
);

test.each(["?raw", "#part", "?v=1#part", "?url=../../assets/ui.svg"])(
  "esbuild writes nothing over an input that an import names with %s",
  async (suffix) => {
    const source = join(folder, "suffix.mjs");

    await Bun.write(source, "export const one = 1;");
    await Bun.write(entry, `export * from "./suffix.mjs${suffix}";`);
    await expect(
      build({ entryPoints: [entry], outfile: source, logLevel: "silent", plugins: [qmlModernJs()] }),
    ).rejects.toThrow("is also an input");
    expect(readText(source)).toBe("export const one = 1;");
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
      expect(readText(join(outdir, "same-length.mjs"))).toContain(".concat(");
      expect(readText(join(outdir, "same-length.worker.js"))).toBe(await change(code));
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

const addLast: Plugin = {
  name: "add",
  setup({ initialOptions }) {
    initialOptions.inject = [...(initialOptions.inject ?? []), "./last.ts"];
  },
};

const serveLast: Plugin = {
  name: "serve",
  setup({ onLoad, onResolve }) {
    onResolve({ filter: /^virtual:last$/ }, () => ({ path: "last", namespace: "virtual", suffix: "?one" }));
    onLoad({ filter: /./, namespace: "virtual" }, () => ({ contents: "WorkerScript.onMessage = (e) => WorkerScript.sendMessage(`Hello ${e}!`);" }));
  },
};

// Only Windows finds the same file for it.
const swapCase = (path: string) => (process.platform === "win32" ? path.toLowerCase() : path);

test.each([
  ["no extension", { inject: ["./last"] }],
  ["the extension of its output", { inject: ["./last.js"] }],
  ["no folder", { inject: ["last.ts"] }],
  ["an absolute path", { inject: [join(folder, "names", "last.ts")] }],
  ["a path with other capitals", { absWorkingDir: swapCase(join(folder, "names")), inject: [join(folder, "names", "last.ts")] }],
  ["the name of a file, with external packages", { inject: ["last.ts"], packages: "external" }],
  ["the name of a file and an alias for it", { inject: ["last.ts"], alias: { "last.ts": "./other.ts" } }],
  ["an alias", { inject: ["start"], alias: { start: "./last.ts" } }],
  ["text after the path", { entryPoints: { last: "./last.ts?one=a/b" }, inject: ["./last?one=a/b"] }],
  ["a plugin that adds it", { plugins: [qmlModernJs(), addLast] }],
  ["a plugin that makes it", { entryPoints: { last: "virtual:last" }, inject: ["virtual:last"], plugins: [serveLast, qmlModernJs()] }],
] satisfies [string, BuildOptions][])(
  "esbuild converts a script that is also injected by %s",
  async (_, { entryPoints, ...options }: BuildOptions) => {
    const source = join(folder, "names");

    await Bun.write(join(source, "last.ts"), "WorkerScript.onMessage = (e: string) => WorkerScript.sendMessage(`Hello ${e}!`);");
    await Bun.write(join(source, "other.ts"), 'const note = require("./note.txt");\nimport "./part";\nWorkerScript.onMessage = (e: string) => WorkerScript.sendMessage(`${note} ${e}!`);');
    await Bun.write(join(source, "part.ts"), "");
    await Bun.write(join(source, "note.txt"), "`${1}`");

    const entries = { last: "./last.ts", other: "./other.ts", note: "./note.txt" };
    const { outputFiles = [] } = await build({
      absWorkingDir: source,
      outdir: "out",
      loader: { ".txt": "copy" },
      plugins: [qmlModernJs()],
      write: false,
      ...options,
      entryPoints: { ...entries, ...entryPoints },
    });

    expect(outputFiles.map(({ path, text }) => [basename(path), text.includes(".concat(")]).sort()).toEqual([
      ["last.mjs", true],
      ["note.txt", false],
      ["other.mjs", true],
    ]);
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
  "esbuild stops when it adds the files to inject to no file",
  async () => {
    const source = join(folder, "alone");
    const options = { absWorkingDir: source, inject: ["./last.js"], loader: { ".txt": "copy" }, logLevel: "silent", outdir: "out", write: false } satisfies BuildOptions;

    await Bun.write(join(source, "last.js"), "globalThis.greet = (name) => `Hello ${name}!`;");
    await Bun.write(join(source, "note.txt"), "`${1}`");
    await expect(build({ ...options, entryPoints: ["./last.js"], plugins: [qmlModernJs()] })).rejects.toThrow("Remove `inject` from this build");

    const { outputFiles = [] } = await build({ ...options, entryPoints: ["./note.txt"], plugins: [qmlModernJs()] });

    expect(outputFiles.map(({ text }) => text)).toEqual(["`${1}`"]);
  },
  BUILD_LIMIT_MS,
);

const loadMark: Plugin = {
  name: "load",
  setup({ onLoad }) {
    onLoad({ filter: /./, namespace: "qml-modern-js" }, () => ({ contents: "globalThis.mine = 1;" }));
  },
};

const answerForMark: Plugin = {
  name: "answer",
  setup({ onLoad, onResolve }) {
    onResolve({ filter: /^qml-modern-js:/ }, ({ path }) => ({ path, namespace: "answer" }));
    onLoad({ filter: /./, namespace: "answer" }, () => ({ contents: "" }));
  },
};

const removeMark: Plugin = {
  name: "remove",
  setup({ initialOptions }) {
    initialOptions.inject = [];
  },
};

test.each([
  ["answers for", () => [answerForMark, qmlModernJs()]],
  ["loads", () => [loadMark, qmlModernJs()]],
  ["removes", () => [qmlModernJs(), removeMark]],
] as const)(
  "esbuild stops when another plugin %s the module that marks code",
  async (_, getPlugins) => {
    const stopped = join(folder, "stopped.mjs");

    await Bun.write(entry, "export const greet = (name) => `Hello ${name}!`;");
    await expect(build({ entryPoints: [entry], outfile: stopped, logLevel: "silent", plugins: getPlugins() })).rejects.toThrow(
      "Another plugin gave its own answer",
    );
    expect(existsSync(stopped)).toBe(false);
  },
  BUILD_LIMIT_MS,
);

test.each([
  ["inline", "/*! Notice of Zyxwv */"],
  ["eof", "Notice of Zyxwv"],
  ["linked", "core.mjs.LEGAL.txt"],
  ["none", undefined],
] as const)(
  "esbuild with the legal comments %p keeps them where they are",
  async (legalComments, text) => {
    await Bun.write(join(folder, "licensed.js"), "/*! Notice of Zyxwv */\nexport const one = 1;");
    await Bun.write(entry, 'export { one } from "./licensed.js";');
    await build({ entryPoints: [entry], outfile, legalComments, plugins: [qmlModernJs()] });

    const code = readText(outfile);

    if (text) expect(code).toContain(text);
    else expect(code).not.toContain("Zyxwv");
    expect((await load()).one).toBe(1);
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

test.each([
  [undefined, 1],
  ["error", 0],
] as const)(
  "esbuild with the log level %p prints %p warnings about a package that the app does not have",
  async (logLevel, count) => {
    const print = spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      await Bun.write(entry, 'declare const require: (name: string) => object; export const read = () => require("left-out");');
      await build({
        entryPoints: [entry],
        outfile,
        external: ["left-out"],
        ...(logLevel ? { logLevel } : {}),
        plugins: [qmlModernJs()],
      });
      expect(print.mock.calls.filter(([text]) => String(text).includes('"left-out"'))).toHaveLength(count);
    } finally {
      print.mockRestore();
    }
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
