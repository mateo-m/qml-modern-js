import type { Plugin } from "vite";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml } from "./convert.ts";

const BRIDGE = "\0qml-modern-js/runtime";

/** The plugin for Vite. It changes only `vite build`. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    apply: "build",
    config: ({ build, define, resolve }) => ({
      define: { "process.env.NODE_ENV": '"production"', ...define },
      // Without these lines, Vite takes the code that a package has for browsers.
      resolve: {
        ...(resolve?.conditions ? {} : { conditions: ["module"] }),
        ...(resolve?.mainFields ? {} : { mainFields: ["module", "main"] }),
      },
      build: {
        target: "esnext",
        minify: false,
        sourcemap: false,
        // The folder of a QML app also has files that a person wrote.
        emptyOutDir: build?.emptyOutDir ?? false,
        copyPublicDir: build?.copyPublicDir ?? false,
        rolldownOptions: { output: { codeSplitting: false } },
      },
    }),
    resolveId: {
      order: "pre",
      handler(id, _, { kind }) {
        if (id !== RUNTIME) return null;

        return kind === "require-call" ? BRIDGE : { id, external: true };
      },
    },
    load: (id) => (id === BRIDGE ? RUNTIME_BRIDGE : null),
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
