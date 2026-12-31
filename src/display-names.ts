const LETTERS = Array.from({ length: 26 }, (_, index) => String.fromCodePoint(97 + index));

const listCodes = (length: 2 | 3) =>
  LETTERS.flatMap((first) =>
    LETTERS.flatMap((second) =>
      length === 2 ? [first + second] : LETTERS.map((third) => first + second + third),
    ),
  );

const LANGUAGE_CODES = [...listCodes(2), ...listCodes(3)];

const languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

const regionNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

const REGION_CODES = listCodes(2)
  .map((code) => code.toUpperCase())
  .filter((code) => regionNames.of(code) !== undefined);

export function createDisplayNames() {
  const region = `\n${REGION_CODES.map((code) => `${code}=${regionNames.of(code)}\n`).join("")}`;
  let language = "\n";

  for (const code of LANGUAGE_CODES) {
    const name = languageNames.of(code);

    if (name !== undefined && name !== code) language += `${code}=${name}\n`;
  }

  for (const code of listCodes(2)) {
    if (languageNames.of(code) === undefined) continue;

    for (const regionCode of REGION_CODES) {
      const name = languageNames.of(`${code}-${regionCode}`);

      if (name?.endsWith(")") === false) language += `${code}-${regionCode}=${name}\n`;
    }
  }

  return { region, language };
}

export function createScripts() {
  let scripts = "\n";

  for (const language of LANGUAGE_CODES) {
    if (languageNames.of(language) === undefined) continue;
    const { script } = new Intl.Locale(language).maximize();

    if (script === undefined) continue;
    scripts += `${language}=${script}\n`;

    for (const region of REGION_CODES) {
      const regional = new Intl.Locale(`${language}-${region}`).maximize().script;

      if (regional !== undefined && regional !== script) {
        scripts += `${language}-${region}=${regional}\n`;
      }
    }
  }

  return scripts;
}
