type HeaderFields =
  | HostHeaders
  | Readonly<Record<string, string>>
  | Iterable<readonly [string, string]>;

function listFields(fields: HeaderFields) {
  if (fields instanceof HostHeaders) return [...fields.fields];

  return Symbol.iterator in fields ? [...fields] : Object.entries(fields);
}

/** The web `Headers`, without `append`, `keys`, `values`, and `entries`. */
export class HostHeaders {
  readonly fields = new Map<string, string>();

  constructor(fields: HeaderFields = {}) {
    for (const [name, value] of listFields(fields)) this.set(name, value);
  }

  get(name: string) {
    return this.fields.get(name.toLowerCase()) ?? null;
  }

  has(name: string) {
    return this.fields.has(name.toLowerCase());
  }

  set(name: string, value: string) {
    this.fields.set(name.toLowerCase(), value);
  }

  delete(name: string) {
    this.fields.delete(name.toLowerCase());
  }

  forEach(run: (value: string, name: string) => void) {
    for (const [name, value] of this.fields) run(value, name);
  }
}

/** A web `Response` whose body is a complete text. */
export class HostResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: HostHeaders;
  readonly #body: string;

  constructor(body: string, init: { readonly status: number; readonly headers: HeaderFields }) {
    this.#body = body;
    this.status = init.status;
    this.ok = init.status >= 200 && init.status < 300;
    this.headers = new HostHeaders(init.headers);
  }

  text() {
    return Promise.resolve(this.#body);
  }
}

// HTTP libraries test each body with `instanceof Blob`. A real Blob cannot exist here, so the class only makes that test work.
export class HostBlob {
  readonly size = 0;
}

// Some HTTP libraries read `Request` when they start. The class only makes that read work.
export class HostRequest {
  readonly method = "GET";
}

const startedAt = Date.now();

export const hostPerformance = { now: () => Date.now() - startedAt };

// Qt 5.15 has no secure source of random numbers. These come from Math.random and can be guessed. Use them for ids, and never for a key, a token, or a password.
export const hostCrypto = {
  getRandomValues: (bytes: Uint8Array) => {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }

    return bytes;
  },
};

export const hostNavigator = { language: "en", userAgent: "" };
