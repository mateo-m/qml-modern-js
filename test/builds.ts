import { afterAll } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { build } from "esbuild";
import type { BuildOptions } from "esbuild";
import { build as buildWithVite } from "vite";

import { qmlModernJs } from "../src/esbuild.ts";
import { qmlModernJs as qmlModernJsForVite } from "../src/vite.ts";

// A build takes longer than the usual limit of 5 seconds on a busy computer.
export const BUILD_LIMIT_MS = 60_000;

export const folder = mkdtempSync(join(tmpdir(), "qml-modern-js-"));

export const entry = join(folder, "entry.ts");

export const outfile = join(folder, "app", "core.mjs");

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const bundlers = {
  esbuild: async (options: BuildOptions = {}) => {
    await build({ entryPoints: [entry], outfile, sourcemap: true, logLevel: "silent", plugins: [qmlModernJs()], ...options });
  },
  vite: async () => {
    await buildWithVite({
      root: folder,
      configFile: false,
      logLevel: "silent",
      plugins: [qmlModernJsForVite()],
      build: { lib: { entry, formats: ["es"], fileName: () => "core.mjs" }, outDir: dirname(outfile), sourcemap: true },
    });
  },
};

export const names = ["esbuild", "vite"] as const;

export async function buildWith(name: keyof typeof bundlers, code: string) {
  await Bun.write(entry, code);
  await bundlers[name]();

  return readFileSync(outfile, "utf-8");
}

let loads = 0;

// Bun keeps a module by its path, so each bundle gets its own.
export async function load() {
  const path = join(folder, `loaded-${++loads}.mjs`);

  copyFileSync(outfile, path);

  return await import(pathToFileURL(path).href);
}

export const createFinder = (pattern: string) =>
  `export const find = (text: string) => /${pattern}/.test(text);`;

export const readText = (path: string) => readFileSync(path, "utf-8");
