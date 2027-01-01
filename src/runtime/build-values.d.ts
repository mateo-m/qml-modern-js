/** The English names of the countries and the languages, as JSON text. The build replaces it with the value. */
declare const HOST_DISPLAY_NAMES: string;

/** The usual script of each language, with one line for each code. A language with a country has a line only when its script is different. The build replaces it with the value. */
declare const HOST_SCRIPTS: string;

declare module "core-js-pure/stable/url" {
  export default URL;
}

declare module "core-js-pure/internals/path" {
  const path: { Object?: object; structuredClone: typeof structuredClone };

  export = path;
}
