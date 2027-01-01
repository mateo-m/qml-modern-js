import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { transformSync } from "@babel/core";

import { createQmlClosurePlugin } from "../src/closures.ts";

function convertClosures(code: string) {
  const converted = transformSync(code, {
    babelrc: false,
    configFile: false,
    plugins: [createQmlClosurePlugin()],
  });

  return converted?.code ?? "";
}

function runConverted(code: string) {
  const answer: unknown = runInNewContext(
    `${convertClosures(`function read() { ${code} }`)}; JSON.stringify(read());`,
  );

  return answer;
}

const LOOP = `
  const found = [];
  for (let index = 0; index < 4; index += 1) {
    const name = "abcd"[index];
    const more = { name };
    if (index === 1) found.push(() => name + more.name);
    else if (index === 2) { const last = name; found.push(() => ({ name, last })); }
  }
  return found.map((read) => read());
`;

test("a function in a branch reads a copy of the names of its round", () => {
  expect(convertClosures(`function read() { ${LOOP} }`)).toContain("const _name = name");
  expect(runConverted(LOOP)).toBe('["bb",{"name":"c","last":"c"}]');
});

test("a function that the loop makes in each round keeps its names", () => {
  const code = `
    const found = [];
    for (const name of ["a", "b"]) {
      const text = name + name;
      found.push(() => text);
      if (name === "b") found.push(() => text + "!");
    }
    return found.map((read) => read());
  `;

  expect(convertClosures(`function read() { ${code} }`)).not.toContain("_text");
  expect(runConverted(code)).toBe('["aa","bb","bb!"]');
});

test("a name that changes stays one name", () => {
  expect(
    runConverted(`
      const found = [];
      for (const start of [1, 2]) {
        let count = start;
        if (start === 2) found.push(() => count);
        count += 10;
      }
      return found.map((read) => read());
    `),
  ).toBe("[12]");
});

test("a function can read a name that gets its value later", () => {
  expect(
    runConverted(`
      const run = (visit) => { visit(1); return "stop"; };
      const found = [];
      for (const round of [1, 2]) {
        if (round === 1) found.push(() => later);
        const later = "later" + round;
        const stop = run((value) => { if (value === 1) { found.push(() => stop); } });
      }
      return found.map((read) => read());
    `),
  ).toBe('["later1","stop","stop"]');
});

test("a name that a direct eval can change stays one name", () => {
  expect(
    runConverted(`
      const found = [];
      for (const start of [0, 1]) {
        let count = start;
        if (start === 1) found.push(() => count);
        eval("count += 10");
      }
      return found.map((read) => read());
    `),
  ).toBe("[11]");
});
