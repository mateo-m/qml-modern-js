import { expect, test } from "bun:test";

import { convertBytesToLetters, decodeUtf8Letters } from "../src/runtime/index.ts";

test.each(["", "abc", "aé€😀".repeat(5000)])("decodes the bytes of text %#", (text) => {
  expect(decodeUtf8Letters(convertBytesToLetters(new TextEncoder().encode(text)))).toBe(text);
});

test.each(["\u00FF", "\u00E2\u0082"])("gives null for broken bytes %#", (letters) => {
  expect(decodeUtf8Letters(letters)).toBeNull();
});
