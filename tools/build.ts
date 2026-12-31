import { rmSync } from "node:fs";
import { join } from "node:path";

const packageFolder = join(import.meta.dirname, "..");

rmSync(join(packageFolder, "dist"), { recursive: true, force: true });

const compiler = Bun.spawnSync(["bun", "x", "tsc", "-p", "tsconfig.build.json"], {
  cwd: packageFolder,
  stdio: ["inherit", "inherit", "inherit"],
});

process.exit(compiler.exitCode);
