import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { BuildResult, Metafile, OutputFile, Plugin } from "esbuild";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml } from "./convert.ts";

const STDOUT = "<stdout>";

/** The plugin for esbuild. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    setup({ initialOptions: options, onEnd, onLoad, onResolve, onStart }) {
      const { absWorkingDir = process.cwd(), allowOverwrite, metafile, write } = options;
      const copied = Object.entries(options.loader ?? {}).flatMap(([extension, loader]) => (loader === "copy" ? [extension] : []));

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
      // The conversion makes no source map, and the one of esbuild does not fit its result.
      options.sourcemap = false;
      options.metafile = true;
      options.write = false;

      // These are the options of the caller, who can use the same object for the next build.
      onStart(() => void Object.assign(options, { metafile, write }));
      onResolve({ filter: new RegExp(`^${RUNTIME}$`) }, ({ kind }) =>
        kind === "require-call" ? { path: RUNTIME, namespace: "qml-modern-js" } : { path: RUNTIME, external: true },
      );
      onLoad({ filter: /./, namespace: "qml-modern-js" }, () => ({ contents: RUNTIME_BRIDGE }));

      // A file that the app imports, such as a picture, has no entry point, and CSS has no exports.
      const isBundle = ({ entryPoint, exports }: Metafile["outputs"][string]) =>
        entryPoint !== undefined && exports !== undefined && !copied.some((extension) => entryPoint.endsWith(extension));

      const convertFile = async (file: OutputFile, details: { bytes: number }) => {
        file.contents = new TextEncoder().encode(await convertForQml(file.text));
        file.hash = createHash("sha256").update(file.contents).digest("base64url");
        details.bytes = file.contents.length;
      };

      const writeAll = async (files: OutputFile[], inputs: string[]) => {
        // esbuild makes this check only when it writes the files itself. It also compares the paths without their capitals.
        const sources = new Set(inputs.map((name) => resolve(absWorkingDir, name).toLowerCase()));
        const source = files.find(({ path }) => sources.has(path.toLowerCase()));

        if (source && !allowOverwrite) throw new Error(`The output ${source.path} is also an input of the build.`);

        if (files.some(({ path }) => path === STDOUT)) throw new Error("Give esbuild an `outfile` or an `outdir`.");

        for (const { contents, path } of files) {
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, contents);
        }
      };

      onEnd(async (result: BuildResult) => {
        const { errors, metafile: details, outputFiles: files = [] } = result;

        if (errors.length > 0 || !details) return;

        const outputs = Object.entries(details.outputs);

        for (const file of files) {
          // esbuild gives one file without a path when the options have no place for it.
          const found = file.path === STDOUT ? outputs[0] : outputs.find(([name]) => resolve(absWorkingDir, name) === file.path);

          if (found && isBundle(found[1])) await convertFile(file, found[1]);
        }

        if (write !== false) await writeAll(files, Object.keys(details.inputs));
        if (!metafile) Object.assign(result, { metafile: undefined });
      });
    },
  };
}
