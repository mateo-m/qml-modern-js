import { expect, test } from "bun:test";

import { hostDefineProperties, hostDefineProperty } from "../src/runtime/properties.ts";

test("keeps a data property when a data property gets a get function", () => {
  const schema = { type: "object", fields: { a: 1 } };

  hostDefineProperty(schema, "fields", { get: () => ({ a: 2 }) });

  expect(Object.getOwnPropertyDescriptor(schema, "fields")).toEqual({
    value: { a: 2 },
    enumerable: true,
    configurable: true,
    writable: true,
  });
});

test("lets the get function define its own property", () => {
  const schema = { fields: { a: 1 } };

  hostDefineProperty(schema, "fields", {
    get: () => {
      hostDefineProperty(schema, "fields", { value: { a: 3 } });

      return schema.fields;
    },
  });

  expect(schema.fields).toEqual({ a: 3 });
});

test("adds a new property with a get function", () => {
  const target = {};

  hostDefineProperties(target, { fields: { get: () => 7, configurable: true } });

  expect(target).toHaveProperty("fields", 7);
});

test("stops when a data property gets a set function", () => {
  expect(() => hostDefineProperty({ a: 1 }, "a", { set: () => undefined })).toThrow(TypeError);
});
