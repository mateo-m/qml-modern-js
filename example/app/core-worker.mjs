import { createCore } from "./core.mjs";

const receive = createCore({
  language: "en",
  post: (message) => WorkerScript.sendMessage(message),
  sendXhr: (xhr) => xhr.send(),
});

WorkerScript.onMessage = (message) => receive(message);
