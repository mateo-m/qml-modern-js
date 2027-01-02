import { build } from "esbuild";
import { qmlModernJs } from "qml-modern-js/esbuild";

await build({
  entryPoints: ["core.ts"],
  outfile: "app/core.mjs",
  plugins: [qmlModernJs()],
});
