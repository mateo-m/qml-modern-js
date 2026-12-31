import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { transformSync } from "@babel/core";

import { createQmlDeclarationsPlugin } from "../src/declarations.ts";

const convert = (code: string) =>
  transformSync(code, {
    babelrc: false,
    configFile: false,
    minified: true,
    plugins: [createQmlDeclarationsPlugin()],
  })?.code ?? "";

test("a variable is declared above the function that uses it", () => {
  expect(convert("function read() { return total; } let total = 1; const other = 2;")).toBe(
    "var total;function read(){return total}var total=1;const other=2;",
  );
});

test("a method and a function declare their own variables", () => {
  expect(convert("const a = { read() { const get = () => value; let value = 1; return get(); } };")).toBe(
    "const a={read(){var value;const get=()=>value;var value=1;return get()}};",
  );
});

test("a read before the declaration gives undefined", () => {
  const code = "(() => { const read = () => value; const first = String(read()); let value = 3; return [first, read()]; })()";

  expect(runInNewContext(convert(code))).toEqual(["undefined", 3]);
});

test("the code gives the same answers", () => {
  const code = `
    const reads = [];
    function read() { return [one, two, { ...rest }]; }
    let one = 1, two = one + 1;
    const { three, ...rest } = { three: 3, four: 4 };
    for (let round = 0; round < 3; round++) reads.push(() => round);
    JSON.stringify([read(), three, reads.map((get) => get())]);`;

  expect(runInNewContext(convert(code))).toBe('[[1,2,{"four":4}],3,[0,1,2]]');
});
