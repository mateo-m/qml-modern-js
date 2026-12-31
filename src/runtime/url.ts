type UrlParts = {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly username: string;
  readonly password: string;
  readonly origin: string;
  readonly href: string;
};

const NAME_HOST = String.raw`(?!xn--)[a-z\d-]+(?:\.(?!xn--)[a-z\d-]+)*\.[a-z][a-z\d-]*|localhost`;

const BYTE = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;

const PATH_LETTERS = String.raw`\w\-.~!$&()*+,;=:@%/|`;

const PLAIN_URL = new RegExp(
  `^(https?:)//(${NAME_HOST}|(?:${BYTE}\\.){3}${BYTE})(?::([1-9]\\d{0,3}))?(/[${PATH_LETTERS}]*)?(\\?[${PATH_LETTERS}?]*)?(#[${PATH_LETTERS}?]*)?$`,
);

const DOT_PART = /\/(?:\.|%2e)/i;

const DEFAULT_PORTS = new Map([
  ["http:", "80"],
  ["https:", "443"],
]);

function parsePlainUrl(text: string) {
  const match = PLAIN_URL.exec(text);

  if (match === null) return undefined;

  const [, protocol = "", hostname = "", port = "", pathname = "/", search = "", hash = ""] = match;

  if (DOT_PART.test(pathname) || DEFAULT_PORTS.get(protocol) === port) return undefined;

  const origin = `${protocol}//${hostname}${port === "" ? "" : `:${port}`}`;
  const sentSearch = search === "?" ? "" : search;
  const sentHash = hash === "#" ? "" : hash;

  const parts: UrlParts = {
    protocol,
    hostname,
    port,
    pathname,
    search: sentSearch,
    hash: sentHash,
    username: "",
    password: "",
    origin,
    href: origin + pathname + search + hash,
  };

  return parts;
}

// The full parser takes 145 ms to load on the Player, and some milliseconds for each address. esbuild runs a module that `require` names at the first call, so an app that uses only plain addresses never loads it.
function parseFullUrl(text: string, base?: string) {
  const FullUrl: typeof URL = require("core-js-pure/stable/url");

  return new FullUrl(text, base);
}

function parseUrl(text: string, base: string | undefined) {
  if (base === undefined) return parsePlainUrl(text) ?? parseFullUrl(text);

  const plainBase = parsePlainUrl(base);

  if (plainBase === undefined) return parseFullUrl(text, base);

  const address = /^\/(?!\/)/.test(text) ? plainBase.origin + text : text;

  return parsePlainUrl(address) ?? parseFullUrl(text, base);
}

function decodeFormText(text: string) {
  const spaced = text.replace(/\+/g, " ");

  if (!spaced.includes("%")) return spaced;

  try {
    return decodeURIComponent(spaced);
  } catch {
    // A browser decodes the valid parts and keeps the bad `%`. Here the whole text stays as it is in the address.
    return spaced;
  }
}

