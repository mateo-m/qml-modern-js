# The JavaScript engine of Qt 5.15

The engine is called V4. It is not the V8 of Chrome. It knows about ES2016, has no web APIs except `XMLHttpRequest`, and has faults that can stop an app.

The sources of the statements on this page:

- **Measured on a Player** marks a value from an app that ran on a real Freebox Player, a TV box with a slow processor. The numbers are lower on a computer.
- Two faults that stop the app, the `WeakMap` and the property that becomes a getter, were reproduced in Qt 5.15.19 on macOS and in Qt 5.15.8 on 32-bit Linux.
- `bun run test:engine` checks the converted forms. It passed in Qt 5.15.2 on Windows. CI is set up to run it in the Qt 5.15 of Ubuntu.
- This package itself was never tested on a Player.

## What each part of the language becomes

| TypeScript | In the bundle |
| --- | --- |
| Classes, `Promise`, generators, template strings, `**`, default values | Unchanged. V4 has them. |
| `async` functions, async generators, `for await` | Generators and promises. |
| `?.`, `??`, `??=`, `catch` without a name | ES2016 code. |
| Private fields, methods, and accessors, and `#name in value` | Ordinary properties with a unique name. |
| Class fields | Assignments in the constructor. |
| Arrow functions | Functions. In V4, an arrow function that reads `this` only inside an `if` or a `switch` gets `undefined`. |
| `for...of`, `for...in`, spread, and array patterns | Index loops. |
| Object spread | `Object.assign`. |
| Local names | Short names. V4 rejects a `const` with the name of the getter around it, as in `get shape() { const shape = 1; }`. |
| `Map` and `Set` | Classes of the runtime. |
| `WeakMap` and `WeakSet` | Classes of the runtime that keep the value on the key. |
| `Object.defineProperty` | A function of the runtime that avoids a fault. |
| RegExp with named groups, the `s` flag, the `u` flag, the `v` flag, or `\p{…}` | An older RegExp with the same matches. |

These conversions change some details:

- `Object.keys` and `JSON.stringify` show private fields.
- A loop over a generator or an iterator reads all its items before the first round, except when the loop calls a generator function by its name, as in `for (const item of createItems())`. So a loop with a `break` over an endless iterator never ends in the other cases.
- A default value of a parameter cannot read a name of an array pattern in the same function. The build stops with a message.

## Methods and globals that the build adds

The build adds a method only when the engine does not have it.

| Object | Added |
| --- | --- |
| `Object` | `fromEntries`, `hasOwn` |
| `Array.prototype` | `at`, `flat`, `flatMap`, `findLast`, `findLastIndex`, `toSorted`, `toSpliced`, `toReversed` |
| `String.prototype` | `at`, `replaceAll`, `matchAll`, `trimStart`, `trimEnd` |
| `Promise` | `allSettled`, `finally` |

QML does not accept a new global, so the build replaces each use of these names with an import:

| Name | What it can do |
| --- | --- |
| `URL` | Reads all addresses. You can set `search`, `hash`, `hostname`, and `searchParams`. The other parts are read-only. |
| `URLSearchParams` | Complete, except `sort`. |
| `TextEncoder`, `TextDecoder`, `atob`, `btoa` | UTF-8 only. |
| `Intl` | English only, whatever language you ask for: `DisplayNames` for languages and regions, `Collator`, `DateTimeFormat`, `NumberFormat`, `PluralRules`, `ListFormat`, and `Locale`, each with a few options. |
| `AbortController`, `AbortSignal` | With `abort`, `timeout`, and `any`. |
| `setTimeout`, `clearTimeout` | Need the timers of the QML side. There is no `setInterval`. |
| `crypto` | `getRandomValues` only, and it is not secure. |
| `structuredClone` | JSON data only. A `Date` becomes a string. |
| `performance` | `now` only. |
| `navigator` | `language` and `userAgent`. The user agent is an empty string. |
| `Headers`, `Response` | Enough for a library that gets its own `fetch` function. A body is a complete text. |
| `Request`, `Blob` | Empty classes, so that a library can test for them. |
| `globalThis` | The global object, with `crypto` and `navigator`. |
| `Error` | An `Error` whose `name` and `message` you can change. In V4 this change throws in a module. |
| `BigInt` | A function that gives a plain number. See below. |

## What cannot work

- **BigInt.** V4 has no such type. A literal such as `1n` stops the build. `BigInt(value)` gives a plain number, because some packages call it when they load. Arithmetic above 2^53 gives wrong results, without an error.
- **Lookbehind.** V4 cannot read `(?<=…)` and `(?<!…)`. The build stops and shows the RegExp.
- **Secure random numbers.** There is no secure source. `crypto.getRandomValues` uses `Math.random`, and its numbers can be guessed. Never use them for a key, a token, or a password.
- **`fetch` and streams.** `fetch` is undefined. Use `sendRequest` from `qml-modern-js/runtime`.
- **Dynamic code.** V4 reads the text of `new Function` as ES2016, and the build cannot convert it.
- **A `set` function on a property that already has a value.** `Object.defineProperty` throws, because V4 can stop the app. A `get` function runs once, and the property keeps its value.

## RegExp

The build converts each RegExp literal with the `u` flag to one without it. In Qt 5.15.2, a RegExp with this flag finds a match only at the start of its search, as with the `y` flag. For example, `/a/u.exec("ba")` gives `null`, and `"a b".replace(/ /gu, "_")` changes nothing.

The build cannot repair two faults:

- **The `u` flag in `new RegExp(text, "u")`.** The build sees only literals, so the fault above stays here. A pattern that starts with `^` works. For other patterns, leave out the flag. The app gets no error, so also look at the packages that you use.
- **Named groups in a replacement.** `match.groups` works, but `$<name>` in the second argument of `replace` does not, and a replace function gets no `groups`. Use `$1` or the position of the group.

## Array calls that ran before the core loaded

The runtime adds methods to `Array.prototype`. In Qt 5.15.2, an array call in a QML file, such as `list.push(value)`, can fail after that. It fails if that line already ran before the core loaded, and the engine then freed memory. The error is `TypeError: Type error`, and the same call on another line works. The fault can also stop the app.

This concerns only the screen thread, because a worker has its own engine. Start the core before other QML code calls array methods. To load it even earlier, import it in the first QML file:

```qml
import "core.mjs" as Code
```

This line makes the screen thread load the bundle, so use it only where the core runs on that thread.

## Requests

- On the screen thread, `XMLHttpRequest` sends nothing when a module calls `send`. A function in a QML file must call it. In a worker, a module can call it.
- `sendRequest` never calls `xhr.abort()`. When V4 cancels a request while an HTTP/2 connection opens, every later request to that host waits forever.
- `status` is `0` for every failure before an answer. JavaScript cannot see the reason.
- Qt follows a redirect by itself, and sends your headers to the new host too. Do not put a token in a header for a server that can redirect to another host.
- The full body is in memory before your code can check its size.

## Speed

Measured on a Player:

- A `for...of` loop over a short array takes 65 µs, and an index loop over it takes 0.8 µs. For this reason the build converts loops.
- One array spread took about 200 µs before the conversion.
- The spread of 150 KB of bytes took 10 seconds.
- The full URL parser takes 145 ms to load. A plain `http` or `https` address does not need it.
- A new property on an object that is in use as a prototype makes the engine read every object layout in the app. Zod adds 40 methods in this way, which took 50 ms for each class.

Also known, without a number from a Player:

- A `Map` or a `Set` of V4 compares a key with every key that it holds, so the build replaces both.
- `String.replace` with a function copies the full text at each match. Avoid it on a long text with many matches.
