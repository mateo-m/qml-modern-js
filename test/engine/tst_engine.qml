import QtQuick 2.15
import QtTest 1.15
import "checks" as Checks
import "vite-checks" as ViteChecks
import "expected.js" as Expected

Item {
    id: root

    width: 1280
    height: 720

    Component { id: checksCore; Checks.Core {} }

    Component { id: viteChecksCore; ViteChecks.Core {} }

    Component { id: page; Loader {} }

    SignalSpy { id: answers; signalName: "received" }

    TestCase {
        name: "Engine"
        when: windowShown

        function readAnswer(parts, inWorker, message) {
            var core = createTemporaryObject(parts, root, { inWorker: inWorker });

            tryCompare(core, "isReady", true);
            answers.target = core;
            answers.clear();
            core.post(message);
            answers.wait(10000);
            answers.target = null;

            return JSON.parse(answers.signalArguments[0][0].json);
        }

        function test_checks_data() {
            return [
                { tag: "esbuild, worker", parts: checksCore, inWorker: true },
                { tag: "esbuild, screen thread", parts: checksCore, inWorker: false },
                { tag: "Vite, worker", parts: viteChecksCore, inWorker: true },
                { tag: "Vite, screen thread", parts: viteChecksCore, inWorker: false }
            ];
        }

        function test_checks(bundle) {
            for (var name in Expected.values) {
                compare(
                    JSON.stringify(readAnswer(bundle.parts, bundle.inWorker, { kind: "check", name: name }), null, 1),
                    JSON.stringify(Expected.values[name], null, 1),
                    name
                );
            }
        }

        function test_zod_data() {
            return [
                { tag: "zod-4.5", hasCompile: true },
                { tag: "zod-4.5-jitless", hasCompile: true },
                { tag: "zod-4.4-jitless", hasCompile: false }
            ];
        }

        function readZod(name) {
            var code = 'import QtQml 2.15; import "' + name + '.mjs" as Zod; QtObject { property var read: Zod.readCheck }';

            return Qt.createQmlObject(code, root, Qt.resolvedUrl("zod.qml")).read;
        }

        function test_zod(version) {
            var read = readZod(version.tag);

            ["Zod reads a good value", "Zod names each problem"]
                .concat(version.hasCompile ? "a compiled Zod schema reads a list" : [])
                .forEach(function (name) { compare(read(name), JSON.stringify(Expected.values[name]), name); });
        }

        // The Wiki says that Zod 4.4 needs `jitless`. When this test fails, that line can go.
        function test_zod_4_4_needs_jitless() {
            compare(readZod("zod-4.4")("Zod reads a good value"), "SyntaxError");
        }

        function test_example_data() {
            // Over HTTP, as in the developer mode of a Player, the example runs on the screen thread.
            return [
                { tag: "from files", source: Qt.resolvedUrl("example/main.qml") },
                { tag: "over HTTP", source: Expected.address + "/example/main.qml" }
            ];
        }

        function test_example(from) {
            var loader = createTemporaryObject(page, root);

            loader.setSource(from.source, { booksUrl: Expected.address + "/books.json" });
            tryCompare(loader, "status", Loader.Ready);
            tryCompare(loader.item, "shownText", Expected.shownText);
        }

        function push(list, value) { list.push(value); return list.length; }

        // A new method on Array.prototype can break the call in `push` after a garbage collection.
        function test_array_calls_before_the_core() {
            compare(push([], 1), 1);
            var core = createTemporaryObject(checksCore, root, { inWorker: false });

            tryCompare(core, "isReady", true);

            for (var round = 0; round < 50; round++) {
                gc();
                compare(push([1], round), 2);
            }

            compare([].flatMap, undefined);
        }
    }
}
