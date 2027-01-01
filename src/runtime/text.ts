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
