type DisplayNameType = "region" | "language";

// In Qt 5.15, each new key of an object makes a new object shape, and a change to a prototype then reads every shape in the app. So the names stay in one string, with one line for each code.
const displayNames: Readonly<Record<DisplayNameType, string>> = JSON.parse(HOST_DISPLAY_NAMES);

function findLine(lines: string, code: string) {
  const start = lines.indexOf(`\n${code}=`);

  return start === -1
    ? undefined
    : lines.slice(start + code.length + 2, lines.indexOf("\n", start + 1));
}

// Qt 5.15 has no Intl. These classes know English only, and they ignore the language that the app asks for.
class HostDisplayNames {
  readonly #type: DisplayNameType;
  readonly #fallback: "code" | "none";

  constructor(
    _locales: readonly string[],
    options: { readonly type: DisplayNameType; readonly fallback?: "code" | "none" },
  ) {
    this.#type = options.type;
    this.#fallback = options.fallback ?? "code";
  }

  of(code: string) {
    const name = findLine(displayNames[this.#type], code) ?? this.#findRegionalName(code);

    return name ?? (this.#fallback === "code" ? code : undefined);
  }

  #findRegionalName(code: string) {
    const [language = "", region = ""] = this.#type === "language" ? code.split("-") : [];
    const name = findLine(displayNames.language, language);
    const place = findLine(displayNames.region, region);

    return name === undefined || place === undefined ? undefined : `${name} (${place})`;
  }
}

class HostCollator {
  compare(one: string, other: string) {
    if (one === other) return 0;

    return one < other ? -1 : 1;
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type DateFields = {
  readonly weekday?: "long";
  readonly day?: "numeric";
  readonly month?: "short";
  readonly year?: "numeric";
  readonly dateStyle?: "medium";
};

class HostDateTimeFormat {
  readonly #fields: DateFields;

  constructor(_locales: string | readonly string[] | undefined, fields: DateFields = {}) {
    this.#fields = fields;
  }

  format(date: Date) {
    const { weekday, day, month, year, dateStyle } = this.#fields;

    if (weekday !== undefined) return WEEKDAYS[date.getDay()];
    const isFull = dateStyle !== undefined;
    const monthName = isFull || month !== undefined ? MONTHS[date.getMonth()] : undefined;
    const dayNumber = isFull || day !== undefined ? String(date.getDate()) : undefined;
    const start = [monthName, dayNumber].filter((part) => part !== undefined).join(" ");

    if (!isFull && year === undefined) return start;

    return `${start}${dayNumber === undefined ? "" : ","} ${date.getFullYear()}`.trim();
  }
}

type NumberFields = {
  readonly unit?: string;
  readonly minimumFractionDigits?: number;
  readonly maximumFractionDigits?: number;
};

class HostNumberFormat {
  readonly #fields: NumberFields;

  constructor(_locales: string | readonly string[] | undefined, fields: NumberFields = {}) {
    this.#fields = fields;
  }

  format(value: number) {
    const { unit, minimumFractionDigits: least = 0, maximumFractionDigits: most } = this.#fields;
    const short = most === undefined ? String(value) : String(Number(value.toFixed(most)));
    const digits = short.split(".")[1]?.length ?? 0;
    const text = digits < least ? value.toFixed(least) : short;

    if (unit === undefined) return text;

    return `${text} ${unit}${value === 1 ? "" : "s"}`;
  }
}

class HostPluralRules {
  select(value: number) {
    return value === 1 ? "one" : "other";
  }
}

const LIST_OPTIONS = {
  localeMatcher: ["best fit", "lookup"],
  type: ["conjunction", "disjunction", "unit"],
  style: ["long", "short", "narrow"],
} as const;

type ListFields = { readonly [Name in keyof typeof LIST_OPTIONS]?: string | undefined };

/** The value of an option, or its first choice. As in a browser, a value that is not a choice is an error. */
function readListOption(fields: ListFields, name: keyof typeof LIST_OPTIONS) {
  const { [name]: field } = fields;
  const choices: readonly string[] = LIST_OPTIONS[name];
  const value = field === undefined ? choices[0] : choices.find((choice) => choice === String(field));

  if (value === undefined) throw new RangeError(`${String(field)} is not a value of ${name}.`);

  return value;
}

const getListWord = (type: string, style: string) => {
  if (type === "disjunction") return "or ";
  if (type === "unit" || style === "narrow") return "";

  return style === "short" ? "& " : "and ";
};

class HostListFormat {
  readonly #word: string;
  readonly #comma: string;

  constructor(_locales?: string | readonly string[], fields: ListFields = {}) {
    readListOption(fields, "localeMatcher");

    const type = readListOption(fields, "type");
    const style = readListOption(fields, "style");

    this.#word = getListWord(type, style);
    this.#comma = type === "unit" && style === "narrow" ? " " : ", ";
  }

  format(list: Iterable<string> = []) {
    const parts: string[] = [];

    for (const part of list) {
      if (typeof part !== "string") throw new TypeError("A list for ListFormat has only strings.");
      parts.push(part);
    }

    const last = parts.at(-1);

    if (last === undefined || parts.length === 1) return last ?? "";
    const start = parts.slice(0, -1).join(this.#comma);
    const separator = parts.length === 2 && this.#word !== "" ? " " : this.#comma;

    return `${start}${separator}${this.#word}${last}`;
  }
}

class HostLocale {
  readonly region: string | undefined;
  readonly script: string | undefined;
  readonly #language: string;

  constructor(language: string) {
    this.#language = language.split("-", 1)[0] ?? "";
    this.region = /-([A-Z]{2})\b/.exec(language)?.[1];
    this.script = /-([A-Z][a-z]{3})\b/.exec(language)?.[1];
  }

  maximize() {
    const script =
      this.script ??
      findLine(HOST_SCRIPTS, `${this.#language}-${this.region ?? ""}`) ??
      findLine(HOST_SCRIPTS, this.#language);

    return { region: this.region, script };
  }
}

export const HostIntl = {
  DisplayNames: HostDisplayNames,
  Collator: HostCollator,
  DateTimeFormat: HostDateTimeFormat,
  NumberFormat: HostNumberFormat,
  PluralRules: HostPluralRules,
  ListFormat: HostListFormat,
  Locale: HostLocale,
};
