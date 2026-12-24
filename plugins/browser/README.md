# Browser

Runs managed Chromium browsers beside your sessions: agents open pages, read them, click and type, while you watch every step live and take the mouse and keyboard whenever you want. It also shows the screen of any VNC server as a **Remote display** pane. Make either from **New** in a workspace or beside a session.

## Browsers

- **Live view:** the shown tab streams into the page as it changes. With the **Control** permission you get tabs, an address bar and **Back**, **Forward**, **Reload** and **Stop browser**, and your clicks, scrolling, typing and pastes go to the page. On a phone, a tap clicks and a drag scrolls. With **Watch** you only see the picture. When a page shows a message, asks a question, or starts a download or upload, a note under the picture says what became of it.
- **Agent tools:** agents can list tabs, open, navigate, go back or forward, inspect, take a screenshot, click, hover, type, press keys, close tabs and stop the browser. **Inspect** returns the page's accessibility tree with a reference on each element that can be used, frames included, or only the parts that contain a given text. Agents can also wait for text to appear or go, and read the page's console, which helps when they check a site they are building. A page that does not answer within 20 seconds is given up, and the tab stays usable. The tools are `rcarmo__browser__cdp__*` in Code Mode and reach only browsers the session has access to.
- **Private by default:** each browser has a fresh profile of its own. Cookies and sign-ins last until it stops, then the profile is deleted. A profile left by a crash is deleted when the plugin next starts. It never touches your own browser.
- **Clean teardown:** a browser stops when you press **Stop browser**, when it or its session is archived or removed, when Pi Roam stops, and after 30 minutes without use. **Start browser** begins again at the home page.

A browser needs Chromium or Chrome on the machine Pi Roam runs on, and driving it needs **Use** of that machine, because pages open from there and can reach what that machine reaches. Set `PI_ROAM_CHROMIUM` to the program's path if it is not found. In a container that cannot run Chromium's sandbox, set `PI_ROAM_CHROMIUM_NO_SANDBOX=1`.

## Remote displays

Enter the **VNC host**, the **Port** (5900 unless you change it) and the **Password** if the server asks for one. Pi Roam signs in on the server and never sends the password to the page. You watch until you turn on **Control**, so moving the mouse across the screen changes nothing by accident. The **Keyboard** and **Send Ctrl+Alt+Del** buttons help on phones and with sign-in screens. Agents have no tools for remote displays.

Pi Roam supports servers that ask for no sign-in or for a VNC password. Servers that offer only other sign-ins, such as a user name with a password or VeNCrypt, are refused with a message.

VNC itself is not encrypted between Pi Roam and the display, so use it on a trusted network or through a tunnel.

## How it works

The page never talks to Chromium or the VNC server directly. Both are reached through the Pi Roam server over a WebSocket opened with a short-lived ticket, and the server checks the person's permission before it passes on any input. All of a browser's traffic goes through a proxy inside the plugin, which asks the device policy about each address before it connects.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  Page["`**Pi Roam page**
Live view and input`"]
  Agents["`**Session agents**
Browser tools`"]
  subgraph Server["Pi Roam server"]
    Control["`**Browser control**
Permission checks`"]
    Chromium["`**Chromium**
Own profile`"]
    Policy["`**Policy proxy**
Checks each address`"]
  end
  Web["Web pages"]
  Vnc["VNC server"]
  Page --> Control
  Agents --> Control
  Control --> Chromium
  Chromium --> Policy
  Policy --> Web
  Control --> Vnc
```

## Restrict addresses

An administrator can limit where browsers and displays connect, with an entry for their kind in the device policy's `pi.json`. A change applies at once, to browsers that already run too:

```json
{
  "kinds": {
    "rcarmo.browser.cdp": { "deny": [{ "url": "https://intranet.example.com/" }] }
  }
}
```

- A rule matches its address and everything below it on the same host.
- The rules cover pages, redirects, frames, images, scripts and requests a page makes. An `allow` list must therefore also name the hosts a page loads its files from.
- A rule for a whole host is enforced by the proxy, which every connection passes. On `https` the proxy sees only the host, so a rule with a path relies on Chromium handing each request to the plugin before it is sent. What Chromium asks for by itself is turned off: page loads ahead of time, browser reports, background downloads, and payment and sign-in providers (Payment Request and FedCM). WebRTC may only use the proxy.
- While a rule names a path, pages load as if their site had no service worker, because Chromium can fetch a denied page for one unseen. Offline pages and request mocking do not work during that time. Rules for whole hosts do not have this effect.
- An encrypted WebSocket (`wss`) is judged by host and port, not by path, so a page can still send a message to a denied path that way. Deny the whole host where that matters.
- Displays use the kind `rcarmo.browser.display` and the address `http://<host>:<port>/`.

## Limits

- Up to 8 browsers run at once, with 12 tabs each, at a fixed size of 1280 by 800.
- Downloads and file uploads are blocked, and a page's questions are answered with **Cancel**. A picture of a whole page shows up to 2000 pixels of its height at a time. Audio is not played, and text cannot be copied out of the live view. A select list inside a closed shadow root, which a page's scripts cannot reach, does not open in the live view.
- Chromium connects directly. A proxy that your network requires is not supported yet.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.browser
```
