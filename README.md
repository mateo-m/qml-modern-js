# qml-modern-js

Modern TypeScript and npm packages in QML apps, on Qt 5.15 and Qt 6.

QML has its own JavaScript engine. In Qt 5.15 it knows about ES2016 and has several faults, and Qt 6 still lacks much of the later language. qml-modern-js compiles your TypeScript into one `.mjs` file that this engine can run, and adds what the engine does not have.

- **Current syntax.** Private fields, `async` code, optional chaining and more.
- **npm packages.** The build puts them in the same file.
- **Missing parts included.** `URL`, `Intl`, `TextDecoder`, timers and requests.
- **Standard polyfills.** `core-js-pure`, `js-base64` and `@ungap/structured-clone`, and own code only where the engine needs it.
- **Tested in the real engine.** The tests run the output in Qt 5.15 and Qt 6.

```ts
import { buildForQml } from "qml-modern-js";

await buildForQml({ entry: "core.ts", outfile: "app/core.mjs" });
```

## Documentation

<!-- code: none -->

Start with [Getting started](https://github.com/mateo-m/qml-modern-js/wiki/Getting-started), which has a full app. The rest is in the [wiki](https://github.com/mateo-m/qml-modern-js/wiki): [the build](https://github.com/mateo-m/qml-modern-js/wiki/The-build), [the runtime](https://github.com/mateo-m/qml-modern-js/wiki/Runtime), [the JavaScript engine](https://github.com/mateo-m/qml-modern-js/wiki/JavaScript-engine), and [the limits](https://github.com/mateo-m/qml-modern-js/wiki/Limits).

## License

[MIT](LICENSE)
