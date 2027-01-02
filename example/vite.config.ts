import { qmlModernJs } from "qml-modern-js/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [qmlModernJs()],
  build: {
    lib: { entry: "core.ts", formats: ["es"], fileName: () => "core.mjs" },
    outDir: "app",
    // Without this line, Vite deletes the QML files in `app` first.
    emptyOutDir: false,
  },
});
