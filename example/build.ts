import { buildForQml } from "qml-modern-js";

await buildForQml({
  entry: "core.ts",
  outfile: "app/core.mjs",
  zod: {},
});
