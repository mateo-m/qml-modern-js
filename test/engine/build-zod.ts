import { join } from "node:path";

import { buildForQml } from "qml-modern-js";

const [outFolder = "."] = process.argv.slice(2);

await Promise.all(
  ["zod-4.5", "zod-4.4"].flatMap((zod) =>
    ["", "-jitless"].map((setting) =>
      buildForQml({
        entry: join(import.meta.dirname, `zod-version${setting}.ts`),
        outfile: join(outFolder, `${zod}${setting}.mjs`),
        alias: { zod },
      }),
    ),
  ),
);
