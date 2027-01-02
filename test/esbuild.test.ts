import { expect, spyOn, test } from "bun:test";
import { existsSync, linkSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { build, context } from "esbuild";
import type { BuildOptions, Plugin } from "esbuild";

import { qmlModernJs } from "../src/esbuild.ts";
import { BUILD_LIMIT_MS, createFinder, entry, folder, load, outfile, readText } from "./builds.ts";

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
