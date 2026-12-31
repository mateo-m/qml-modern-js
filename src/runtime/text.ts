const REPLACEMENT = 0xfffd;

export class HostTextEncoder {
  readonly encoding = "utf-8";

  encode(text = "") {
    const bytes: number[] = [];

    for (const character of text) {
      const point = character.codePointAt(0) ?? 0;

      if (point < 0x80) {
        bytes.push(point);
      } else if (point < 0x800) {
        bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
      } else if (point < 0x1_0000) {
        const unit = point >= 0xd800 && point <= 0xdfff ? REPLACEMENT : point;
        bytes.push(0xe0 | (unit >> 12), 0x80 | ((unit >> 6) & 0x3f), 0x80 | (unit & 0x3f));
      } else {
        bytes.push(
          0xf0 | (point >> 18),
          0x80 | ((point >> 12) & 0x3f),
          0x80 | ((point >> 6) & 0x3f),
          0x80 | (point & 0x3f),
        );
      }
    }

    return new Uint8Array(bytes);
  }
}

const LATE = { low: 0x80, high: 0xbf };

function parseLead(lead: number) {
  if (lead >= 0xc2 && lead <= 0xdf) return { size: 2, bits: lead & 0x1f, ...LATE };

  if (lead >= 0xe0 && lead <= 0xef) {
    return {
      size: 3,
      bits: lead & 0x0f,
      low: lead === 0xe0 ? 0xa0 : LATE.low,
      high: lead === 0xed ? 0x9f : LATE.high,
    };
  }

  if (lead >= 0xf0 && lead <= 0xf4) {
    return {
      size: 4,
      bits: lead & 0x07,
      low: lead === 0xf0 ? 0x90 : LATE.low,
      high: lead === 0xf4 ? 0x8f : LATE.high,
    };
  }

  return { size: 0, bits: 0, ...LATE };
}

function decodeBrokenBytes(bytes: string) {
  const parts: string[] = [];
  let index = 0;

  while (index < bytes.length) {
    const lead = bytes.charCodeAt(index);

    if (lead < 0x80) {
      parts.push(bytes.charAt(index));
      index += 1;
      continue;
    }

    const { size, bits, low, high } = parseLead(lead);
    let point = bits;
    let step = 1;

    while (step < size) {
      const next = bytes.charCodeAt(index + step);
      const inLimits = step === 1 ? next >= low && next <= high : (next & 0xc0) === 0x80;

      if (!inLimits) break;
      point = (point << 6) | (next & 0x3f);
      step += 1;
    }

    parts.push(String.fromCodePoint(step === size ? point : REPLACEMENT));
    index += step;
  }

  return parts.join("");
}

// In Qt 5.15, `replace` with a function copies the full text for each match, so a text with many accents stops the Player for some seconds. `escape` and `decodeURIComponent` decode UTF-8 inside the engine.
/** Decode UTF-8 bytes that `convertBytesToLetters` made into a string. The result is null when the bytes are not UTF-8. */
export function decodeUtf8Letters(bytes: string) {
  if (!/[\u0080-\u00FF]/.test(bytes)) return bytes;

  try {
    return decodeURIComponent(escape(bytes));
  } catch {
    return null;
  }
}

const BYTES_PER_CALL = 4096;

/** Make a string with one letter for each byte. */
export function convertBytesToLetters(bytes: Uint8Array) {
  let letters = "";

  for (let index = 0; index < bytes.length; index += BYTES_PER_CALL) {
    // In Qt 5.15, a spread of a typed array makes one object for each byte. An answer of 150 KB then stops the Player for 10 seconds.
    const codes: number[] = Array.prototype.slice.call(bytes, index, index + BYTES_PER_CALL);

    letters += String.fromCharCode.apply(null, codes);
  }

  return letters;
}

const BYTE_ORDER_MARK = 0xfeff;

// This decoder reads complete texts. It ignores the `stream` option.
export class HostTextDecoder {
  readonly encoding = "utf-8";

  decode(input?: ArrayBuffer | ArrayBufferView, _options?: { readonly stream?: boolean }) {
    if (input === undefined) return "";

    const bytes = convertBytesToLetters(
      ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input),
    );

    const decoded = decodeUtf8Letters(bytes) ?? decodeBrokenBytes(bytes);

    return decoded.charCodeAt(0) === BYTE_ORDER_MARK ? decoded.slice(1) : decoded;
  }
}

const BASE64_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBase64(text: string) {
  let output = "";

  for (let index = 0; index < text.length; index += 3) {
    const codes = [0, 1, 2].map((step) => text.charCodeAt(index + step));

    if (codes.some((code) => code > 255))
      throw new TypeError("The text has a letter above Latin-1.");
    const [first = 0, second = 0, third = 0] = codes.map((code) => (Number.isNaN(code) ? 0 : code));
    const group = (first << 16) | (second << 8) | third;
    const length = Math.min(3, text.length - index);

    for (let letter = 0; letter < 4; letter += 1) {
      output += letter <= length ? (BASE64_LETTERS[(group >> (18 - 6 * letter)) & 63] ?? "") : "=";
    }
  }

  return output;
}

export function decodeBase64(encoded: string) {
  const clean = encoded.replace(/[\t\n\f\r ]/g, "").replace(/={1,2}$/, "");

  if (clean.length % 4 === 1 || /[^+/\dA-Za-z]/.test(clean)) {
    throw new TypeError("The text is not base64.");
  }

  let output = "";

  for (let index = 0; index < clean.length; index += 4) {
    const values = [0, 1, 2, 3].map((step) => BASE64_LETTERS.indexOf(clean[index + step] ?? "A"));
    const group = values.reduce((sum, value) => (sum << 6) | Math.max(value, 0), 0);
    const length = Math.min(4, clean.length - index) - 1;

    for (let byte = 0; byte < length; byte += 1) {
      output += String.fromCharCode((group >> (16 - 8 * byte)) & 255);
    }
  }

  return output;
}
