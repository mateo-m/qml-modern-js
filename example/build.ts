import { buildForPlayer } from "freebox-js";

await buildForPlayer({
  entry: "core.ts",
  outfile: "app/core.mjs",
  zod: {},
});
