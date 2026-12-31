import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { transformAsync } from "@babel/core";
import { build } from "esbuild";
import type { BuildOptions, BuildResult, Plugin } from "esbuild";

import { createDisplayNames, createScripts } from "./display-names.ts";
import { createQmlDeclarationsPlugin } from "./declarations.ts";
import { createQmlIterationPlugin } from "./iteration.ts";
import { createQmlSyntaxPlugin } from "./syntax.ts";
import { createZodPlugins, zodGuard } from "./zod.ts";

const packageFolder = join(import.meta.dirname, "..");

const findRuntimeFile = (name: string) =>
  join(import.meta.dirname, "runtime", `${name}${import.meta.path.endsWith(".ts") ? ".ts" : ".js"}`);

const UNSAFE_CALL = /\bnew Weak(?:Map|Set)\b|\bObject\.definePropert(?:y|ies)\b|\bprocess\.env\b/;

const LOOKBEHIND = /.{0,40}\(\?<[=!].{0,40}/;

/** The first esbuild step. A tool that builds again and again can keep an esbuild context here. */
export type BundleStep = (options: BuildOptions) => Promise<BuildResult>;

export type QmlBuild = {
  /** The TypeScript or JavaScript file that starts the app. Its exports are the exports of the bundle. */
  readonly entry: string;
  /** The `.mjs` file to write. */
  readonly outfile: string;
  /** Give this when the app uses Zod. */
  readonly zod?:
    | {
        /** The source files whose Zod schemas are created at their first use. esbuild tests it on the full path, with the RegExp syntax of Go. */
        readonly schemaFiles?: RegExp | undefined;
      }
    | undefined;
  /** More esbuild plugins for the first step. They run before the plugins of this package. */
  readonly plugins?: readonly Plugin[] | undefined;
  readonly alias?: Readonly<Record<string, string>> | undefined;
  readonly define?: Readonly<Record<string, string>> | undefined;
  readonly bundle?: BundleStep | undefined;
};

function readCode(result: BuildResult) {
  const [output] = result.outputFiles ?? [];

  if (output === undefined) throw new Error("esbuild gave no bundle.");

  return output.text;
}

/** Bundle an app for Qt 5.15, write the bundle to `outfile`, and return its code. */
export async function buildForQml({
  entry,
  outfile,
  zod,
  plugins = [],
  alias = {},
  define = {},
  bundle = build,
}: QmlBuild) {
  const zodSetup = findRuntimeFile("zod");

  const zodPlugins =
    zod === undefined
      ? [zodGuard]
      : createZodPlugins({
          entry: resolve(entry),
          setupFile: zodSetup,
          lazyModule: findRuntimeFile("lazy-schema"),
          schemaFiles: zod.schemaFiles,
        });

  const bundled = await bundle({
    entryPoints: [resolve(entry)],
    inject: [
      findRuntimeFile("builtins"),
      ...(zod === undefined ? [] : [zodSetup]),
      findRuntimeFile("globals"),
    ],
    write: false,
    outfile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    // Qt 5.15 reads ES2016. It also rejects a `const` that has the name of the getter around it, as in `get shape() { const shape = 1; }`. Short local names prevent this.
    target: "es2016",
    minifyIdentifiers: true,
    // esbuild cannot convert these RegExp forms to ES2016, and it converts the class and object forms to slow code. So it keeps them for Babel.
    supported: {
      // In Qt 6.12, a tagged template such as String.raw can stop the app at a garbage collection.
      "template-literal": false,
      "regexp-dot-all-flag": true,
      "regexp-named-capture-groups": true,
      "regexp-set-notation": true,
      "regexp-unicode-property-escapes": true,
      "class-field": true,
      "class-private-accessor": true,
      "class-private-brand-check": true,
      "class-private-field": true,
      "class-private-method": true,
      "class-private-static-accessor": true,
      "class-private-static-field": true,
      "class-private-static-method": true,
      "class-static-field": true,
      "object-rest-spread": true,
    },
    legalComments: "none",
    // The app and the injected files must share one copy of the runtime, or the timers of the app never reach `setTimeout`.
    alias: { ...alias, "qml-modern-js/runtime": findRuntimeFile("index") },
    define: {
      // esbuild stops with an internal error when `define` has an object and `inject` has files. So the value is JSON text.
      HOST_DISPLAY_NAMES: JSON.stringify(JSON.stringify(createDisplayNames())),
      HOST_SCRIPTS: JSON.stringify(createScripts()),
      fetch: "undefined",
      process: "undefined",
      "process.env.NODE_ENV": '"production"',
      ...define,
    },
    plugins: [
      ...plugins,
      ...zodPlugins,
      {
        name: "core-js-without-weak-map",
        // With this answer, the URL parser of core-js keeps its data on the object. Without it, the parser uses the WeakMap of Qt 5.15, which stops the app.
        setup: ({ onLoad }) => {
          onLoad({ filter: /weak-map-basic-detection\.js$/ }, () => ({
            contents: "module.exports = false;",
          }));
        },
      },
    ],
    // esbuild reads a module with a BigInt literal before it drops the module. The second step fails if a literal is still there.
    logOverride: { bigint: "silent" },
    logLevel: "warning",
  });

  const converted = await transformAsync(readCode(bundled), {
    // Babel finds its plugins from this folder, so an app does not have to install them.
    cwd: packageFolder,
    babelrc: false,
    configFile: false,
    compact: false,
    assumptions: { setPublicClassFields: true },
    sourceType: "module",
    plugins: [
      createQmlSyntaxPlugin(),
      createQmlIterationPlugin(),
      ["@babel/plugin-transform-spread", { loose: true }],
      "@babel/plugin-transform-destructuring",
      "@babel/plugin-transform-class-properties",
      // In Qt 5.15, an arrow function that reads `this` only inside a block, such as an `if` or a `switch`, gets undefined. esbuild can also convert arrow functions, but its code reads `this` before `super()`.
      "@babel/plugin-transform-arrow-functions",
      "@babel/plugin-transform-unicode-sets-regex",
      "@babel/plugin-transform-unicode-property-regex",
      // In Qt 5.15, a RegExp with the `u` flag finds a match only at the start of its search.
      "@babel/plugin-transform-unicode-regex",
      "@babel/plugin-transform-named-capturing-groups-regex",
      "@babel/plugin-transform-dotall-regex",
    ],
  });

  const contents = converted?.code;

  if (contents === undefined || contents === null) throw new Error("Babel gave no bundle.");

  // The first step writes WeakMap and defineProperty calls after it adds the injected files. So only a second step can replace them.
  const app = await build({
    stdin: { contents, resolveDir: packageFolder, loader: "js" },
    inject: ["arrays", "collections", "weak-collections", "properties", "iteration"].map(findRuntimeFile),
    define: {
      "Array.from": "hostCreateArray",
      "Object.defineProperties": "hostDefineProperties",
      "Object.defineProperty": "hostDefineProperty",
    },
    write: false,
    outfile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2016",
    // Without these two lines, esbuild writes a defineProperty call for each field of the injected classes. The option applies only to files that esbuild reads as TypeScript.
    loader: { ".js": "ts" },
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
    minify: true,
    legalComments: "none",
    logOverride: { bigint: "error" },
    logLevel: "warning",
  });

  const ordered = await transformAsync(readCode(app), {
    cwd: packageFolder,
    babelrc: false,
    configFile: false,
    minified: true,
    sourceType: "module",
    plugins: [createQmlDeclarationsPlugin()],
  });

  const code = ordered?.code;

  if (code === undefined || code === null) throw new Error("Babel gave no bundle.");

  const unsafeCall = UNSAFE_CALL.exec(code);

  if (unsafeCall !== null) {
    throw new Error(`The bundle has ${unsafeCall[0]}, which can stop the app in Qt 5.15.`);
  }

  const lookbehind = LOOKBEHIND.exec(code);

  if (lookbehind !== null) {
    throw new Error(`Qt 5.15 cannot read the lookbehind in this RegExp: ${lookbehind[0]}`);
  }

  writeFileSync(outfile, code);

  return code;
}
