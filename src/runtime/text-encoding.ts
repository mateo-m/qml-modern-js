// The package reads `globalThis` when it loads, so it loads at the first use, after `globals.ts`.
const loadPackage = (): typeof import("@exodus/bytes/encoding-lite.js") =>
  require("@exodus/bytes/encoding-lite.js");

export class HostTextDecoder {
  constructor(label?: string, options?: TextDecoderOptions) {
    return new (loadPackage().TextDecoder)(label, options);
  }

  static [Symbol.hasInstance](value: unknown) {
    return value instanceof loadPackage().TextDecoder;
  }
}

export class HostTextEncoder {
  constructor() {
    return new (loadPackage().TextEncoder)();
  }

  static [Symbol.hasInstance](value: unknown) {
    return value instanceof loadPackage().TextEncoder;
  }
}
