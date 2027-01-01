import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { transformSync } from "@babel/core";

import { hostApply, hostCallMethod } from "../src/runtime/arrays.ts";
import { createQmlSyntaxPlugin } from "../src/syntax.ts";

function convertSyntax(code: string) {
  const converted = transformSync(code, {
    babelrc: false,
    configFile: false,
    plugins: [createQmlSyntaxPlugin()],
  });

  return converted?.code ?? "";
}

function runConverted(code: string) {
  const answer: unknown = runInNewContext(
    `${convertSyntax(`function read() { ${code} }`)}; JSON.stringify(read());`,
    {
      hostSpread: Object.assign,
      hostDefineProperties: Object.defineProperties,
      hostApply,
      hostCallMethod,
    },
  );

  return answer;
}

test("a spread keeps the sequence of its members", () => {
  expect(runConverted("const a = { x: 1, y: 1 }; return { x: 0, ...a, y: 2, ...{ z: 3 } };")).toBe(
    '{"x":1,"y":2,"z":3}',
  );
  expect(runConverted("return { ...null, ...undefined, ...{ a: { ...{ b: 1 } } } };")).toBe(
    '{"a":{"b":1}}',
  );
});

test("a spread does not change its first object", () => {
  expect(runConverted("const a = { x: 1 }; const b = { ...a, x: 2 }; return [a, b];")).toBe(
    '[{"x":1},{"x":2}]',
  );
});

test("a `get` function next to a spread stays a function", () => {
  expect(
    runConverted(
      "let count = 0; const a = { ...{ x: 1 }, get next() { count += 1; return count; }, y: 2 }; return [a.next, a.next, a.x, a.y];",
    ),
  ).toBe("[1,2,1,2]");
});

test("private fields, methods, and `in` checks work without private names", () => {
  const code = `
    class Box {
      #value = 1;
      static #made = 0;
      static read(one) { return #value in one; }
      constructor() { Box.#made += 1; }
      get #double() { return this.#value * 2; }
      #add(more) { this.#value += more; return this; }
      grow() { return [this.#add(2).#double, this?.#value, Box.#made]; }
    }
    return [new Box().grow(), Box.read(new Box()), Box.read({})];
  `;

  expect(convertSyntax(`function read() { ${code} }`)).not.toContain("#");
  expect(runConverted(code)).toBe("[[6,3,1],true,false]");
});

test("two classes with the same private name keep different values", () => {
  expect(
    runConverted(`
      class Outer {
        #name = "outer";
        make() {
          const outer = this;
          return new (class Inner extends Outer {
            #name = "inner";
            read() { return [this.#name, outer.readName(), this.readName()]; }
          })();
        }
        readName() { return this.#name; }
      }
      return new Outer().make().read();
    `),
  ).toBe('["inner","outer","outer"]');
});

test("a RegExp has no escaped slash, and matches the same text", () => {
  const code = String.raw`return [/^[ -\/]+$/.test("A"), /^a\/b$/.test("a/b"), /^[\\/]+$/.test("/")];`;

  expect(convertSyntax(`function read() { ${code} }`)).toContain(String.raw`/^[ -\x2F]+$/`);
  expect(runConverted(code)).toBe("[false,true,true]");
});

test("a new array method becomes a function call", () => {
  expect(convertSyntax("read().at(-1).flat();")).toBe(
    'hostCallMethod(hostCallMethod(read(), "at", -1), "flat");',
  );
  expect(runConverted("return [1, [2, [3]]].flat(2).toReversed().at(0);")).toBe("3");
});

test("an object keeps its own method with the name of an array method", () => {
  expect(
    runConverted("return { step: 2, at(index) { return index * this.step; } }.at(3);"),
  ).toBe("6");
  expect(() => runConverted("return {}.at(3);")).toThrow("at is not a function");
});

test("text from a typed array goes through the runtime", () => {
  const code = "return String.fromCharCode.apply(null, new Uint8Array([72, 105]));";

  expect(convertSyntax(`function read() { ${code} }`)).toContain(
    "hostApply(String.fromCharCode, null,",
  );
  expect(runConverted(code)).toBe('"Hi"');
});
