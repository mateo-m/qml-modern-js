# qml-modern-js

Modern TypeScript and npm packages in QML apps, on Qt 5.15 and Qt 6.

QML has its own JavaScript engine. In Qt 5.15 it knows about ES2016 and has several faults, and Qt 6 still lacks much of the later language. qml-modern-js is a plugin for [esbuild](https://esbuild.github.io) and [Vite](https://vite.dev). It converts your bundle to one `.mjs` file that this engine can run, and adds what the engine does not have.

- **Current syntax.** Private fields, `async` code, optional chaining and more.
- **npm packages.** Your bundler puts them in the same file.
- **Missing parts included.** `URL`, `Intl`, `TextDecoder`, timers and more.
- **Standard polyfills.** `core-js-pure`, `@exodus/bytes` and `base-64`, and own code only where the engine needs it.
- **Tested in the real engine.** The tests run the output in Qt 5.15 and Qt 6.

```ts
import { build } from "esbuild";
import { qmlModernJs } from "qml-modern-js/esbuild";

await build({ entryPoints: ["core.ts"], outfile: "app/core.mjs", plugins: [qmlModernJs()] });
```

## Documentation

<!-- code: none -->

Start with [Getting started](https://github.com/mateo-m/qml-modern-js/wiki/Getting-started), which has a full app. The rest is in the [wiki](https://github.com/mateo-m/qml-modern-js/wiki): [the build](https://github.com/mateo-m/qml-modern-js/wiki/The-build), [the runtime](https://github.com/mateo-m/qml-modern-js/wiki/Runtime), [the JavaScript engine](https://github.com/mateo-m/qml-modern-js/wiki/JavaScript-engine), and [the limits](https://github.com/mateo-m/qml-modern-js/wiki/Limits).

## License

[MIT](LICENSE)
