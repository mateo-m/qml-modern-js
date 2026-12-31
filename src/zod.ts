import { readFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Plugin } from "esbuild";

import { convertSchemasToLazy } from "./lazy-schemas.ts";

const createZodError = (part: string) =>
  `qml-modern-js changes the source of Zod, and this version of Zod has other code. Install Zod 4.4. The part that changed: ${part}`;

const ZOD_METHOD_START = `const proto = Object.getPrototypeOf(inst);
    let installed`;

const ZOD_METHOD_LOOP = "for (const key in methods) {";

// In Qt 5.15, each new property of an object that is in use as a prototype makes the engine read every object shape in the app. Zod adds 40 methods to such an object, which takes 50 ms on the Player. Here the methods go on a new object, and one change connects it.
export function convertZodMethods(code: string) {
  const loop = code.indexOf(ZOD_METHOD_LOOP);
  const end = code.indexOf("\n}\n", loop);

  if (!code.includes(ZOD_METHOD_START) || loop === -1 || end === -1) {
    throw new Error(createZodError("the function that adds its methods"));
  }

  const body = code.slice(loop, end).replace("defineProperty(proto,", "defineProperty(added,");

  return `${code.slice(0, loop)}const added = Object.create(Object.getPrototypeOf(proto));
    ${body}
    Object.setPrototypeOf(proto, added);${code.slice(end)}`;
}

function convertPart(code: string, part: string, next: string) {
  if (code.split(part).length !== 2) {
    throw new Error(createZodError(part));
  }

  return code.replace(part, () => next);
}

const NORMALIZE_START = "function normalizeDef(def) {";

const OBJECT_KEYS = "const okeys = util.optionalKeys(def.shape);";

const CHECKS_START = `        const runChecks = (payload, checks, ctx) => {
            let isAborted = util.aborted(payload);
`;

const OBJECT_START = `        const shape = value.shape;
        for (const key of value.keys) {
`;

// On the Player, Zod takes 0.06 ms to read one string or number, and an answer can have 20,000 records with 3 of them each. So such a member gets a test that makes no object, and only a value that fails the test goes through Zod.
const PLAIN_TESTS = `function createPlainTest(schema) {
    const { def, traits } = schema._zod;
    if (def.coerce) return null;
    if (def.type === "optional") {
        if (def.checks?.length || traits.has("$ZodExactOptional")) return null;
        return createPlainTest(def.innerType);
    }
    if (def.type === "union") {
        if (def.checks?.length || def.inclusive === false) return null;
        const tests = def.options.map(createPlainTest);
        if (tests.includes(null)) return null;
        return (input) => {
            for (let index = 0; index < tests.length; index += 1) if (tests[index](input)) return true;
            return false;
        };
    }
    if (def.type === "boolean") return def.checks?.length ? null : (input) => input === true || input === false;
    if (def.type !== "string" && def.type !== "number") return null;
    const checks = (def.checks ?? []).map((check) => check._zod.def);
    if (traits.has("$ZodCheck")) checks.push(def);
    let min = def.type === "string" ? 0 : -Number.MAX_VALUE;
    let max = Number.MAX_VALUE;
    let whole = false;
    const patterns = [];
    for (const check of checks) {
        if (check.check === "min_length") min = Math.max(min, check.minimum);
        else if (check.check === "max_length") max = Math.min(max, check.maximum);
        else if (check.check === "greater_than" && check.inclusive && typeof check.value === "number") min = Math.max(min, check.value);
        else if (check.check === "less_than" && check.inclusive && typeof check.value === "number") max = Math.min(max, check.value);
        else if (check.check === "number_format" && check.format === "safeint") whole = true;
        else if (check.check === "string_format" && ["date", "datetime", "regex"].includes(check.format) && !check.pattern.global && !check.pattern.sticky) patterns.push(check.pattern);
        else return null;
    }
    if (def.type === "number") return (input) => typeof input === "number" && input >= min && input <= max && (!whole || Number.isSafeInteger(input));
    if (patterns.length > 1) return null;
    const pattern = patterns[0];
    return (input) => typeof input === "string" && input.length >= min && input.length <= max && (pattern === undefined || pattern.test(input));
}
`;

