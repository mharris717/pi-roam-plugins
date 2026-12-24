// noVNC ships no types: the parts of its viewer the remote display uses. Its CommonJS build is what the page's bundle
// takes (`display-view.tsx`).

declare module "@novnc/novnc/lib/rfb.js" {
	/** A viewer drawn into `target`, over a socket opened elsewhere. */
	export default class RFB extends EventTarget {
		constructor(target: HTMLElement, channel: WebSocket, options?: { readonly shared?: boolean });
		/** Whether its keys and pointer stay here. */
		viewOnly: boolean;
		/** Whether the display is scaled to fit its element. */
		scaleViewport: boolean;
		/** Whether a dot shows where the display draws no cursor. */
		showDotCursor: boolean;
		background: string;
		focus(options?: FocusOptions): void;
		blur(): void;
		disconnect(): void;
		sendCtrlAltDel(): void;
		/** Presses key `keysym` (down and up without `down`). */
		sendKey(keysym: number, code: string | null, down?: boolean): void;
		/** Gives the display `text` as its clipboard. */
		clipboardPasteFrom(text: string): void;
	}
}
