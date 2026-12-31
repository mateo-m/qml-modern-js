import { expect, test } from "bun:test";

import { HostTextDecoder, HostTextEncoder, decodeBase64, encodeBase64 } from "../src/runtime/text.ts";

const BYTES = [
  [],
  [0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80],
  [0xef, 0xbb, 0xbf, 0x7b, 0x7d],
  [0xff],
  [0x80, 0x41],
  [0xc0, 0x80],
  [0xc3, 0x41],
  [0xe2, 0x82],
  [0xe2, 0x82, 0x41],
  [0xed, 0xa0, 0x80],
  [0xe0, 0x80, 0x80],
  [0xf0, 0x80, 0x80, 0x80],
  [0xf0, 0x9f, 0x98],
  [0xf4, 0x90, 0x80, 0x80],
  [0xf7, 0xbf, 0xbf, 0xbf],
  [0xf8, 0x88, 0x80, 0x80],
];

test.each(BYTES)("decodes bytes %# as the platform does", (...values) => {
  const bytes = new Uint8Array(values);

  expect(new HostTextDecoder().decode(bytes)).toBe(new TextDecoder().decode(bytes));
});

test("decodes 20,000 texts of mixed bytes as the platform does", () => {
  const parts = [
    0x41, 0x7f, 0x80, 0x9f, 0xa0, 0xbf, 0xc1, 0xc3, 0xe0, 0xe2, 0xed, 0xef, 0xf0, 0xf4,
  ];

  const platform = new TextDecoder();
  const host = new HostTextDecoder();
  let seed = 1;

  const values = Uint8Array.from({ length: 240_000 }, () => {
    seed = (seed * 48_271) % 2_147_483_647;

    return parts[seed % parts.length] ?? 0;
  });

  const wrong = [];

  for (let start = 0; start < values.length; start += 12) {
    const bytes = values.subarray(start, start + 12);

    if (host.decode(bytes) !== platform.decode(bytes)) wrong.push([...bytes]);
  }

  expect(wrong).toEqual([]);
});

test("decodes a text that is longer than one call", () => {
  const bytes = new TextEncoder().encode("aé€😀".repeat(5000));

  expect(new HostTextDecoder().decode(bytes)).toBe(new TextDecoder().decode(bytes));
});

test.each(["", "abc", "é€😀", "a\uD800b"])("encodes text %# as the platform does", (text) => {
  expect([...new HostTextEncoder().encode(text)]).toEqual([...new TextEncoder().encode(text)]);
});

test.each(["", "a", "ab", "abc", "é"])("converts base64 text %# as the platform does", (text) => {
  expect(encodeBase64(text)).toBe(btoa(text));
  expect(decodeBase64(btoa(text))).toBe(text);
});

test("rejects text that is not base64", () => {
  expect(() => decodeBase64("a")).toThrow(TypeError);
  expect(() => encodeBase64("€")).toThrow(TypeError);
});
