import type { Plugin } from "vite";

import { RUNTIME, convertForQml } from "./convert.ts";

/** The plugin for Vite. It changes only `vite build`. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    apply: "build",
    config: ({ define, resolve }) => ({
      define: { "process.env.NODE_ENV": '"production"', ...define },
      // Without these lines, Vite takes the code that a package has for browsers.
      resolve: {
        ...(resolve?.conditions ? {} : { conditions: ["module"] }),
        ...(resolve?.mainFields ? {} : { mainFields: ["module", "main"] }),
      },
      build: { target: "esnext", minify: false, sourcemap: false },
    }),
    resolveId: { order: "pre", handler: (id) => (id === RUNTIME ? { id, external: true } : null) },
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        for (const file of Object.values(bundle)) {
          if (file.type === "chunk") file.code = await convertForQml(file.code);
        }
      },
    },
  };
}
