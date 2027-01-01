"""Load each bundle five times in a new engine. Print the best load time, and the best of each time that `run` gives."""

import json
import pathlib
import sys
import time

if sys.argv[1] == "5":
    from PyQt5.QtCore import QCoreApplication, qVersion
    from PyQt5.QtQml import QJSEngine
else:
    from PySide6.QtCore import QCoreApplication, qVersion
    from PySide6.QtQml import QJSEngine

app = QCoreApplication([])


def read(path):
    engine = QJSEngine()
    start = time.perf_counter()
    module = engine.importModule(path.as_posix())
    load = (time.perf_counter() - start) * 1000

    if module.isError() or module.isUndefined():
        return None, "The bundle does not load. " + (module.toString() if module.isError() else "")
    engine.globalObject().setProperty("bundle", module)
    result = engine.evaluate("JSON.stringify(bundle.run())")

    return (None, result.toString()) if result.isError() else ({"load": load, **json.loads(result.toString())}, None)


for file in sys.stdin.read().splitlines():
    path = pathlib.Path(file)
    best = {}

    for _ in range(5):
        times, error = read(path)

        if error is not None:
            best = {"error": error}
            break
        best = {name: min(value, best.get(name, value)) for name, value in times.items()}
    print(json.dumps({"file": file, "qt": qVersion(), "times": best}), flush=True)
