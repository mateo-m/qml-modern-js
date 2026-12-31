import {
  fireHostTimer,
  installHostLanguage,
  installHostTimers,
  sendRequest,
} from "qml-modern-js/runtime";
import type { SendXhr } from "qml-modern-js/runtime";
import * as z from "zod";

type HostMessage =
  | { readonly kind: "timer"; readonly handle: number }
  | { readonly kind: "readBooks"; readonly url: string };

type CoreMessage =
  | { readonly kind: "startTimer"; readonly handle: number; readonly delayMs: number }
  | { readonly kind: "stopTimer"; readonly handle: number }
  | { readonly kind: "books"; readonly lines: readonly string[] }
  | { readonly kind: "failure"; readonly reason: string };

type Host = {
  readonly language: string;
  readonly post: (message: CoreMessage) => void;
  readonly sendXhr: SendXhr;
};

const booksSchema = z.object({
  books: z.array(z.object({ title: z.string().min(1), language: z.string().default("en") })),
});

class Library {
  readonly #sendXhr: SendXhr;
  readonly #names = new Intl.DisplayNames(["en"], { type: "language" });

  constructor(sendXhr: SendXhr) {
    this.#sendXhr = sendXhr;
  }

  async readLines(url: string) {
    const answer = await sendRequest(this.#sendXhr, {
      method: "GET",
      url,
      headers: [["Accept", "application/json"]],
      answer: "text",
      limitMs: 5000,
    });

    if (answer?.status !== 200) throw new Error("The server did not answer.");
    const { books } = booksSchema.parse(JSON.parse(answer.responseText));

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
