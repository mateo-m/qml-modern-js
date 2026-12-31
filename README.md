# qml-modern-js

A compiler and a small runtime that let a QML app use modern TypeScript. QML runs JavaScript in the engine of Qt 5.15, which knows about ES2016 and has several faults. With this package, the app can use npm packages, private fields, `async` code, `URL`, `Intl`, and Zod.

The build gives one `.mjs` file that QML imports. [docs/engine.md](docs/engine.md) lists what the engine has, what the build converts, and what cannot work.

## Requirements

- [Bun](https://bun.sh) 1.4 or later, to build the app.
- An app for Qt 5.15 with QtQuick 2.15.
- Zod 4.4, only if the app uses Zod.

## Install

1. Download `qml-modern-js-0.1.0.tgz` from the release and commit it in your app, for example in `vendor/`.
2. Add it to `package.json`:

	```json
	{ "devDependencies": { "qml-modern-js": "file:vendor/qml-modern-js-0.1.0.tgz" } }
	```

3. Run `bun install`.

## Example

This app reads a list of books from a server and shows it. The same files are in `example/`, and the tests run them in Qt 5.15.

Two parts work together:

- The **core** is TypeScript. It holds the logic and exports `createCore`.
- The **QML side** draws the screen. It also gives the core its timers, because only a QML object can wait in Qt 5.15.

The QML side starts the core in a `WorkerScript`, so the logic does not stop the screen. A `WorkerScript` opens only files. When the app itself opens from an HTTP address, the same core runs on the screen thread. This happens with an update from the web, or in the developer mode of a Freebox Player.

### The core

`core.ts`:

```ts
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
```

### The build

`build.ts` writes `app/core.mjs`. Run it with `bun build.ts`.

```ts
import { buildForQml } from "qml-modern-js";

await buildForQml({
  entry: "core.ts",
  outfile: "app/core.mjs",
  zod: {},
});
```

### The QML side

The files below go into `app/`, next to `core.mjs`.

`main.qml` draws the screen:

```qml
import QtQuick 2.15

Rectangle {
    id: page

    property string booksUrl: "https://example.org/books.json"
    property string failureText: "The books did not load."
    readonly property alias shownText: list.text

    width: 1280
    height: 720

    Text {
        id: list

        anchors.centerIn: parent
        font.pixelSize: 32
    }

    Core {
        onIsReadyChanged: if (isReady) post({ kind: "readBooks", url: page.booksUrl })
        onReceived: list.text = message.kind === "books" ? message.lines.join("\n") : page.failureText
    }
}
```

`Core.qml` chooses the thread and holds the timers:

```qml
import QtQuick 2.15

Item {
    id: core

    // A WorkerScript opens only files. An app that opens from an HTTP address thus runs this code on the screen thread.
    property bool inWorker: /^(file|qrc):/.test(Qt.resolvedUrl("."))
    readonly property bool isReady: thread.status === Loader.Ready
    property var timers: ({})

    signal received(var message)

    function post(message) { thread.item.post(message); }

    function stopTimer(handle) {
        if (core.timers[handle] === undefined) return;
        core.timers[handle].destroy();
        delete core.timers[handle];
    }

    function take(message) {
        switch (message.kind) {
        case "startTimer":
            core.timers[message.handle] = timerParts.createObject(core, { handle: message.handle, interval: message.delayMs });
            break;
        case "stopTimer":
            core.stopTimer(message.handle);
            break;
        default:
            core.received(message);
        }
    }

    Component {
        id: timerParts

        Timer {
            property int handle

            running: true
            onTriggered: {
                core.stopTimer(handle);
                core.post({ kind: "timer", handle: handle });
            }
        }
    }

    Loader {
        id: thread

        source: core.inWorker ? "CoreInWorker.qml" : "CoreOnScreenThread.qml"
    }

    Connections {
        target: thread.item

        function onPosted(message) { core.take(message); }
    }
}
```

`CoreInWorker.qml` and `core-worker.mjs` run the core in a worker:

```qml
import QtQuick 2.15

WorkerScript {
    id: worker

    signal posted(var message)

    function post(message) { worker.sendMessage(message); }

    source: "core-worker.mjs"
    onMessage: worker.posted(messageObject)
}
```

```js
import { createCore } from "./core.mjs";

const receive = createCore({
  language: "en",
  post: (message) => WorkerScript.sendMessage(message),
  sendXhr: (xhr, body) => xhr.send(body),
});

WorkerScript.onMessage = (message) => receive(message);
```

`CoreOnScreenThread.qml` runs the core on the screen thread:

```qml
import QtQuick 2.15
import "core.mjs" as Code

QtObject {
    id: host

    signal posted(var message)

    // `xhr.send` must be in a QML file. On the screen thread, Qt 5.15 sends no request when a module calls it.
    property var receive: Code.createCore({
        language: Qt.locale().name.split("_")[0],
        post: function (message) { host.posted(message); },
        sendXhr: function (xhr, body) { xhr.send(body); }
    })

    function post(message) { host.receive(message); }
}
```

`qmldir` names the types. Without this file, Qt does not find them over HTTP.

```text
Core 1.0 Core.qml
CoreInWorker 1.0 CoreInWorker.qml
CoreOnScreenThread 1.0 CoreOnScreenThread.qml
```

On the screen thread, start the core before other QML code calls array methods. [docs/engine.md](docs/engine.md#array-calls-that-ran-before-the-core-loaded) gives the reason.

## Build API

### `buildForQml(options)`

Bundles the app, writes the bundle to `outfile`, and returns its code as a string.

| Option | Type | Effect |
| --- | --- | --- |
| `entry` | `string` | The TypeScript or JavaScript file that starts the app. The bundle has the same exports. |
| `outfile` | `string` | The `.mjs` file to write. |
| `zod` | `{ schemaFiles?: RegExp }` | Give this when the app uses Zod. See [Zod](#zod). |
| `plugins` | `Plugin[]` | More esbuild plugins. They run before the plugins of this package. |
| `alias` | `Record<string, string>` | The `alias` option of esbuild. |
| `define` | `Record<string, string>` | The `define` option of esbuild. A value here replaces a value of this package. |
| `bundle` | `BundleStep` | Replaces the first call of `build` from esbuild. A tool that builds again and again can keep an esbuild context here. |

The function throws in these cases:

- esbuild cannot build the app.
- The bundle has a BigInt literal, such as `1n`.
- The bundle has a RegExp with a lookbehind.
- The bundle has a call that is known to stop the engine, or it still has `process.env`.
- The app uses Zod and `zod` is missing, or this version of Zod has other code.

### Command line

```sh
bun x qml-modern-js core.ts app/core.mjs --zod
```

| Option | Effect |
| --- | --- |
| `--zod` | The app uses Zod. |
| `--schema-files <pattern>` | The same as `schemaFiles`. It implies `--zod`. |

For plugins, aliases, and defines, write a build script.

## Runtime API

Import these functions from `qml-modern-js/runtime` in the core. The build adds the runtime to the bundle, and the app and the build share one copy.

| Function | Effect |
| --- | --- |
| `installHostTimers({ start, stop })` | Gives the QML timers to the bundle. `start` gets a handle and a delay in milliseconds. `stop` gets a handle. Call this first, because `setTimeout` throws before it. |
| `fireHostTimer(handle)` | Runs the code that waits for this timer. Call it when the QML timer fires. |
| `installHostLanguage(language)` | Sets `navigator.language`, which is `en` before this call. |
| `sendRequest(sendXhr, ask)` | Sends one HTTP request. The answer is the finished `XMLHttpRequest`, or `null` when no answer came. |
| `readFileSize(sendXhr, url)` | Gives the size of a file, or `null` when the server does not send parts of files. |
| `readFilePart(sendXhr, ask)` | Reads a part of a file and measures the time that it takes. |
| `decodeUtf8Letters(letters)` | Decodes UTF-8 from a string that has one letter for each byte. The result is `null` when the bytes are not UTF-8. |
| `convertBytesToLetters(bytes)` | Makes such a string from a `Uint8Array`. |

`sendXhr` is a function that calls `xhr.send(body)`. On the screen thread it must be in a QML file, as in the example.

## Zod

With `zod`, the build changes the source of Zod, because Zod is slow in Qt 5.15 without these changes. The changes apply to Zod 4.4.0 to 4.4.3, and the tests run with 4.4.3. With another version, the build stops and names the part that changed.

The error messages of Zod are in English only, and `z.fromJSONSchema` is undefined. An app without Zod does not need to install it.

`schemaFiles` names the source files whose schemas are created at their first use. This makes the start of the app shorter when it has many schemas. esbuild tests the RegExp on the full path of each file, with the [syntax of Go](https://pkg.go.dev/regexp/syntax):

```ts
zod: { schemaFiles: /schemas\.ts$/ }
```

## Random numbers are not secure

`crypto.getRandomValues` uses `Math.random`, because Qt 5.15 has no secure source for JavaScript. The numbers can be guessed. Use them for an id, and never for a key, a token, or a password. A package that makes keys with this function works without an error and gives unsafe keys.

## Limits

- No BigInt, no lookbehind, and no `fetch`. See [docs/engine.md](docs/engine.md).
- `new RegExp(text, "u")` finds a match only at the start of its search. A literal such as `/a/u` works. See [docs/engine.md](docs/engine.md#regexp).
- `Intl` knows English only.
- This package was never tested on a Freebox Player, the device it was first written for. The engine tests passed in Qt 5.15.2 on Windows. CI is set up to run them in the Qt 5.15 of Ubuntu. Some notes in the source and in `docs/engine.md` come from an app that was measured on a Player, and they say so.

## Development

```sh
bun install
bun run typecheck
bun run test
bun run test:engine
```

`test:engine` packs the package, installs it in two temporary apps, builds them, and runs the bundles in Qt 5.15. It needs `qmltestrunner`:

- On Ubuntu, install the packages that `.github/actions/check/action.yml` lists.
- With Qt in another place, set `QT5_BIN` to the folder of its tools.
- Without these tools, set `QT5_PYTHON` to a Python that has the `PyQt5` package.

A tag `v<version>` makes a release.

## Licence

All rights reserved.
