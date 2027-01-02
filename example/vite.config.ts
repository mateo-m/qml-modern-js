import { qmlModernJs } from "qml-modern-js/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [qmlModernJs()],
  build: {
    lib: { entry: "core.ts", formats: ["es"], fileName: () => "core.mjs" },
    outDir: "app",
  },
});
