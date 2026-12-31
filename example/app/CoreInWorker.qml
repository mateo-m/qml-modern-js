import QtQuick 2.15

WorkerScript {
    id: worker

    signal posted(var message)

    function post(message) { worker.sendMessage(message); }

    source: "core-worker.mjs"
    onMessage: worker.posted(messageObject)
}
