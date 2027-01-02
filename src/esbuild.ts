import { createHash } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { BuildResult, Metafile, OutputFile, Plugin } from "esbuild";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml, describeMissing } from "./convert.ts";

const STDOUT = "<stdout>";

// A copy of the options, such as `{ ...options }`, also has it.
const USED = Symbol.for("qml-modern-js");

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

// As a banner, esbuild puts it only in the code that it makes. It is the same in each build, because the hash in the name of a file depends on it.
const MARK = "/* qml-modern-js converts this file */";

/** esbuild also lists CSS, and files that it only copies. Another plugin can already have changed the contents and the `bytes` of the output. */
const isCode = ({ contents, path, text }: OutputFile, { entryPoint, exports, inputs }: Metafile["outputs"][string], sources: Metafile["inputs"]) => {
  if (entryPoint === undefined || exports === undefined) return false;
  if (exports.length > 0) return true;

  const [first, ...others] = Object.entries(inputs);

  // Only code can have another length than its source, or more than one source.
  if (first === undefined || others.length > 0 || first[1].bytesInOutput !== sources[first[0]]?.bytes) return true;
  if (contents.length === first[1].bytesInOutput) return false;
  if (text.includes(MARK)) return true;

  throw new Error(
    `Another plugin changed ${path}. The file has no exports, so nothing tells if it is code or a copy. Leave this file out of the other plugin.`,
  );
};

/** The plugin for esbuild. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    setup({ esbuild, initialOptions: options, onEnd, onLoad, onResolve }) {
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
      options.banner = { ...options.banner, js: `${options.banner?.["js"] ?? ""}\n${MARK}` };
      options.bundle = true;
      options.format = "esm";
      options.splitting = false;
      options.target = "esnext";
      // Without this, esbuild writes the path of each CommonJS file into the bundle.
      options.minifyIdentifiers = true;
      // The conversion makes no source map, and the one of esbuild does not fit its result.
      options.sourcemap = false;
      options.metafile = true;
      options.write = false;

      onResolve({ filter: new RegExp(`^${RUNTIME}$`) }, ({ kind }) =>
        kind === "require-call" ? { path: RUNTIME, namespace: "qml-modern-js" } : { path: RUNTIME, external: true },
      );
      onLoad({ filter: /./, namespace: "qml-modern-js" }, () => ({ contents: RUNTIME_BRIDGE }));

      const convertFile = async (file: OutputFile, details: { bytes: number }) => {
        file.contents = new TextEncoder().encode(await convertForQml(file.text));
        file.hash = createHash("sha256").update(file.contents).digest("base64url");
        details.bytes = file.contents.length;
      };

      const writeAll = async (files: OutputFile[], inputs: string[]) => {
        if (files.some(({ path }) => path === STDOUT)) throw new Error("Give esbuild an `outfile` or an `outdir`.");

        // esbuild makes this check only when it writes the files itself.
        const sources = allowOverwrite ? [] : await Promise.all(inputs.flatMap(listPaths).map((name) => getIdentity(resolve(absWorkingDir, name))));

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

        const outputs = Object.entries(details.outputs);
        // Another plugin can add a file to the result. esbuild does not write such a file.
        const files: OutputFile[] = [];
        const missing = new Set<string>();

        for (const file of outputFiles) {
          // esbuild gives one file without a path when the options have no place for it.
          const found = file.path === STDOUT ? outputs[0] : outputs.find(([name]) => resolve(absWorkingDir, name) === file.path);

          if (!found) continue;

          files.push(file);

          if (!isCode(file, found[1], details.inputs)) continue;

          await convertFile(file, found[1]);

          for (const { external, kind, path } of found[1].imports) {
            if (external && kind === "require-call") missing.add(path);
          }
        }

        if (write !== false) await writeAll(files, Object.keys(details.inputs));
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
