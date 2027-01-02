import { fireHostTimer, installHostTimers } from "qml-modern-js/runtime";

import { checks } from "./checks.ts";

type Host = { readonly post: (message: object) => void };

type HostMessage =
  | { readonly kind: "timer"; readonly handle: number }
  | { readonly kind: "check"; readonly name: string };

export const createCore = ({ post }: Host) => {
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
      post({ kind: "answer", json: JSON.stringify(await checks[message.name]?.()) });
    } catch (error) {
      post({ kind: "answer", json: JSON.stringify(`failed: ${String(error)}`) });
    }
  };
};
