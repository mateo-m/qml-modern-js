import type { Plugin, Rolldown } from "vite";

import { RUNTIME, RUNTIME_BRIDGE, convertForQml, describeMissing } from "./convert.ts";

const BRIDGE = "\0qml-modern-js/runtime";

const converter: Rolldown.Plugin = {
  name: "qml-modern-js:convert",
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

const hasRuntime = (external: Rolldown.ExternalOption | undefined) => {
  if (typeof external === "function") return external(RUNTIME, undefined, false) === true;

  return [external ?? []].flat().some((item) => (typeof item === "string" ? item === RUNTIME : item.test(RUNTIME)));
};

/** The plugin for Vite. It changes only `vite build`. Put it after your other plugins. */
export function qmlModernJs(): Plugin {
  return {
    name: "qml-modern-js",
    apply: "build",
    enforce: "post",
    config: ({ build, define, resolve }) => ({
      define: { "process.env.NODE_ENV": '"production"', ...define },
      // Without these lines, Vite takes the code that a package has for browsers, and not the same code as esbuild.
      resolve: {
        ...(resolve?.conditions ? {} : { conditions: [] }),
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
    options({ external }) {
      // For a name in `external`, Vite does not ask `resolveId`, and a `require` of the runtime then fails in the app.
      if (hasRuntime(external)) this.error(`Take "${RUNTIME}" out of \`external\`. The plugin adds it to the core.`);
    },
    // Vite adds an object from `config` to a list of outputs as one more output, so each output gets these values here. The
    // plugins of an output run after those of the build, so the conversion is the last one of them.
    outputOptions(options) {
      // Without `formats`, a library of Vite also gets a UMD file, and QML cannot import that.
      if (!["es", "esm", "module"].includes(options.format ?? "es")) {
        this.error(`QML cannot read the format "${options.format}". Set \`formats: ["es"]\` in \`build.lib\`.`);
      }

      return { ...options, codeSplitting: false, sourcemap: false, plugins: [options.plugins, converter] };
    },
    resolveId: {
      order: "pre",
      handler(id, _, { kind }) {
        if (id !== RUNTIME) return null;

        return kind === "require-call" ? BRIDGE : { id, external: true };
      },
    },
    load: (id) => (id === BRIDGE ? RUNTIME_BRIDGE : null),
  };
}
