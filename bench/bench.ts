import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";

import { qmlModernJs } from "../src/esbuild.ts";
import { rows } from "./rows.ts";

type Times = Readonly<Record<string, number | string>>;

type Answer = { readonly file: string; readonly qt: string; readonly times: Times };

// In this folder, an entry finds the packages of bench/package.json.
const folder = join(import.meta.dirname, "out");

const [filter = ""] = process.argv.slice(2);

const chosen = Object.entries(rows).filter(([name]) => name.includes(filter));

const engines = [
  { version: "5", python: process.env.QT5_PYTHON },
  { version: "6", python: process.env.QT6_PYTHON },
].flatMap(({ version, python }) => (python === undefined ? [] : [{ version, python }]));

if (chosen.length === 0) throw new Error(`No row has "${filter}" in its name.`);
if (engines.length === 0) throw new Error("Set QT5_PYTHON or QT6_PYTHON, as for test:engine.");

rmSync(folder, { recursive: true, force: true });
mkdirSync(folder);

const files: string[] = [];

for (const [index, [, code]] of chosen.entries()) {
  const entry = join(folder, `${index}.ts`);

  writeFileSync(entry, code);
  files.push(join(folder, `${index}.mjs`));
}

const sizes: number[] = [];

for (const outfile of files) {
  await build({ entryPoints: [outfile.replace(/mjs$/, "ts")], outfile, plugins: [qmlModernJs()] });
  sizes.push(statSync(outfile).size);
}

const answers: ReadonlyMap<string, Answer>[] = [];

// One engine at a time, so that they do not take the processor from each other.
for (const { version, python } of engines) {
  const child = Bun.spawnSync([python, join(import.meta.dirname, "run.py"), version], {
    env: { ...process.env, QML_DISABLE_DISK_CACHE: "1" },
    stdin: Buffer.from(files.join("\n")),
    stderr: "inherit",
  });

  if (!child.success) throw new Error(`The run in Qt ${version} ended with ${child.signalCode ?? child.exitCode}.`);

  const lines = child.stdout.toString().trim().split("\n");
  const list = lines.map((line): Answer => JSON.parse(line));
  const byFile = new Map(list.map((answer) => [answer.file, answer]));
  const missing = files.filter((file) => !byFile.has(file));

  if (missing.length > 0) throw new Error(`Qt ${version} gave no result for ${missing.join(", ")}.`);

  answers.push(byFile);
}

const show = (time: number | string | undefined) =>
  typeof time === "number" ? time.toFixed(time < 10 ? 1 : 0) : (time ?? "-");

console.info(`| Row | Size | Measure | ${answers.map((byFile) => `Qt ${byFile.get(files[0] ?? "")?.qt}`).join(" | ")} |`);
console.info(`| --- | --- | --- |${" --- |".repeat(answers.length)}`);

for (const [index, [name]] of chosen.entries()) {
  const times = answers.map((byFile) => byFile.get(files[index] ?? "")?.times ?? {});

  for (const measure of new Set(times.flatMap((time) => Object.keys(time)))) {
    const size = `${Math.round((sizes[index] ?? 0) / 1024)} KB`;

    console.info(`| ${[name, size, measure, ...times.map((time) => show(time[measure]))].join(" | ")} |`);
  }
}

rmSync(folder, { recursive: true, force: true });
