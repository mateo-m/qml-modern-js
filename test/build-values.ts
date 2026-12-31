import { createDisplayNames, createScripts } from "../src/display-names.ts";

// A build replaces these names with their values. A test loads the runtime without a build.
Object.assign(globalThis, {
  HOST_DISPLAY_NAMES: JSON.stringify(createDisplayNames()),
  HOST_SCRIPTS: createScripts(),
});
