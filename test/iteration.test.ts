import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { transformSync } from "@babel/core";

import { createQmlIterationPlugin } from "../src/iteration.ts";

const host = await Bun.build({
  entrypoints: [`${import.meta.dirname}/../src/runtime/iteration.ts`],
  format: "esm",
});

const [hostFile] = host.outputs;

const hostCode = (await hostFile?.text())?.replace(/export\s*\{([^}]*)\};?/, (_, names: string) =>
  names
    .split(",")
    .map((pair) => pair.trim().split(" as "))
    .map(([local, name]) => `var ${name} = ${local};`)
    .join("\n"),
);

function convertIteration(code: string) {
  const converted = transformSync(code, {
    babelrc: false,
    configFile: false,
    cwd: import.meta.dirname,
    plugins: [
      createQmlIterationPlugin(),
      ["@babel/plugin-transform-spread", { loose: true }],
      "@babel/plugin-transform-destructuring",
      "@babel/plugin-transform-class-properties",
    ],
  });

  return converted?.code ?? "";
}

function runConverted(code: string) {
  const answer: unknown = runInNewContext(
    `${hostCode}\n${convertIteration(`function read() { ${code} }`)}; JSON.stringify(read());`,
  );

  return answer;
}

test("a list needs no iterator in a loop, a spread, or an array pattern", () => {
  const code = `
    const read = (list, [first], { rest: [second] }) => {
      let sum = 0;
      for (const value of list) sum += value;
      for (const name in { a: 1 }) sum += name.length;
      return [...list, first, second, sum, Math.max(...list)];
    };
  `;

  expect(
    runConverted(`
      ${code}
      const { iterator } = Symbol;
      const stepper = Object.getPrototypeOf([][iterator]());
      const { next } = stepper;
      let steps = 0;
      const answer = read([1, 2], [3], { rest: [4] });
      stepper.next = function () { steps += 1; return next.call(this); };
      const other = read([1, 2], [3], { rest: [4] });
      stepper.next = next;
      return [answer, other, steps > 0];
    `),
  ).toBe("[[1,2,3,4,4,2],[1,2,3,4,4,2],true]");
  expect(convertIteration(code)).not.toMatch(/\.\.\.|\bin\b|\[first\]/);
});

test("nested loops do not double the code at each level", () => {
  const nest = (depth: number): string =>
    depth === 0 ? "sum += 1;" : `for (const item${depth} of list) { ${nest(depth - 1)} }`;
  const size = convertIteration(nest(2)).length;

  expect(convertIteration(nest(8)).length).toBeLessThan(size * 3);
});

test("a loop gives the same items for each source", () => {
  expect(
    runConverted(`
      const seen = [];
      for (const one of [1, 2]) seen.push(one);
      for (const one of new Set([3, 4])) seen.push(one);
      for (const [key, value] of new Map([["a", 5]])) seen.push(key, value);
      for (const one of "é😀") seen.push(one);
      for (const one of (function* () { yield 6; })()) seen.push(one);
      for (const [index, one] of ["b"].entries()) seen.push(index, one);
      for (const one of new Map([["c", 7]]).keys()) seen.push(one);
      for (const one of new Map([["c", 7]]).values()) seen.push(one);
      for (const name in { d: 8 }) seen.push(name);
      for (const name in null) seen.push(name);
      return seen;
    `),
  ).toBe('[1,2,3,4,"a",5,"é","😀",6,0,"b","c",7,"d"]');
});

test("a loop keeps its labels, its functions, and its new items", () => {
  expect(
    runConverted(`
      const reads = [];
      const list = [1, 2, 3];
      outer: for (const one of list) {
        for (const other of [1, 2]) {
          if (one === 2) continue outer;
          if (other === 2) break;
          reads.push(() => one);
        }
        if (one === 3) list.push(4);
      }
      let last;
      for (last of list) { const last = 0; }
      return [reads.map((read) => read()), last];
    `),
  ).toBe("[[1,3,4],4]");
});

