import { createHash } from "node:crypto";
import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { BuildOptions, BuildResult, Metafile, OutputFile, Plugin } from "esbuild";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml, describeMissing } from "./convert.ts";

type Output = Metafile["outputs"][string];

const STDOUT = "<stdout>";
const NAMESPACE = "qml-modern-js";

// A copy of the options, such as `{ ...options }`, also has it.
const USED = Symbol.for(NAMESPACE);

/** Two paths of the same file give the same text, also through a link. */
const getIdentity = async (path: string) => {
  const details = await stat(path, { bigint: true }).catch(() => undefined);

  return details && `${details.dev}:${details.ino}`;
};

/** An import can have more after the path, as in `./core.mjs?raw`. But `?` and `#` can also be in the name of a file, so each can be the end. */
const listPaths = (name: string) => {
  const ends = [...name.matchAll(/[?#]/g)].map(({ index }) => index);

  return [name, ...ends.map((end) => name.slice(0, end))];
};

// esbuild adds each injected file to each file of code that it reads, and lists it in `metafile` as an import. It adds nothing to a file that it only copies.
const EMPTY = "./qml-modern-js-empty";

/** As in esbuild, the longest extension counts. */
const isCopyLoader = (name: string, loader: Record<string, string> = {}) => {
  const [extension] = Object.keys(loader)
    .filter((key) => key && name.endsWith(key))
    .toSorted((first, second) => second.length - first.length);

  return extension !== undefined && loader[extension] === "copy";
};

const isCopied = (name: string, { bytes, inputs }: Output, { inputs: sources }: Metafile, { inject, loader }: BuildOptions) => {
  // esbuild injects nothing into the injected files themselves, and one of them can also be an entry point.
  if (!inject?.some((path) => path !== EMPTY)) return true;

  const size = inputs[name]?.bytesInOutput;

  // A copy has the size of its file. Code is longer than its parts, because esbuild adds a comment or a line end. But another plugin can change a copy, and then report the new size.
  return size === sources[name]?.bytes && (size === bytes || isCopyLoader(name, loader));
};

const isCode = (output: Output, details: Metafile, options: BuildOptions) => {
  // CSS has no `exports`.
  if (!output.exports) return false;
  // JSON and text become code, but have no import.
  if (output.exports.length > 0) return true;

  return Object.keys(output.inputs).some((name) => details.inputs[name]?.imports.length || !isCopied(name, output, details, options));
};

/** The plugin for esbuild. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    setup({ esbuild, initialOptions: options, onEnd, onLoad, onResolve, onStart }) {
      if (USED in options) {
        throw new Error("The plugin already changed these options for another build. Make new options for each build, for example in a function.");
      }

      const { absWorkingDir = process.cwd(), allowOverwrite, logLevel = "warning", metafile, write } = options;

      Object.assign(options, { [USED]: true });

      if (options.platform === undefined) {
        options.platform = "neutral";
        options.mainFields ??= ["module", "main"];
      }

      options.outExtension = { ".js": ".mjs", ...options.outExtension };
      // Without `process`, esbuild leaves out the code that a package has only for Node.js, and with it the imports of Node.js.
      options.define = {
        fetch: "undefined",
        process: "undefined",
        "process.env.NODE_ENV": '"production"',
        ...options.define,
      };
      options.bundle = true;
      options.format = "esm";
      options.splitting = false;
      options.target = "esnext";
      // Without this, esbuild writes the path of each CommonJS file into the bundle.
      options.minifyIdentifiers = true;
      options.sourcemap = false;
      options.inject = [...(options.inject ?? []), EMPTY];
      options.metafile = true;
      options.write = false;

      onStart(() => {
        if (options.sourcemap || !options.inject?.includes(EMPTY)) throw new Error("Another plugin changed `sourcemap` or `inject`. Put this plugin after it.");
      });
      onResolve({ filter: new RegExp(`^${RUNTIME}$`) }, ({ kind }) =>
        kind === "require-call" ? { path: RUNTIME, namespace: NAMESPACE } : { path: RUNTIME, external: true },
      );
      onResolve({ filter: new RegExp(`^${EMPTY}$`) }, () => ({ path: EMPTY, namespace: NAMESPACE }));
      onLoad({ filter: /./, namespace: NAMESPACE }, ({ path }) => ({ contents: path === RUNTIME ? RUNTIME_BRIDGE : "" }));

      const convertFile = async (file: OutputFile, details: { bytes: number }) => {
        file.contents = new TextEncoder().encode(await convertForQml(file.text));
        file.hash = createHash("sha256").update(file.contents).digest("base64url");
        details.bytes = file.contents.length;
      };

      const writeAll = async (files: OutputFile[], inputs: string[], workingFolder: string) => {
        if (files.some(({ path }) => path === STDOUT)) throw new Error("Give esbuild an `outfile` or an `outdir`.");

        // esbuild makes this check only when it writes the files itself.
        const sources = allowOverwrite ? [] : await Promise.all(inputs.flatMap(listPaths).map((name) => getIdentity(resolve(workingFolder, name))));

        for (const { path } of files) {
          const identity = await getIdentity(path);

          if (identity && sources.includes(identity)) throw new Error(`The output ${path} is also an input of the build.`);
        }

        for (const { contents, path } of files) {
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, contents);
        }
      };

      onEnd(async (result: BuildResult) => {
        const { errors, metafile: details, outputFiles } = result;

        if (errors.length > 0) return undefined;

        if (!details || !outputFiles) {
          throw new Error("The result of the build has no `metafile` or no `outputFiles`. Another plugin removed them, or changed `metafile` or `write`.");
        }

        // esbuild follows a link to the folder, but without a link it keeps the capitals of the option.
        const workingFolder = await realpath(absWorkingDir);
        const outputs = Object.entries(details.outputs);
        // Another plugin can add a file to the result. esbuild does not write such a file.
        const files: OutputFile[] = [];
        const missing = new Set<string>();

        for (const file of outputFiles) {
          const isNameless = file.path === STDOUT;
          const found = isNameless ? outputs[0] : outputs.find(([name]) => [absWorkingDir, workingFolder].some((folder) => resolve(folder, name) === file.path));

          if (!found) continue;

          files.push(file);

          if (!isCode(found[1], details, options)) continue;

          await convertFile(file, found[1]);

          for (const { external, kind, path } of found[1].imports) {
            if (external && kind === "require-call") missing.add(path);
          }
        }

        if (write !== false) await writeAll(files, Object.keys(details.inputs), workingFolder);
        if (!metafile) Object.assign(result, { metafile: undefined });

        const warnings = [...missing].map((name) => ({ text: describeMissing(name) }));

        // esbuild prints no warning that a plugin gives after the build.
        if (!["silent", "error"].includes(logLevel)) {
          for (const text of await esbuild.formatMessages(warnings, { kind: "warning" })) console.warn(text);
        }

        return { warnings };
      });
    },
  };
}
