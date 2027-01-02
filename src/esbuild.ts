import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { Plugin } from "esbuild";

import { RUNTIME, convertForQml } from "./convert.ts";

/** The plugin for esbuild. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    setup({ initialOptions: options, onEnd }) {
      const { write = true } = options;

      if (options.platform === undefined) {
        options.platform = "neutral";
        options.mainFields ??= ["module", "main"];
      }

      options.bundle ??= true;
      options.outExtension ??= { ".js": ".mjs" };
      options.define = { "process.env.NODE_ENV": '"production"', ...options.define };
      options.external = [...(options.external ?? []), RUNTIME];
      options.format = "esm";
      options.target = "esnext";
      // Without this, esbuild writes the path of each CommonJS file into the bundle.
      options.minifyIdentifiers = true;
      // The conversion makes no source map, and the one of esbuild does not fit its result.
      options.sourcemap = false;
      options.write = false;

      onEnd(async (result) => {
        for (const file of result.outputFiles ?? []) {
          if (/\.m?js$/.test(file.path)) file.contents = new TextEncoder().encode(await convertForQml(file.text));
          if (!write) continue;
          await mkdir(dirname(file.path), { recursive: true });
          await writeFile(file.path, file.contents);
        }
      });
    },
  };
}
