#!/usr/bin/env bun
import { statSync } from "node:fs";
import { parseArgs } from "node:util";

import { buildForQml } from "./build.ts";

const USAGE = `Usage: qml-modern-js <entry> <outfile>

  entry     The TypeScript or JavaScript file that starts the app
  outfile   The .mjs file to write`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { help: { type: "boolean", short: "h" } },
  });

  const [entry, outfile, ...others] = positionals;

  if (values.help) {
    console.info(USAGE);
  } else if (entry === undefined || outfile === undefined || others.length > 0) {
    throw new Error(USAGE);
  } else {
    await buildForQml({ entry, outfile });
    console.info(`Wrote ${outfile} (${Math.ceil(statSync(outfile).size / 1024)} KB)`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
