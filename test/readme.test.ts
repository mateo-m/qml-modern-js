import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import manifest from "../package.json";

const readText = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf-8");

const readme = readText("README.md");

const EXAMPLE_FILES = [
  "core.ts",
  "build.ts",
  "app/main.qml",
  "app/Core.qml",
  "app/CoreInWorker.qml",
  "app/CoreOnScreenThread.qml",
  "app/core-worker.mjs",
  "app/qmldir",
];

test.each(EXAMPLE_FILES)("the README shows example/%s as it is", (path) => {
  expect(readme).toContain(`\n${readText(`example/${path}`).trimEnd()}\n\`\`\``);
});

test("the README names the package file of this version", () => {
  expect(readme).toContain(`file:vendor/${manifest.name}-${manifest.version}.tgz`);
});
