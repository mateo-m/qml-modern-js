import { fireHostTimer, installHostLanguage, installHostTimers } from "qml-modern-js/runtime";
import * as z from "zod";

type HostMessage =
  | { readonly kind: "timer"; readonly handle: number }
  | { readonly kind: "readBooks"; readonly url: string };

type CoreMessage =
  | { readonly kind: "startTimer"; readonly handle: number; readonly delayMs: number }
  | { readonly kind: "stopTimer"; readonly handle: number }
  | { readonly kind: "books"; readonly lines: readonly string[] }
  | { readonly kind: "failure"; readonly reason: string };

type SendXhr = (xhr: XMLHttpRequest) => void;

type Host = {
  readonly language: string;
  readonly post: (message: CoreMessage) => void;
  readonly sendXhr: SendXhr;
};

const booksSchema = z.object({
  books: z.array(z.object({ title: z.string().min(1), language: z.string().default("en") })),
});

/** Read a text from a server. `send` must be a call in a QML file, because Qt 5.15 sends nothing for a module on the screen thread. */
const readText = (url: string, send: SendXhr) =>
  new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    // `XMLHttpRequest` of QML has no `timeout`.
    const timer = setTimeout(() => {
      xhr.onreadystatechange = null;
      reject(new Error("The server did not answer."));
    }, 5000);

    xhr.open("GET", url);
    xhr.onreadystatechange = () => {
      if (xhr.readyState !== 4) return;
      clearTimeout(timer);
      if (xhr.status === 200) resolve(xhr.responseText);
      else reject(new Error(`The server answered with the status ${xhr.status}.`));
    };
    send(xhr);
  });

class Library {
  readonly #sendXhr: SendXhr;
  readonly #names = new Intl.DisplayNames(["en"], { type: "language" });

  constructor(sendXhr: SendXhr) {
    this.#sendXhr = sendXhr;
  }

  async readLines(url: string) {
    const { books } = booksSchema.parse(JSON.parse(await readText(url, this.#sendXhr)));

    return books.map(({ title, language }) => `${title} (${this.#names.of(language)})`);
  }
}

/** Start the core. The result is the function that reads the messages of the QML side. */
export const createCore = ({ language, post, sendXhr }: Host) => {
  installHostTimers({
    start: (handle, delayMs) => post({ kind: "startTimer", handle, delayMs }),
    stop: (handle) => post({ kind: "stopTimer", handle }),
  });
  installHostLanguage(language);

  const library = new Library(sendXhr);

  return async (message: HostMessage) => {
    if (message.kind === "timer") {
      fireHostTimer(message.handle);

      return;
    }

    try {
      post({ kind: "books", lines: await library.readLines(message.url) });
    } catch (error) {
      post({ kind: "failure", reason: String(error) });
    }
  };
};
