import { expect, test } from "bun:test";

import { transformSync } from "@babel/core";

import { createQmlReturnsPlugin } from "../src/returns.ts";

const convert = (code: string) =>
  transformSync(code, {
    babelrc: false,
    configFile: false,
    minified: true,
    plugins: [createQmlReturnsPlugin()],
  })?.code ?? "";

test("a return that ends with an assigned call gets a variable", () => {
  expect(convert("function read() { return box.item = make(); }")).toBe(
    "function read(){var _value=box.item=make();return _value}",
  );
  expect(convert("const read = key => made[key] || (made[key] = make(key));")).toBe(
    "const read=key=>{var _value=made[key]||(made[key]=make(key));return _value};",
  );
  expect(convert("function read() { if (isNew) return 0, a = b = isNew ? make() : 1; }")).toBe(
    "function read(){if(isNew){var _value=(0,a=b=isNew?make():1);return _value}}",
  );
});

test("other returns stay as they are", () => {
  for (const code of [
    "function read(){return make()}",
    "function read(){return box.item=1}",
    "function read(){return box.item+=make()}",
    "function read(){return box.item=make()||1}",
    "function read(){return box.item=make(),box}",
  ])
    expect(convert(code)).toBe(code);
});

test("an assignment to `super` gives the value that it wrote", () => {
  expect(convert("class Box extends Base { read() { const value = super.item = make(); } }")).toBe(
    "class Box extends Base{read(){var _value;const value=(_value=make(),super.item=_value,_value)}}",
  );
  expect(convert("class Box extends Base { read() { super.item = make(); } }")).toBe(
    "class Box extends Base{read(){super.item=make()}}",
  );
});
