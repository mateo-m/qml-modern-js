import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

import { transformAsync } from "@babel/core";
import { build } from "esbuild";
import type { BuildResult, Plugin } from "esbuild";

import { createQmlClosurePlugin } from "./closures.ts";
import { createDisplayNames, createScripts } from "./display-names.ts";
import { createQmlDeclarationsPlugin } from "./declarations.ts";
import { createQmlIterationPlugin } from "./iteration.ts";
import { createQmlReturnsPlugin } from "./returns.ts";
import { createQmlSyntaxPlugin } from "./syntax.ts";

/** The bundler must leave the imports of this module in the bundle. */
export const RUNTIME = "qml-modern-js/runtime";

/** What a `require` of the runtime gets. An ES module has no `require`, and a bundler converts only the one of a module that it reads. */
export const RUNTIME_BRIDGE = `export * from "${RUNTIME}";`;

/** A warning and not an error, because many packages have such a call in a `try`, for a package that they can work without. */
export const describeMissing = (name: string) =>
  `The bundle does not have "${name}". A call of require("${name}") throws an error in the app.`;

const packageFolder = join(import.meta.dirname, "..");

const findRuntimeFile = (name: string) =>
  join(import.meta.dirname, "runtime", `${name}${extname(import.meta.filename)}`);

/** The plugin for esbuild puts a call of this name in the code, and the conversion removes it. The end of the name is random, so that no app has it. */
export const CODE_MARK = "qmlModernJsCode_b5f04c7e";

const UNSAFE_CALL = /\bnew Weak(?:Map|Set)\b|\bObject\.definePropert(?:y|ies)\b/;

const LOOKBEHIND = /.{0,40}\(\?<[=!].{0,40}/;

// The files of `@exodus/bytes` look on `globalThis` for what the engine has, such as its text classes, and use it when it is there. A text class that the app puts there uses this package, which would then call itself or read a class that is not ready. So these files see an empty object and always use their own code.
const textPlugin: Plugin = {
  name: "text-without-the-engine",
  setup: ({ onLoad }) =>
    onLoad({ filter: /[/\\]@exodus[/\\]bytes[/\\].*\.js$/ }, async ({ path }) => ({
      contents: `const globalThis = {};\n${await readFile(path, "utf8")}`,
    })),
};

function readCode(result: BuildResult) {
  const [output] = result.outputFiles ?? [];

  if (output === undefined) throw new Error("esbuild gave no bundle.");

  return output.text;
}

/** The notices are in the order of the code. One can contain the text of another one. */
const dropNotices = (code: string, notices: string[]) => {
  const parts: string[] = [];
  let start = 0;

  for (const text of notices) {
    const [comment] = [`/*${text}*/`, `//${text}\n`]
      .map((written) => ({ at: code.indexOf(written, start), size: written.length }))
      .filter(({ at }) => at !== -1)
      .toSorted((one, other) => one.at - other.at);

    if (comment === undefined) continue;

    parts.push(code.slice(start, comment.at));
    start = comment.at + comment.size;
  }

  return [...parts, code.slice(start)].join("\n");
};

/** Convert a bundle, which is one ES module with the full app, to code that the engine of QML can run. */
export async function convertForQml(bundle: string) {
  const complete = await build({
    // With no folder here, an import that the bundler left in the code is an error, and not a file of this package.
    // Qt 5.15 cannot read the `#!` line of a script.
    stdin: { contents: bundle.replace(/^#!.*/, ""), loader: "js" },
    inject: ["builtins", "globals"].map(findRuntimeFile),
    write: false,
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
    // The bundler already put these where its own option says.
    legalComments: "inline",
    // The app and the injected files must share one copy of the runtime, or the timers of the app never reach `setTimeout`.
    alias: { [RUNTIME]: findRuntimeFile("index") },
    plugins: [textPlugin],
    define: {
      [CODE_MARK]: "undefined",
      // esbuild stops with an internal error when `define` has an object and `inject` has files. So the value is JSON text.
      HOST_DISPLAY_NAMES: JSON.stringify(JSON.stringify(createDisplayNames())),
      HOST_SCRIPTS: JSON.stringify(createScripts()),
      fetch: "undefined",
      process: "undefined",
      TextDecoder: "hostText.TextDecoder",
      TextEncoder: "hostText.TextEncoder",
      "process.env.NODE_ENV": '"production"',
    },
    // Packages such as Zod have a BigInt literal in code that most apps never run. It throws an error only when the app runs it.
    logOverride: { bigint: "silent" },
    logLevel: "warning",
  });

  const converted = await transformAsync(readCode(complete), {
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
      createQmlClosurePlugin(),
    ],
  });

  const contents = converted?.code;

  if (contents === undefined || contents === null) throw new Error("Babel gave no bundle.");

  // The first step writes WeakMap and defineProperty calls after it adds the injected files. So only a second step can replace them.
  const app = await build({
    stdin: { contents, resolveDir: packageFolder, loader: "js" },
    inject: ["arrays", "collections", "weak-collections", "marks", "properties", "iteration"].map(findRuntimeFile),
    define: {
      "Array.from": "hostCreateArray",
      "Object.defineProperties": "hostDefineProperties",
      "Object.defineProperty": "hostDefineProperty",
      "Object.getOwnPropertyDescriptors": "hostReadDescriptors",
      "Object.getOwnPropertySymbols": "hostListOwnSymbols",
      "Reflect.ownKeys": "hostListOwnKeys",
    },
    write: false,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2016",
    // Without these two lines, esbuild writes a defineProperty call for each field of the injected classes. The option applies only to files that esbuild reads as TypeScript.
    loader: { ".js": "ts" },
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
    minify: true,
    legalComments: "inline",
    logLevel: "warning",
  });

  const notices: string[] = [];

  const ordered = await transformAsync(readCode(app), {
    cwd: packageFolder,
    babelrc: false,
    configFile: false,
    minified: true,
    sourceType: "module",
    // esbuild can write a `return` with an assignment itself, so this comes after it.
    plugins: [createQmlDeclarationsPlugin(), createQmlReturnsPlugin()],
    shouldPrintComment: (text) => notices.push(text) > 0,
  });

  const code = ordered?.code;

  if (code === undefined || code === null) throw new Error("Babel gave no bundle.");

  // The license of a package can have a name that is not safe in code.
  const ownCode = dropNotices(`${code}\n`, notices);
  const unsafeCall = UNSAFE_CALL.exec(ownCode);

  if (unsafeCall !== null) {
    throw new Error(`The bundle has ${unsafeCall[0]}, which can stop the app in Qt 5.15.`);
  }

  const lookbehind = LOOKBEHIND.exec(ownCode);

  if (lookbehind !== null) {
    throw new Error(`Qt 5.15 cannot read the lookbehind in this RegExp: ${lookbehind[0]}`);
  }

  return code;
}
