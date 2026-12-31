import QtQuick 2.15

Item {
    id: core

    // A WorkerScript opens only files. In developer mode, a Player opens the app from an HTTP address, so the code then runs on the screen thread.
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
