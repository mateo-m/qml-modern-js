#!/usr/bin/env bun
import { statSync } from "node:fs";
import { parseArgs } from "node:util";

import { buildForPlayer } from "./build.ts";

const USAGE = `Usage: freebox-js <entry> <outfile> [--zod] [--schema-files <pattern>]

  entry            The TypeScript or JavaScript file that starts the app
  outfile          The .mjs file to write
  --zod            The app uses Zod 4.4
  --schema-files   Create the Zod schemas of these source files at their first use.
                   A regular expression for the full path. It implies --zod.`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      zod: { type: "boolean" },
      "schema-files": { type: "string" },
    },
  });

  const [entry, outfile, ...others] = positionals;

  if (values.help) {
    console.info(USAGE);
  } else if (entry === undefined || outfile === undefined || others.length > 0) {
    throw new Error(USAGE);
  } else {
    const pattern = values["schema-files"];
    const schemaFiles = pattern === undefined ? undefined : new RegExp(pattern);
    const usesZod = values.zod === true || schemaFiles !== undefined;

    await buildForPlayer({ entry, outfile, zod: usesZod ? { schemaFiles } : undefined });
    console.info(`Wrote ${outfile} (${Math.ceil(statSync(outfile).size / 1024)} KB)`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
