import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

import type { BuildOptions, BuildResult, Metafile, OutputFile, Plugin } from "esbuild";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml, describeMissing } from "./convert.ts";

const STDOUT = "<stdout>";

// The plugin gets the options object of the caller. A build that stops before `onStart` leaves the changes of the plugin in
// it, so the values of the caller stay here for the next build with the same object.
const callerValues = new WeakMap<BuildOptions, { metafile: boolean | undefined; write: boolean | undefined }>();

const readOld = (path: string) =>
  readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;

    throw error;
  });

// esbuild also compares the paths without their capitals.
const getRealPath = async (path: string) => (await realpath(path).catch(() => path)).toLowerCase();

const isSame = (contents: Uint8Array, old: Uint8Array | undefined) => old !== undefined && Buffer.compare(contents, old) === 0;

/** Writes all the files, or puts the old ones back. */
async function writeFiles(files: OutputFile[]) {
  const olds = await Promise.all(files.map(async ({ path }) => ({ path, old: await readOld(path) })));

  try {
    for (const [index, { contents, path }] of files.entries()) {
      if (isSame(contents, olds[index]?.old)) continue;

      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents);
    }
  } catch (error) {
    await Promise.allSettled(olds.map(({ old, path }) => (old ? writeFile(path, old) : rm(path, { force: true }))));

    throw error;
  }
}

/** The plugin for esbuild. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    setup({ initialOptions: options, onEnd, onLoad, onResolve, onStart }) {
      const { absWorkingDir = process.cwd(), allowOverwrite, loader = {} } = options;
      const { metafile, write } = callerValues.get(options) ?? options;

      callerValues.set(options, { metafile, write });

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

      onStart(() => {
        Object.assign(options, { metafile, write });
        callerValues.delete(options);
      });
      onResolve({ filter: new RegExp(`^${RUNTIME}$`) }, ({ kind }) =>
        kind === "require-call" ? { path: RUNTIME, namespace: "qml-modern-js" } : { path: RUNTIME, external: true },
      );
      onLoad({ filter: /./, namespace: "qml-modern-js" }, () => ({ contents: RUNTIME_BRIDGE }));

      // Like esbuild, this takes the loader of the longest extension.
      const isCopied = (path: string) => {
        const [, ...parts] = basename(path).split(".");
        const extension = parts.map((_, index) => `.${parts.slice(index).join(".")}`).find((name) => loader[name]);

        return extension !== undefined && loader[extension] === "copy";
      };

      // A file that the app imports, such as a picture, has no entry point, and CSS has no exports. A copied file has an
      // empty list of exports, but a plugin can also give code for a file with the extension of a copied one.
      const isBundle = ({ entryPoint, exports }: Metafile["outputs"][string]) =>
        entryPoint !== undefined && exports !== undefined && (exports.length > 0 || !isCopied(entryPoint));

      const convertFile = async (file: OutputFile, details: { bytes: number }) => {
        file.contents = new TextEncoder().encode(await convertForQml(file.text));
        file.hash = createHash("sha256").update(file.contents).digest("base64url");
        details.bytes = file.contents.length;
      };

      const checkPlaces = async (files: OutputFile[], inputs: string[]) => {
        if (files.some(({ path }) => path === STDOUT)) throw new Error("Give esbuild an `outfile` or an `outdir`.");

        // esbuild makes this check only when it writes the files itself.
        if (allowOverwrite) return;

        const sources = new Set(await Promise.all(inputs.map((name) => getRealPath(resolve(absWorkingDir, name)))));

        for (const { path } of files) {
          if (sources.has(await getRealPath(path))) throw new Error(`The output ${path} is also an input of the build.`);
        }
      };

      onEnd(async (result: BuildResult) => {
        const { errors, metafile: details, outputFiles } = result;

        if (errors.length > 0) return;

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

          if (!isBundle(found[1])) continue;

          await convertFile(file, found[1]);

          for (const { external, kind, path } of found[1].imports) {
            if (external && kind === "require-call") missing.add(path);
          }
        }

        if (write !== false) {
          await checkPlaces(files, Object.keys(details.inputs));
          await writeFiles(files);
        }

        if (!metafile) Object.assign(result, { metafile: undefined });

        return { warnings: [...missing].map((name) => ({ text: describeMissing(name) })) };
      });
    },
  };
}
