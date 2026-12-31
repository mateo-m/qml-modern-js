// On the screen thread, the XMLHttpRequest of Qt 5.15 does not send a request when a module calls `send`. Only a function of a QML file can send it.
export type SendXhr = (xhr: XMLHttpRequest, body: string | undefined) => void;

const XHR_HEADERS_RECEIVED = 2;

const XHR_DONE = 4;

const ANSWER_LIMIT_MS = 20_000;

export type XhrAsk = {
  readonly method: string;
  readonly url: string;
  readonly headers: Iterable<readonly [string, string]>;
  readonly body?: string | undefined;
  readonly answer: "bytes" | "text";
  readonly limitMs?: number;
  /** With no signal, the request stops after `limitMs`, or after 20 seconds. */
  readonly signal?: AbortSignal | undefined;
};

/** Send one request. The result is null when no answer came: no connection, a bad certificate, or a signal that stopped the request. */
export async function sendRequest(sendXhr: SendXhr, ask: XhrAsk) {
  const limit = new AbortController();
  const signal = ask.signal ?? limit.signal;
  const timer = setTimeout(() => limit.abort(), ask.limitMs ?? ANSWER_LIMIT_MS);

  const answer = await new Promise<XMLHttpRequest | null>((resolve) => {
    if (signal.aborted) {
      resolve(null);

      return;
    }

    const xhr = new XMLHttpRequest();

    // Never call `xhr.abort()` here. When Qt 5.15 cancels a request while the HTTP/2 connection opens, every later request to that host waits forever.
    const stop = () => {
      // The XMLHttpRequest of Qt has no `addEventListener`.
      xhr.onreadystatechange = null;
      resolve(null);
    };

    signal.addEventListener("abort", stop, { once: true });
    xhr.open(ask.method, ask.url);

    for (const [name, value] of ask.headers) xhr.setRequestHeader(name, value);

    if (ask.answer === "bytes") xhr.responseType = "arraybuffer";

    xhr.onreadystatechange = () => {
      if (xhr.readyState !== XHR_DONE) return;
      signal.removeEventListener("abort", stop);

      // QML gives status 0 for every failure before an answer: no DNS name, no connection, or a bad certificate.
      resolve(xhr.status === 0 ? null : xhr);
    };

    sendXhr(xhr, ask.body);
  });

  clearTimeout(timer);

  return answer;
}

const SIZE_LIMIT_MS = 5000;

/** The size of a file in bytes, or null when its server does not send a part of a file. */
export async function readFileSize(sendXhr: SendXhr, url: string) {
  const answer = await sendRequest(sendXhr, {
    method: "HEAD",
    url,
    headers: [],
    answer: "text",
    limitMs: SIZE_LIMIT_MS,
  });

  if (answer?.status !== 200 || answer.getResponseHeader("accept-ranges") !== "bytes") return null;
  const size = Number(answer.getResponseHeader("content-length"));

  return size > 0 ? size : null;
}

export type FilePartAsk = {
  readonly url: string;
  readonly from: number;
  readonly size: number;
  /** The time for the first byte, and then the time for all the bytes. */
  readonly limitMs: number;
};

export type FilePart = {
  readonly bytes: ArrayBuffer;
  readonly seconds: number;
  readonly isFull: boolean;
};

const PARTIAL_CONTENT = 206;

// The `abort` of Qt 5.15 does not close the connection, so a server that ignores `Range` would send the full file.
/** Read a part of a file. Call this only when `readFileSize` gave a size. */
export function readFilePart(sendXhr: SendXhr, { url, from, size, limitMs }: FilePartAsk) {
  return new Promise<FilePart | null>((resolve) => {
    const xhr = new XMLHttpRequest();
    let startedAt = 0;
    let timer = setTimeout(() => resolve(null), limitMs);

    const resolvePart = (isFull: boolean) => {
      // Unlike a browser, the Player also gives the bytes that it has before the end.
      const bytes: ArrayBuffer | null = xhr.response;

      clearTimeout(timer);
      resolve(
        xhr.status === PARTIAL_CONTENT && bytes !== null
          ? { bytes, seconds: (Date.now() - startedAt) / 1000, isFull }
          : null,
      );
    };

    xhr.open("GET", url);
    xhr.setRequestHeader("Range", `bytes=${from}-${from + size - 1}`);
    xhr.responseType = "arraybuffer";

    xhr.onreadystatechange = () => {
      if (xhr.readyState === XHR_HEADERS_RECEIVED && xhr.status === PARTIAL_CONTENT) {
        startedAt = Date.now();
        clearTimeout(timer);
        timer = setTimeout(() => resolvePart(false), limitMs);
      } else if (xhr.readyState === XHR_DONE) {
        resolvePart(true);
      }
    };

    sendXhr(xhr, undefined);
  });
}
