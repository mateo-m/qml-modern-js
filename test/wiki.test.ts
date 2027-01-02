import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import manifest from "../package.json";

const readText = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf-8");

const page = readText(".wiki/Getting-started.md");

const EXAMPLE_FILES = [
  "core.ts",
  "build.ts",
  "vite.config.ts",
  "app/main.qml",
  "app/Core.qml",
  "app/CoreInWorker.qml",
  "app/CoreOnScreenThread.qml",
  "app/core-worker.mjs",
  "app/qmldir",
];

test.each(EXAMPLE_FILES)("the wiki shows example/%s as it is", (path) => {
  expect(page).toContain(`\n${readText(`example/${path}`).trimEnd()}\n\`\`\``);
});

test("the wiki names the package file of this version", () => {
  expect(page).toContain(`file:vendor/${manifest.name}-${manifest.version}.tgz`);
});
