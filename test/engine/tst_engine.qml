import QtQuick 2.15
import QtTest 1.15
import "checks" as Checks
// The core adds methods to Array.prototype. In Qt 5.15, an array call that already ran before that can fail after a garbage collection. So the core must load before the other code of this file runs.
import "checks/core.mjs" as Code
import "expected.js" as Expected

Item {
    id: root

    width: 1280
    height: 720

    Component { id: checksCore; Checks.Core {} }

    Component { id: page; Loader {} }

    SignalSpy { id: answers; signalName: "received" }

    TestCase {
        name: "Engine"
        when: windowShown

        function init_data() {
            return [{ tag: "worker", inWorker: true }, { tag: "screen thread", inWorker: false }];
        }

        function readAnswer(inWorker, message) {
            var core = createTemporaryObject(checksCore, root, { inWorker: inWorker });

            tryCompare(core, "isReady", true);
            answers.target = core;
            answers.clear();
            core.post(message);
            answers.wait(10000);
            answers.target = null;

            return JSON.parse(answers.signalArguments[0][0].json);
        }

        function test_checks(thread) {
            for (var name in Expected.values) {
                compare(
                    JSON.stringify(readAnswer(thread.inWorker, { kind: "check", name: name }), null, 1),
                    JSON.stringify(Expected.values[name], null, 1),
                    name
                );
            }
        }

        function test_requests(thread) {
            compare(
                JSON.stringify(readAnswer(thread.inWorker, { kind: "request", address: Expected.address })),
                JSON.stringify(Expected.requests)
            );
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
    }
}
