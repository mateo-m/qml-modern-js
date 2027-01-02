import { join } from "node:path";

import { build } from "esbuild";
import { qmlModernJs } from "qml-modern-js/esbuild";
import { qmlModernJs as qmlModernJsForVite } from "qml-modern-js/vite";
import { build as buildWithVite } from "vite";

const [outFolder = "."] = process.argv.slice(2);

const core = join(import.meta.dirname, "core.ts");

await Promise.all([
  build({ entryPoints: [core], outfile: join(outFolder, "checks", "core.mjs"), plugins: [qmlModernJs()] }),
  buildWithVite({
    configFile: false,
    logLevel: "warn",
    plugins: [qmlModernJsForVite()],
    build: {
      lib: { entry: core, formats: ["es"], fileName: () => "core.mjs" },
      outDir: join(outFolder, "vite-checks"),
      emptyOutDir: false,
    },
  }),
  ...["zod-4.5", "zod-4.4"].flatMap((zod) =>
    ["", "-jitless"].map((setting) =>
      build({
        entryPoints: [join(import.meta.dirname, `zod-version${setting}.ts`)],
        outfile: join(outFolder, `${zod}${setting}.mjs`),
        alias: { zod },
        plugins: [qmlModernJs()],
      }),
    ),
  ),
]);
