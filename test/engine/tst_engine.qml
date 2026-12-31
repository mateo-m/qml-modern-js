import QtQuick 2.15
import QtTest 1.15
import "checks" as Checks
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
