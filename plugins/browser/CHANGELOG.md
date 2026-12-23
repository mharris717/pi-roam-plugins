# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.browser` (`Browser`): managed Chromium browsers beside a session, with a live view, tabs, an address bar, and mouse, keyboard and touch input for people with the **Control** permission.
- Added agent tools to list, open and close tabs, navigate, inspect the accessibility tree, take screenshots, click, type, press keys and stop the browser.
- Added **Remote display** panes that show a VNC server's screen over an authenticated WebSocket, with a **Control** switch for the mouse and keyboard.
- Added `policy.restrict` checks on every address a browser or display connects to, and teardown of the browser and its profile when it, its session or Pi Roam stops.
