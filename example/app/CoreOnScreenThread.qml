import QtQuick 2.15
import "core.mjs" as Code

QtObject {
    id: host

    signal posted(var message)

    // `xhr.send` must be in a QML file. On the screen thread, Qt 5.15 sends no request when a module calls it.
    property var receive: Code.createCore({
        language: Qt.locale().name.split("_")[0],
        post: function (message) { host.posted(message); },
        sendXhr: function (xhr, body) { xhr.send(body); }
    })

    function post(message) { host.receive(message); }
}
