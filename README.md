# qml-modern-js

Modern TypeScript and npm packages in QML apps for Qt 5.15.

QML runs JavaScript in the engine of Qt 5.15, which knows about ES2016 and has several faults. qml-modern-js compiles your TypeScript into one `.mjs` file that this engine can run, and adds what the engine does not have.

- **Current syntax.** Private fields, `async` code, optional chaining and more.
- **npm packages.** The build puts them in the same file.
- **Missing parts included.** `URL`, `Intl`, `TextDecoder`, timers and requests.
- **Zod that is fast enough.** The build changes the parts of Zod that are slow in this engine.
- **Tested in the real engine.** The tests run the output in Qt 5.15.

```ts
import { buildForQml } from "qml-modern-js";

await buildForQml({ entry: "core.ts", outfile: "app/core.mjs" });
```

## Documentation

Start with [Getting started](https://github.com/mateo-m/qml-modern-js/wiki/Getting-started), which has a full app. The rest is in the [wiki](https://github.com/mateo-m/qml-modern-js/wiki): [the build](https://github.com/mateo-m/qml-modern-js/wiki/The-build), [the runtime](https://github.com/mateo-m/qml-modern-js/wiki/Runtime), [the JavaScript engine](https://github.com/mateo-m/qml-modern-js/wiki/JavaScript-engine), and [the limits](https://github.com/mateo-m/qml-modern-js/wiki/Limits).

## License

[MIT](LICENSE)
