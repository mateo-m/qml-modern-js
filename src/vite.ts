import type { Plugin } from "vite";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml, describeMissing } from "./convert.ts";

const BRIDGE = "\0qml-modern-js/runtime";

/** The plugin for Vite. It changes only `vite build`. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    apply: "build",
    enforce: "post",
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
      },
    }),
    // Vite adds an object from `config` to a list of outputs as one more output, so each output gets these values here.
    outputOptions: (options) => ({ ...options, codeSplitting: false, sourcemap: false }),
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
          if (file.type !== "chunk") continue;

          // This stops at each `import` that is left, so the other names in the list come from calls of `require`.
          file.code = await convertForQml(file.code);

          for (const name of file.imports) {
            if (name !== RUNTIME) this.warn(describeMissing(name));
          }
        }
      },
    },
  };
}