test("a parameter pattern keeps its names and its default", () => {
  expect(
    runConverted(`
      const swap = ([one, other] = [1, 2]) => [other, one];
      function pick(first, { list: [second, ...others] }) { var first = first + 1; return [first, second, others]; }
      return [swap(), swap(new Set([3, 4])), pick(1, { list: "abc" })];
    `),
  ).toBe('[[2,1],[4,3],[2,"a",["b","c"]]]');
});

test("a spread makes a new array and keeps the `this` of a call", () => {
  expect(
    runConverted(`
      const list = [1, 2];
      const copy = [...list];
      const box = { base: 1, add(...more) { return more.reduce((sum, one) => sum + one, this.base); } };
      copy.push(3);
      return [list, copy, box.add(...new Set([1, 2])), [0, ...new Map([[1, 2]]).keys()]];
    `),
  ).toBe("[[1,2],[1,2,3],4,[0,1]]");
});

test("a subclass gives its values to `super`", () => {
  expect(
    runConverted(`
      class Box { constructor(...values) { this.values = values; } }
      class Named extends Box { constructor(name, ...values) { super(0, ...values, ...new Set(values)); this.name = name; } }
      class Plain extends Box { label = "plain"; }
      return [new Named("a", 1, 2), new Plain(3, 4)];
    `),
  ).toBe('[{"values":[0,1,2,1,2],"name":"a"},{"values":[3,4],"label":"plain"}]');
});

test("collections and `Array.from` read each type of source", () => {
  expect(
    runConverted(`
      const set = new Set([1, 1, 2]);
      const map = new Map(Object.entries({ a: 1 }));
      return [
        [...new Set(set)], [...new Map(map)], new Set(null).size,
        hostCreateArray({ length: 2 }, (_, index) => index), hostCreateArray({ length: 1, 0: "a" }),
        hostCreateArray(set, (one) => one * 2), hostCreateArray(map.values()),
        [...new Uint8Array([7, 8])],
      ];
    `),
  ).toBe('[[1,2],[["a",1]],0,[0,1],["a"],[2,4],[1],[7,8]]');
});

test("an array with no items in it still gives its positions", () => {
  expect(
    runConverted("return [[...Array(2).keys()], hostCreateArray(Array(2), (_, index) => index)];"),
  ).toBe("[[0,1],[0,1]]");
});

test("`Array.from` reads a list without an iterator by its positions, and a spread throws", () => {
  expect(
    runConverted(`
      const list = Object.assign([1, 2], { [Symbol.iterator]: undefined });
      let name;
      try { [...list]; } catch (error) { ({ name } = error); }
      return [
        hostCreateArray(list, (one) => one * 2), name,
        hostCreateArray(new DataView(new ArrayBuffer(4))),
      ];
    `),
  ).toBe('[[2,4],"TypeError",[]]');
});

test("a loop can stop a generator that has no end", () => {
  expect(
    runConverted(`
      const seen = [];
      function* count() { try { for (let next = 0; ; next += 1) yield next; } finally { seen.push("end"); } }
      for (const one of count()) { if (one === 2) break; seen.push(one); }
      return seen;
    `),
  ).toBe('[0,1,"end"]');
});

test("a loop on a lexer in a loop on the same lexer gets the next tokens", () => {
  expect(
    runConverted(`
      const steps = ["(", "a", ")", "b"];
      const lexer = { [Symbol.iterator]: () => ({ next: () => ({ done: steps.length === 0, value: steps.shift() }) }) };
      const parser = {
        lexer,
        parse() {
          const tokens = [];
          for (const token of this.lexer) {
            if (token === ")") return tokens;
            tokens.push(token === "(" ? this.parse() : token);
          }
          return tokens;
        },
      };
      return parser.parse();
    `),
  ).toBe('[["a"],"b"]');
});

test("a default that reads a name of an array pattern stops the build", () => {
  expect(() => convertIteration("function read([first], second = first) {}")).toThrow(
    "A default cannot read a name of an array pattern.",
  );
});

test("a loop on the names of an object calls none of its getters", () => {
  expect(
    runConverted(`
      const box = { a: 1, get b() { throw new Error("The loop calls the getter."); } };
      Object.defineProperty(box, "hidden", { value: 1 });
      const seen = [];
      for (const name in box) seen.push(name);
      return seen;
    `),
  ).toBe('["a","b"]');
});