const encodeFormText = (text: string) =>
  encodeURIComponent(text)
    .replace(/%20/g, "+")
    .replace(/!/g, "%21")
    .replace(/'/g, "%27")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/~/g, "%7E");

type QueryInput =
  | string
  | HostUrlSearchParams
  | Iterable<readonly [string, string]>
  | Readonly<Record<string, string>>;

function parsePairs(input: QueryInput) {
  if (typeof input === "string") {
    return input
      .replace(/^\?/, "")
      .split("&")
      .filter((part) => part !== "")
      .map((part) => {
        const equals = part.indexOf("=");
        const name = equals === -1 ? part : part.slice(0, equals);
        const value = equals === -1 ? "" : part.slice(equals + 1);

        return [decodeFormText(name), decodeFormText(value)] as const;
      });
  }

  const pairs = Symbol.iterator in input ? [...input] : Object.entries(input);

  return pairs.map(([name, value]) => [name, String(value)] as const);
}

type PairChange = (query: string) => void;

export class HostUrlSearchParams {
  pairs: readonly (readonly [string, string])[];
  readonly sendChange: PairChange | undefined;

  constructor(input: QueryInput = "", sendChange?: PairChange) {
    this.pairs = parsePairs(input);
    this.sendChange = sendChange;
  }

  get size() {
    return this.pairs.length;
  }

  get(name: string) {
    return this.pairs.find((pair) => pair[0] === name)?.[1] ?? null;
  }

  getAll(name: string) {
    return this.pairs.filter((pair) => pair[0] === name).map((pair) => pair[1]);
  }

  has(name: string) {
    return this.pairs.some((pair) => pair[0] === name);
  }

  append(name: string, value: string) {
    this.change([...this.pairs, [name, String(value)]]);
  }

  delete(name: string) {
    this.change(this.pairs.filter((pair) => pair[0] !== name));
  }

  set(name: string, value: string) {
    const first = this.pairs.findIndex((pair) => pair[0] === name);

    if (first === -1) this.append(name, value);
    else {
      this.change(
        this.pairs.flatMap((pair, index) => {
          if (index === first) return [[name, String(value)] as const];

          return pair[0] === name ? [] : [pair];
        }),
      );
    }
  }

  forEach(run: (value: string, name: string) => void) {
    for (const [name, value] of this.pairs) run(value, name);
  }

  keys() {
    return this.pairs.map((pair) => pair[0])[Symbol.iterator]();
  }

  values() {
    return this.pairs.map((pair) => pair[1])[Symbol.iterator]();
  }

  entries() {
    return this.pairs[Symbol.iterator]();
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  toString() {
    return this.pairs
      .map(([name, value]) => `${encodeFormText(name)}=${encodeFormText(value)}`)
      .join("&");
  }

  change(pairs: HostUrlSearchParams["pairs"]) {
    this.pairs = pairs;
    this.sendChange?.(this.toString());
  }
}

/** The web `URL`, without setters for the protocol, the host, the port, the path, and the user. */
export class HostUrl {
  parts: UrlParts;

  constructor(text: string | HostUrl, base?: string | HostUrl) {
    this.parts = parseUrl(String(text), base === undefined ? undefined : String(base));
  }

  static parse(text: string | HostUrl, base?: string | HostUrl) {
    try {
      return new HostUrl(text, base);
    } catch {
      return null;
    }
  }

  static canParse(text: string | HostUrl, base?: string | HostUrl) {
    return HostUrl.parse(text, base) !== null;
  }

  get href() {
    return this.parts.href;
  }

  get origin() {
    return this.parts.origin;
  }

  get protocol() {
    return this.parts.protocol;
  }

  get username() {
    return this.parts.username;
  }

  get password() {
    return this.parts.password;
  }

  get host() {
    const { hostname, port } = this.parts;

    return port === "" ? hostname : `${hostname}:${port}`;
  }

  get hostname() {
    return this.parts.hostname;
  }

  set hostname(hostname: string) {
    const full = parseFullUrl(this.parts.href);

    full.hostname = hostname;
    this.parts = parseUrl(full.href, undefined);
  }

  get port() {
    return this.parts.port;
  }

  get pathname() {
    return this.parts.pathname;
  }

  get search() {
    return this.parts.search;
  }

  set search(search: string) {
    const [start = ""] = this.parts.href.split(/[#?]/, 1);
    const query = search.replace(/^\?/, "").replace(/#/g, "%23");

    this.parts = parseUrl(
      `${start}${search === "" ? "" : `?${query}`}${this.parts.hash}`,
      undefined,
    );
  }

  get searchParams() {
    return new HostUrlSearchParams(this.parts.search, (query) => {
      this.search = query;
    });
  }

  get hash() {
    return this.parts.hash;
  }

  set hash(hash: string) {
    const [start = ""] = this.parts.href.split("#", 1);
    const text = hash.replace(/^#/, "");

    this.parts = parseUrl(hash === "" ? start : `${start}#${text}`, undefined);
  }

  toString() {
    return this.parts.href;
  }

  toJSON() {
    return this.parts.href;
  }
}
