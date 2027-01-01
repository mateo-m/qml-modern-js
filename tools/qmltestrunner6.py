"""qmltestrunner for a computer that has the PySide6 wheel but no Qt 6 tools."""

import os
import sys

from PySide6.QtCore import QObject
from PySide6.QtQuickTest import QUICK_TEST_MAIN_WITH_SETUP

# Without this line, Qt on Windows sends the results to the debugger when the output is not a console.
os.environ.setdefault("QT_ASSUME_STDERR_HAS_CONSOLE", "1")

sys.exit(QUICK_TEST_MAIN_WITH_SETUP("qml", QObject, ["qml", *sys.argv[1:]]))
