// The two packages make an `Error` or read `globalThis` when they load. So they load at the first use, after `globals.ts`.
const loadText = (): typeof import("@exodus/bytes/encoding-lite.js") =>
  require("@exodus/bytes/encoding-lite.js");

const loadBase64 = (): typeof import("base-64") => require("base-64");

/** The build turns each `TextDecoder` into `hostText.TextDecoder`, so the app gets the class of the package itself. */
export const hostText = {
  get TextDecoder() {
    return loadText().TextDecoder;
  },
  get TextEncoder() {
    return loadText().TextEncoder;
  },
};

/** As in a browser, a missing argument or a symbol is an error, and each other value becomes a text. */
function readText(values: readonly unknown[]) {
  const [value] = values;

  if (values.length === 0 || typeof value === "symbol") {
    throw new TypeError("This function needs a text.");
  }

  return String(value);
}

export const decodeBase64 = (...values: readonly unknown[]) =>
  loadBase64().decode(readText(values));

export const encodeBase64 = (...values: readonly unknown[]) =>
  loadBase64().encode(readText(values));
