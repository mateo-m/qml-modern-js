import QtQuick 2.15

Rectangle {
    id: page

    property string booksUrl: "https://example.org/books.json"
    property string failureText: "The books did not load."
    readonly property alias shownText: list.text

    width: 1280
    height: 720

    Text {
        id: list

        anchors.centerIn: parent
        font.pixelSize: 32
    }

    Core {
        onIsReadyChanged: if (isReady) post({ kind: "readBooks", url: page.booksUrl })
        onReceived: function(message) {
            list.text = message.kind === "books" ? message.lines.join("\n") : page.failureText;
        }
    }
}
