import {
  fireHostTimer,
  installHostTimers,
  readFilePart,
  readFileSize,
  sendRequest,
} from "qml-modern-js/runtime";
import type { SendXhr } from "qml-modern-js/runtime";

import { checks } from "./checks.ts";

type Host = {
  readonly post: (message: object) => void;
  readonly sendXhr: SendXhr;
};

type HostMessage =
  | { readonly kind: "timer"; readonly handle: number }
  | { readonly kind: "check"; readonly name: string }
  | { readonly kind: "request"; readonly address: string };

async function readRequests(sendXhr: SendXhr, address: string) {
  const readAnswer = async (path: string, limitMs?: number) => {
    const answer = await sendRequest(sendXhr, {
      method: "POST",
      url: `${address}${path}`,
      headers: [["X-Test", "one"]],
      body: "é",
      answer: "text",
      ...(limitMs === undefined ? {} : { limitMs }),
    });

    return answer && [answer.status, answer.responseText];
  };

  const url = `${address}/file`;
  const part = await readFilePart(sendXhr, { url, from: 2, size: 4, limitMs: 5000 });

  return {
    echo: await readAnswer("/echo"),
    missing: await readAnswer("/none"),
    slow: await readAnswer("/slow", 50),
    size: await readFileSize(sendXhr, url),
    part: part && [part.isFull, new TextDecoder().decode(new Uint8Array(part.bytes))],
  };
}

export const createCore = ({ post, sendXhr }: Host) => {
  installHostTimers({
    start: (handle, delayMs) => post({ kind: "startTimer", handle, delayMs }),
    stop: (handle) => post({ kind: "stopTimer", handle }),
  });

  return async (message: HostMessage) => {
    if (message.kind === "timer") {
      fireHostTimer(message.handle);

      return;
    }

    try {
      const value =
        message.kind === "check"
          ? await checks[message.name]?.()
          : await readRequests(sendXhr, message.address);

      post({ kind: "answer", json: JSON.stringify(value) });
    } catch (error) {
      post({ kind: "answer", json: JSON.stringify(`failed: ${String(error)}`) });
    }
  };
};