// In a long answer, each record can miss 10 optional members, and Zod runs a schema for each missing member. Here a missing optional member runs no schema, and a missing member with a default gets that default.
// In Qt 5.15, each step of a `for...of` loop makes objects, and so does each step of a loop with a function in it. The 2 added loops avoid both, and they run only for a parse that cannot wait.
export function convertZodObjects(code: string) {
  const withTests = convertPart(code, NORMALIZE_START, `${PLAIN_TESTS}${NORMALIZE_START}`);

  const withKinds = convertPart(
    convertPart(
      withTests,
      OBJECT_KEYS,
      `${OBJECT_KEYS}
    const fields = keys.map((key) => {
        const schema = def.shape[key]._zod;
        let absent = 0;
        if (!schema.def.checks?.length && !schema.traits.has("$ZodExactOptional")) {
            if (schema.def.type === "optional" && schema.def.innerType._zod.optin !== "optional") absent = 1;
            else if (schema.def.type === "default") {
                const made = schema.def.defaultValue;
                absent = Array.isArray(made) && made.length === 0 ? 3 : 2;
            }
        }
        return { key, schema, absent, isPlain: createPlainTest(def.shape[key]) };
    });`,
    ),
    "        keys,\n",
    "        keys,\n        fields,\n",
  );

  const withObjects = convertPart(
    withKinds,
    OBJECT_START,
    `        const shape = value.shape;
        if (ctx?.async === false && ctx.direction !== "backward") {
            const fields = value.fields;
            const output = payload.value;
            for (let index = 0; index < fields.length; index += 1) {
                const field = fields[index];
                const key = field.key;
                const given = input[key];
                if (given === undefined) {
                    if (field.absent !== 0 && !(key in input)) {
                        if (field.absent === 3) output[key] = [];
                        else if (field.absent === 2) {
                            const made = field.schema.def.defaultValue;
                            if (made !== undefined) output[key] = made;
                        }
                        continue;
                    }
                }
                else if (field.isPlain !== null && field.isPlain(given)) {
                    output[key] = given;
                    continue;
                }
                const read = field.schema.run({ value: given, issues: [] }, ctx);
                if (read instanceof Promise) throw new core.$ZodAsyncError();
                if (read.value !== undefined && read.issues.length === 0 && key in input) output[key] = read.value;
                else handlePropertyResult(read, payload, key, input, field.schema.optin === "optional", field.schema.optout === "optional");
            }
            return catchall ? handleCatchall(proms, input, payload, ctx, value, inst) : payload;
        }
        for (const key of value.keys) {
`,
  );

  return convertPart(
    withObjects,
    CHECKS_START,
    `${CHECKS_START}            if (ctx?.async === false) {
                for (let index = 0; index < checks.length; index += 1) {
                    const check = checks[index]._zod;
                    if (check.def.when) {
                        if (util.explicitlyAborted(payload) || !check.def.when(payload)) continue;
                    }
                    else if (isAborted) continue;
                    const count = payload.issues.length;
                    if (check.check(payload) instanceof Promise) throw new core.$ZodAsyncError();
                    if (!isAborted && payload.issues.length !== count) isAborted = util.aborted(payload, count);
                }
                return payload;
            }
`,
  );
}

const CLONE_START = `export function shallowClone(o) {
`;

/** Most defaults are an empty list, so the list check goes first. */
export function convertZodDefaults(code: string) {
  return convertPart(
    code,
    CLONE_START,
    `${CLONE_START}    if (Array.isArray(o)) return o.slice();\n`,
  );
}

const createFilePlugin = (name: string, filter: RegExp, convert: (code: string) => string) => {
  const plugin: Plugin = {
    name,
    setup: ({ onLoad }) => {
      onLoad({ filter }, ({ path }) => ({ contents: convert(readFileSync(path, "utf-8")) }));
    },
  };

  return plugin;
};

type ZodFiles = {
  readonly entry: string;
  readonly setupFile: string;
  readonly lazyModule: string;
  readonly schemaFiles: RegExp | undefined;
};

/** The esbuild plugins that make Zod run, and run fast, in Qt 5.15. */
export function createZodPlugins({ entry, setupFile, lazyModule, schemaFiles }: ZodFiles) {
  const plugins: Plugin[] = [
    {
      name: "zod-of-the-app",
      setup: ({ onResolve, resolve }) => {
        // The setup file is in this package. Its import must give the Zod of the app, and not a second copy.
        onResolve({ filter: /^zod$/ }, ({ importer, kind }) =>
          importer === setupFile ? resolve("zod", { kind, resolveDir: dirname(entry) }) : undefined,
        );
      },
    },
    createFilePlugin(
      "zod-in-english",
      /[/\\]zod[/\\]v4[/\\]locales[/\\]index\.js$/,
      () => 'export { default as en } from "./en.js";',
    ),
    createFilePlugin(
      "zod-without-json-schema",
      /[/\\]zod[/\\]v4[/\\]classic[/\\]from-json-schema\.js$/,
      () => "export const fromJSONSchema = undefined;",
    ),
    createFilePlugin(
      "zod-methods",
      /[/\\]zod[/\\]v4[/\\]classic[/\\]schemas\.js$/,
      convertZodMethods,
    ),
    createFilePlugin(
      "zod-objects",
      /[/\\]zod[/\\]v4[/\\]core[/\\]schemas\.js$/,
      convertZodObjects,
    ),
    createFilePlugin(
      "zod-defaults",
      /[/\\]zod[/\\]v4[/\\]core[/\\]util\.js$/,
      convertZodDefaults,
    ),
  ];

  if (schemaFiles !== undefined) {
    plugins.push({
      name: "lazy-schemas",
      setup: ({ onLoad }) => {
        onLoad({ filter: schemaFiles }, async ({ path }) => {
          const code = readFileSync(path, "utf-8");

          if (!code.includes('from "zod"')) return undefined;

          return { contents: await convertSchemasToLazy(code, path, lazyModule), loader: "ts" };
        });
      },
    });
  }

  return plugins;
}

/** Stop a build that uses Zod without the changes above. */
export const zodGuard: Plugin = {
  name: "zod-guard",
  setup: ({ onResolve }) => {
    onResolve({ filter: /^zod(?:\/|$)/ }, ({ importer }) => ({
      errors: [{ text: `${importer} imports Zod. Give the \`zod\` option to buildForQml.` }],
    }));
  },
};
