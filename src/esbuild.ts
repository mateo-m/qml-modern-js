import { createHash } from "node:crypto";
import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

import type { BuildOptions, BuildResult, Metafile, OutputFile, Plugin } from "esbuild";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml, describeMissing } from "./convert.ts";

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

// An empty module that esbuild adds to each file of code, and not to CSS or to a file that it only copies.
const MARK = `${NAMESPACE}:code`;

const canBeCode = (name: string, loaders: BuildOptions["loader"] = {}) => {
  const ending = extname(name);

  return ending in loaders ? /^[jt]sx?$/.test(loaders[ending] ?? "") : /^(\.[cm]?[jt]sx?)?$/.test(ending);
};

/** The plugin for esbuild. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    setup({ esbuild, initialOptions: options, onEnd, onLoad, onResolve, onStart }) {
      if (USED in options) {
        throw new Error("The plugin already changed these options for another build. Make new options for each build, for example in a function.");
      }

      const { absWorkingDir = process.cwd(), allowOverwrite, inject: ownInject = [], logLevel = "warning", metafile, write } = options;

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
      options.inject = [...ownInject, MARK];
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

      let hasMark = false;

      onStart(() => {
        hasMark = false;
      });
      onResolve({ filter: new RegExp(`^${MARK}$`) }, () => ({ path: MARK, namespace: NAMESPACE }));
      onResolve({ filter: new RegExp(`^${RUNTIME}$`) }, ({ kind }) =>
        kind === "require-call" ? { path: RUNTIME, namespace: NAMESPACE } : { path: RUNTIME, external: true },
      );
      onLoad({ filter: /./, namespace: NAMESPACE }, ({ path }) => {
        if (path !== MARK) return { contents: RUNTIME_BRIDGE };

        hasMark = true;

        return { contents: "" };
      });

      const readIdentity = (name: string) => getIdentity(resolve(absWorkingDir, name));

      /**
       * The files of `inject`, as esbuild found them itself. It adds them and the mark to each other file of code, as imports that it does not
       * follow there. The conversion refuses such an import of the file itself. It leaves out the namespace of a plugin, and what comes after the path.
       */
      const findAdded = (sources: Metafile["inputs"]) => {
        const marked = Object.values(sources).find(({ imports }) => imports.some(({ path }) => path === MARK));

        return marked?.imports.filter(({ external, kind, path }) => external && kind === "import-statement" && path !== MARK).map(({ path }) => path);
      };

      /** Another plugin can already have changed the contents and the size of the output, thus they do not tell. */
      const isCode = async ({ entryPoint, exports }: Metafile["outputs"][string], sources: Metafile["inputs"]) => {
        if (entryPoint === undefined || exports === undefined) return false;
        if (exports.length > 0 || sources[entryPoint]?.imports.some(({ path }) => path === MARK)) return true;
        // Without files of your own in `inject`, each file of code has the mark.
        if (!options.inject?.some((name) => name !== MARK)) return false;

        const names = listPaths(entryPoint);
        const added = findAdded(sources);

        if (added) {
          const identities = await Promise.all(names.map(readIdentity));
          const others = await Promise.all(added.map(readIdentity));

          return identities.some((identity) => identity && others.includes(identity)) || names.some((name) => added.some((path) => name.endsWith(`:${path}`)));
        }

        if (!names.some((name) => canBeCode(name, options.loader))) return false;

        throw new Error(`No file of this build gets the files of \`inject\`, so the plugin cannot tell whether ${entryPoint} is code. Remove \`inject\` from this build.`);
      };

      const convertFile = async (file: OutputFile, details: { bytes: number }) => {
        file.contents = new TextEncoder().encode(await convertForQml(file.text));
        file.hash = createHash("sha256").update(file.contents).digest("base64url");
        details.bytes = file.contents.length;
      };

      const writeAll = async (files: OutputFile[], inputs: string[]) => {
        if (files.some(({ path }) => path === STDOUT)) throw new Error("Give esbuild an `outfile` or an `outdir`.");

        // esbuild makes this check only when it writes the files itself.
        const sources = allowOverwrite ? [] : await Promise.all(inputs.flatMap(listPaths).map(readIdentity));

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

        if (!hasMark) throw new Error(`Another plugin gave its own answer for the import ${MARK}, or removed it from \`inject\`. Leave it to this plugin.`);

        // esbuild follows a link to the folder, but without a link it keeps the capitals of the option.
        const workingFolders = [absWorkingDir, await realpath(absWorkingDir)];
        const outputs = Object.entries(details.outputs);
        // Another plugin can add a file to the result. esbuild does not write such a file.
        const files: OutputFile[] = [];
        const missing = new Set<string>();

        for (const file of outputFiles) {
          // esbuild gives one file without a path when the options have no place for it.
          const found = file.path === STDOUT ? outputs[0] : outputs.find(([name]) => workingFolders.some((folder) => resolve(folder, name) === file.path));

          if (!found) continue;

          files.push(file);

          if (!(await isCode(found[1], details.inputs))) continue;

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
