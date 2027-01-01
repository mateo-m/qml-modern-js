import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import manifest from "../package.json";
import { checks } from "../test/engine/checks.ts";

const packageFolder = join(import.meta.dirname, "..");

const folder = mkdtempSync(join(tmpdir(), "qml-modern-js-"));

const appFolder = join(folder, "app");

const plainFolder = join(folder, "plain");

const testFolder = join(folder, "tests");

async function run(command: readonly string[], cwd: string) {
  const child = Bun.spawn([...command], { cwd, stdio: ["ignore", "inherit", "inherit"] });

  if ((await child.exited) !== 0) throw new Error(`This command failed: ${command.join(" ")}`);
}

/** Install the packed package as an app does, with the isolated linker and the global store. */
async function installApp(target: string, dependencies: Readonly<Record<string, string>>) {
  mkdirSync(target);
  writeFileSync(join(target, "bunfig.toml"), '[install]\nlinker = "isolated"\nglobalStore = true\n');
  writeFileSync(
    join(target, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: { "qml-modern-js": `file:../${manifest.name}-${manifest.version}.tgz`, ...dependencies },
    }),
  );
  await run(["bun", "install", "--ignore-scripts"], target);
}

const FILE = "0123456789";

const books = { books: [{ title: "Emma" }, { title: "Les Misérables", language: "fr" }] };

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  routes: {
    "/books.json": Response.json(books),
    "/echo": async (request) =>
      new Response(`${request.method} ${request.headers.get("x-test")} ${await request.text()}`),
    "/slow": async () => {
      await Bun.sleep(1000);

      return new Response("late");
    },
    "/file": (request) => {
      const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("range") ?? "") ?? [];
      const headers = { "accept-ranges": "bytes" };

      return from === undefined || to === undefined
        ? new Response(FILE, { headers })
        : new Response(FILE.slice(Number(from), Number(to) + 1), { status: 206, headers });
    },
    "/example/:name": ({ params }) => new Response(Bun.file(join(testFolder, "example", params.name))),
  },
  fetch: () => new Response("none", { status: 404 }),
});

try {
  await run(["bun", "pm", "pack", "--destination", folder], packageFolder);
  await installApp(appFolder, {
    zod: manifest.devDependencies.zod,
    "zod-4.5": "npm:zod@4.5.0",
    "zod-4.4": "npm:zod@4.4.3",
  });
  await installApp(plainFolder, {});

  cpSync(join(packageFolder, "example"), appFolder, { recursive: true });
  cpSync(join(packageFolder, "test", "engine"), join(appFolder, "checks"), { recursive: true });
  writeFileSync(join(plainFolder, "core.ts"), "export const add = (one: number, other: number) => one + other;\n");

  const compiler = [
    ...["bun", join(packageFolder, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "--strict"],
    ...["--module", "preserve", "--target", "esnext", "--lib", "esnext,dom,dom.iterable"],
  ];

  await run([...compiler, "core.ts", "build.ts"], appFolder);
  await run(["bun", "build.ts"], appFolder);

  const checksCore = join(testFolder, "checks", "core.mjs");

  cpSync(join(appFolder, "app"), join(testFolder, "example"), { recursive: true });
  cpSync(join(appFolder, "app"), join(testFolder, "checks"), { recursive: true });
  await run(["bun", "x", "qml-modern-js", "checks/core.ts", checksCore], appFolder);
  await run(["bun", "x", "qml-modern-js", "core.ts", "core.mjs"], plainFolder);
  await run(["bun", "checks/build-zod.ts", testFolder], appFolder);

  const values: Record<string, unknown> = {};

  // One check throws in a listener of an AbortSignal on purpose, and Bun ends the program for that.
  process.once("uncaughtException", () => undefined);

  for (const [name, check] of Object.entries(checks)) values[name] = await check();

  const expected = {
    values,
    address: server.url.origin,
    requests: {
      echo: [200, "POST one é"],
      missing: [404, "none"],
      slow: null,
      size: FILE.length,
      part: [true, FILE.slice(2, 6)],
    },
    shownText: "Emma (English)\nLes Misérables (French)",
  };

  cpSync(join(packageFolder, "test", "engine", "tst_engine.qml"), join(testFolder, "tst_engine.qml"));
  writeFileSync(
    join(testFolder, "expected.js"),
    `.pragma library\n${Object.entries(expected)
      .map(([name, value]) => `var ${name} = ${JSON.stringify(value)};\n`)
      .join("")}`,
  );

  // QT5_PYTHON is a Python that has the PyQt5 wheel, and QT6_PYTHON is one that has PySide6. QT5_BIN is the folder of the Qt 5.15 tools.
  const { QT5_PYTHON, QT5_BIN = "/usr/lib/qt5/bin", QT6_PYTHON } = process.env;

  const qt5 =
    QT5_PYTHON === undefined
      ? [join(QT5_BIN, "qmltestrunner")]
      : [QT5_PYTHON, join(packageFolder, "tools", "qmltestrunner.py")];

  process.env.QT_QPA_PLATFORM = "offscreen";
  await run([...qt5, "-input", testFolder], testFolder);

  if (QT6_PYTHON !== undefined) {
    await run([QT6_PYTHON, join(packageFolder, "tools", "qmltestrunner6.py"), "-input", testFolder], testFolder);
  }
} finally {
  await server.stop(true);
  rmSync(folder, { recursive: true, force: true });
}
