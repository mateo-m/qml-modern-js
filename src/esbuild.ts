import { createHash } from "node:crypto";
import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { BuildResult, Metafile, OutputFile, Plugin } from "esbuild";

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

/** esbuild copies a file as it is, and adds nothing around it. Its file of legal comments has no input. With no map in the full result, another plugin can have removed them, so the size must also be the same. With a map, the size can be other: another plugin can change a copy. */
const isCopy = ({ bytes, exports, inputs }: Metafile["outputs"][string], details: Metafile, hasMaps: boolean) => {
  const parts = Object.entries(inputs);

  return (
    exports.length === 0 &&
    parts.length < 2 &&
    parts.every(([name, { bytesInOutput }]) => {
      const input = details.inputs[name];

      return input?.format === undefined && input?.bytes === bytesInOutput && (hasMaps || bytes === bytesInOutput);
    })
  );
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
      // esbuild makes a source map for code, and none for a file that it only copies. Nothing else tells these two apart for each entry.
      // esbuild refuses the option when the output has no place.
      const chooseSourceMap = () => (options.outfile || options.outdir ? "external" : false);

      options.sourcemap = chooseSourceMap();
      options.sourcesContent = false;
      options.metafile = true;
      options.write = false;

      onStart(() => {
        if (options.sourcemap !== chooseSourceMap()) throw new Error("Another plugin changed `sourcemap`, `outdir`, or `outfile`. Put this plugin after it.");
      });
      onResolve({ filter: new RegExp(`^${RUNTIME}$`) }, ({ kind }) =>
        kind === "require-call" ? { path: RUNTIME, namespace: NAMESPACE } : { path: RUNTIME, external: true },
      );
      onLoad({ filter: /./, namespace: NAMESPACE }, () => ({ contents: RUNTIME_BRIDGE }));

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
        const maps = new Set(outputs.filter(([name, output]) => name.endsWith(".map") && Object.keys(output.inputs).length === 0).map(([name]) => name));
        // Another plugin can add a file to the result. esbuild does not write such a file.
        const files: OutputFile[] = [];
        const missing = new Set<string>();

        for (const file of outputFiles) {
          const isNameless = file.path === STDOUT;
          const found = isNameless ? outputs[0] : outputs.find(([name]) => [absWorkingDir, workingFolder].some((folder) => resolve(folder, name) === file.path));

          if (!found) continue;

          if (maps.has(found[0])) {
            result.outputFiles = result.outputFiles?.filter((other) => other !== file);
            continue;
          }

          files.push(file);

          // CSS also has a source map, but no `exports`.
          if (!found[1].exports) continue;

          if (!isNameless && !maps.has(`${found[0]}.map`)) {
            if (isCopy(found[1], details, maps.size > 0)) continue;

            throw new Error(`The source map of ${found[0]} is not in \`metafile\`. Another plugin removed it, or changed the size of a copied file in a build without code. This plugin needs the source map, and removes it later.`);
          }

          await convertFile(file, found[1]);

          for (const { external, kind, path } of found[1].imports) {
            if (external && kind === "require-call") missing.add(path);
          }
        }

        for (const name of maps) delete details.outputs[name];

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
