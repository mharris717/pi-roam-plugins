# Changelog

## [0.1.0] - 2026-12-23

- Initial release of `rcarmo.browser` (`Browser`): managed Chromium browsers beside a session, with a live view, tabs, an address bar, and mouse, keyboard and touch input for people with the **Control** permission.
- Added agent tools (`rcarmo__browser__cdp__*`) to list, open and close tabs, navigate, inspect or search the accessibility tree, wait for text, read the console, take screenshots, click, hover, type, press keys and stop the browser. Each answer says what the page tried to ask or download.
- Added **Remote display** panes that show a VNC server's screen over an authenticated WebSocket, with a **Control** switch for the mouse and keyboard.
- Added `policy.restrict` checks on every address a browser or display connects to, and teardown of the browser and its profile when it, its session or Pi Roam stops. What Chromium asks for by itself, such as page loads ahead of time, is turned off, and WebRTC may only use the proxy, because they would get around the rules. For the same reason, service workers are bypassed while a rule names a path.
