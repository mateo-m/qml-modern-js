import { createCore } from "./core.mjs";

const receive = createCore({
  language: "en",
  post: (message) => WorkerScript.sendMessage(message),
  sendXhr: (xhr, body) => xhr.send(body),
});

WorkerScript.onMessage = (message) => receive(message);
