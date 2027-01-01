import { expect, test } from "bun:test";

import "./build-values.ts";

const { HostIntl } = await import("../src/runtime/intl.ts");

const LANGUAGES = ["zh", "zh-TW", "zh-HK", "zh-Hant", "zh-Hans-TW", "sr", "sr-Latn", "pt-BR", "fr"];

test("gives the usual script of a language, as Intl.Locale does", () => {
  const scripts = LANGUAGES.map((language) => new HostIntl.Locale(language).maximize().script);

  expect(scripts).toEqual(LANGUAGES.map((language) => new Intl.Locale(language).maximize().script));
  expect(scripts.slice(0, 2)).toEqual(["Hans", "Hant"]);
});

test("names a language with its country, as Intl.DisplayNames does", () => {
  const codes = ["fr", "fr-FR", "fr-CA", "en-US", "en-GB", "pt-BR", "de-AT", "it-IT"];
  const native = new Intl.DisplayNames(["en"], { type: "language" });
  const host = new HostIntl.DisplayNames(["en"], { type: "language" });

  expect(codes.map((code) => host.of(code))).toEqual(codes.map((code) => native.of(code)));
  expect(host.of("fr-FR")).toBe("French (France)");
});

test("picks the plural form of a count, as Intl.PluralRules does", () => {
  const counts = [0, 1, 2, 11];
  const readForms = (rules: { readonly select: (count: number) => string }) =>
    counts.map((count) => rules.select(count));

  expect(readForms(new HostIntl.PluralRules())).toEqual(readForms(new Intl.PluralRules("en")));
});

test("puts the parts of a list in one line, as Intl.ListFormat does", () => {
  const lists = [[], ["H.264"], ["H.264", "1080p"], ["H.264", "1080p", "HDR"]];
  const types = ["conjunction", "disjunction", "unit"] as const;
  const styles = ["long", "short", "narrow"] as const;
  const fields = types.flatMap((type) => styles.map((style) => ({ type, style })));

  expect(
    fields.map((field) => lists.map((list) => new HostIntl.ListFormat("en", field).format(list))),
  ).toEqual(
    fields.map((field) => lists.map((list) => new Intl.ListFormat("en", field).format(list))),
  );
  expect(new HostIntl.ListFormat("en").format(["a", "b", "c"])).toBe("a, b, and c");
});

test("gives a number the digits that Intl.NumberFormat gives it", () => {
  const fields = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  const native = new Intl.NumberFormat("en", fields);
  const host = new HostIntl.NumberFormat("en", fields);
  const ratings = [8, 8.7, 8.24, 10];

  expect(ratings.map((rating) => host.format(rating))).toEqual(
    ratings.map((rating) => native.format(rating)),
  );
  expect(host.format(8)).toBe("8.0");
});

test("rejects an option that Intl.ListFormat does not know", () => {
  const options = [{ style: "tiny" }, { type: "and" }, { localeMatcher: "any" }];
  const readNames = (Format: new (locale: string, option: never) => unknown) =>
    options.map((option) => {
      try {
        return typeof new Format("en", option as never);
      } catch (error) {
        return (error as Error).name;
      }
    });

  expect(readNames(HostIntl.ListFormat)).toEqual(readNames(Intl.ListFormat));
  expect(readNames(HostIntl.ListFormat)).toEqual(["RangeError", "RangeError", "RangeError"]);
});

test("reads the text of a list option one time, as Intl.ListFormat does", () => {
  const format = (Format: typeof Intl.ListFormat | typeof HostIntl.ListFormat) => {
    const texts = ["short", "long"];
    const style = { toString: () => texts.shift() ?? "wrong" };

    return new Format("en", { style } as never).format(["a", "b"]);
  };

  expect(format(HostIntl.ListFormat)).toBe(format(Intl.ListFormat));
  expect(format(HostIntl.ListFormat)).toBe("a & b");
});
