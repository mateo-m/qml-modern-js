// The code of each row is one entry file. An import of a package is thus also in the size and in the load time.
const ZOD_ROWS = `
  const getItems = () => Array.from({ length: 20000 }, (_, id) => ({ id, name: "row " + id, on: true }));
  const list = z.array(z.object({ id: z.number(), name: z.string(), on: z.boolean() }));
`;

const SCHEMA = "z.object({ id: z.number(), name: z.string().min(1), tags: z.array(z.string()), site: z.url().optional() })";

const PARSE = "schema.parse({ name: ' Ada ', age: 36, tags: ['a'] })";

const FIRST_USE = `
  const schemas = Array.from({ length: 60 }, () => z.object({ id: z.number(), name: z.string(), on: z.boolean() }));
  export const run = () => {
    const start = Date.now();
    for (const schema of schemas) schema.parse({ id: 1, name: "a", on: true });
    return { "first use of 60 schemas": Date.now() - start };
  };
`;

const CORE_JS_METHODS = [
  ...["array/at", "array/flat", "array/flat-map", "array/find-last", "array/find-last-index"],
  ...["array/to-sorted", "array/to-spliced", "array/to-reversed", "string/replace-all"],
  ...["string/pad-start", "object/from-entries", "object/has-own"],
];

export const rows: Readonly<Record<string, string>> = {
  "nothing": "export const run = () => ({});",

  "zod: import * as z": `
    import * as z from "zod";
    const schema = z.object({ name: z.string().trim(), age: z.int().optional(), tags: z.array(z.string()) });
    export const run = () => { ${PARSE}; return {}; };`,
  "zod: import { z }": `
    import { z } from "zod";
    const schema = z.object({ name: z.string().trim(), age: z.int().optional(), tags: z.array(z.string()) });
    export const run = () => { ${PARSE}; return {}; };`,
  "zod: zod/mini": `
    import * as z from "zod/mini";
    const schema = z.object({ name: z.string().check(z.trim()), age: z.optional(z.int()), tags: z.array(z.string()) });
    export const run = () => { ${PARSE}; return {}; };`,
  "zod: first use": `import * as z from "zod"; ${FIRST_USE}`,
  "zod: first use with jitless": `import "../jitless.ts"; import * as z from "zod"; ${FIRST_USE}`,
  "zod: a list with jitless": `
    import "../jitless.ts"; import * as z from "zod"; import { measure } from "../measure.ts"; ${ZOD_ROWS}
    export const run = () => {
      const items = getItems();
      const start = Date.now();
      const compiled = z.compile(list);
      const compile = Date.now() - start;
      return {
        "parse 20,000 records": measure(() => list.parse(items)),
        "compile": compile,
        "parse with z.compile": measure(() => compiled.parse(items)),
      };
    };`,
  "zod: 500 schemas at the start": `
    import "../jitless.ts"; import * as z from "zod";
    export const schemas = Array.from({ length: 500 }, () => ${SCHEMA});
    export const run = () => ({});`,
  "zod: 500 schemas with createLazy": `
    import "../jitless.ts"; import * as z from "zod"; import { createLazy } from "qml-modern-js/runtime";
    export const schemas = Array.from({ length: 500 }, () => createLazy(() => ${SCHEMA}));
    export const run = () => ({});`,

  "Map: qml-modern-js": `
    import { measureKeys, textKeys } from "../measure.ts";
    export const run = () => measureKeys(() => new Map(), textKeys);`,
  "Map: core-js-pure": `
    import Other from "core-js-pure/stable/map"; import { measureKeys, textKeys } from "../measure.ts";
    export const run = () => measureKeys(() => new Other(), textKeys);`,
  "WeakMap: qml-modern-js": `
    import { measureKeys, objectKeys } from "../measure.ts";
    export const run = () => measureKeys(() => new WeakMap(), objectKeys);`,
  "WeakMap: core-js-pure": `
    import Other from "core-js-pure/stable/weak-map"; import { measureKeys, objectKeys } from "../measure.ts";
    export const run = () => measureKeys(() => new Other(), objectKeys);`,

  "URL: qml-modern-js": `
    import { repeat } from "../measure.ts";
    export const run = () => ({ "1,000 plain addresses": repeat(1000, (index) => new URL("https://example.org/a/" + index + "?x=1").host) });`,
  "URL: core-js-pure": `
    import Other from "core-js-pure/stable/url"; import { repeat } from "../measure.ts";
    export const run = () => ({ "1,000 plain addresses": repeat(1000, (index) => new Other("https://example.org/a/" + index + "?x=1").host) });`,
  "URLSearchParams: qml-modern-js": `
    import { repeat } from "../measure.ts";
    export const run = () => ({ "1,000 queries": repeat(1000, () => new URLSearchParams("a=1&b=two+words&c=%C3%A9").get("c")) });`,
  "URLSearchParams: core-js-pure": `
    import Other from "core-js-pure/stable/url-search-params"; import { repeat } from "../measure.ts";
    export const run = () => ({ "1,000 queries": repeat(1000, () => new Other("a=1&b=two+words&c=%C3%A9").get("c")) });`,

  "twelve methods: qml-modern-js": `
    import { repeat } from "../measure.ts";
    export const run = () => ({
      "5,000 calls of at": repeat(5000, () => [1, 2, 3].at(-1)),
      "5,000 calls of flatMap": repeat(5000, () => [1, 2, 3].flatMap((value) => [value, value])),
    });`,
  "twelve methods: core-js-pure": `
    ${CORE_JS_METHODS.map((path, index) => `import method${index} from "core-js-pure/stable/${path}";`).join("\n")}
    import { repeat } from "../measure.ts";
    export const methods = [${CORE_JS_METHODS.map((_, index) => `method${index}`).join(", ")}];
    export const run = () => ({
      "5,000 calls of at": repeat(5000, () => method0([1, 2, 3], -1)),
      "5,000 calls of flatMap": repeat(5000, () => method2([1, 2, 3], (value) => [value, value])),
    });`,

  "text: qml-modern-js with @exodus/bytes": `
    import { measureText } from "../measure.ts";
    export const run = () => measureText({ encoder: new TextEncoder(), decoder: new TextDecoder() });`,

  "base64: qml-modern-js with base-64": `
    import { measureBase64 } from "../measure.ts";
    export const run = () => measureBase64({ encode: btoa, decode: atob });`,
  "base64: js-base64": `
    import { atobPolyfill, btoaPolyfill } from "js-base64"; import { measureBase64 } from "../measure.ts";
    export const run = () => measureBase64({ encode: btoaPolyfill, decode: atobPolyfill });`,
  "base64: core-js-pure": `
    import decode from "core-js-pure/stable/atob"; import encode from "core-js-pure/stable/btoa"; import { measureBase64 } from "../measure.ts";
    export const run = () => measureBase64({ encode, decode });`,

  "clone: qml-modern-js with core-js-pure": `
    import { measure, records } from "../measure.ts";
    export const run = () => ({ "5,000 records": measure(() => structuredClone(records)) });`,
  "clone: @ungap/structured-clone": `
    import { deserialize, serialize } from "@ungap/structured-clone"; import { measure, records } from "../measure.ts";
    export const run = () => ({ "5,000 records": measure(() => deserialize(serialize(records))) });`,
  "clone: structured-clone-es": `
    import { deserialize, serialize } from "structured-clone-es"; import { measure, records } from "../measure.ts";
    export const run = () => ({ "5,000 records": measure(() => deserialize(serialize(records))) });`,
  "clone: JSON": `
    import { measure, records } from "../measure.ts";
    export const run = () => ({ "5,000 records": measure(() => JSON.parse(JSON.stringify(records))) });`,

  "fetch: whatwg-fetch": `
    import { Headers as Other } from "whatwg-fetch";
    export const run = () => { new Other({ a: "b" }); return {}; };`,
  "fetch: qml-modern-js": "export const run = () => { new Headers({ a: \"b\" }); return {}; };",

  "ListFormat: qml-modern-js": `
    export const run = () => { new Intl.ListFormat("en").format(["a", "b"]); return {}; };`,
  "ListFormat: FormatJS": `
    import ListFormat from "@formatjs/intl-listformat";
    import "@formatjs/intl-listformat/locale-data/en.js";
    export const run = () => {
      ListFormat.__addLocaleData(...globalThis.__FORMATJS_LISTFORMAT_DATA__);
      new ListFormat("en").format(["a", "b"]);
      return {};
    };`,
};
