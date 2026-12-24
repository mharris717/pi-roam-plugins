// Tells the server that the person is looking at a session, so nothing is sent about what is in front of them. A part
// under every composer that draws nothing, which takes no room there: a session's composer is on the page while the
// session is (its header is not, in the coding app). It holds `Viewing` while the tab is visible and was used a moment
// ago (a session left open on a desk is not being looked at).

import { useHeld } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { Viewing } from "./own.ts";

/** How long after the last press, key or scroll the person still counts as looking. */
const IN_USE_MS = 2 * 60 * 1000;
const USES = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
const NOTHING = [] as const;

/** Whether the page is visible and in use. */
function useInUse(): boolean {
	const [inUse, setInUse] = useState(() => document.visibilityState === "visible");
	useEffect(() => {
		let idle: ReturnType<typeof setTimeout> | undefined;
		let last = 0;
		const rest = () => {
			const left = last + IN_USE_MS - Date.now();
			if (left > 0) idle = setTimeout(rest, left);
			else {
				idle = undefined;
				setInUse(false);
			}
		};
		const used = () => {
			if (document.visibilityState !== "visible") return;
			last = Date.now();
			if (idle !== undefined) return;
			idle = setTimeout(rest, IN_USE_MS);
			setInUse(true);
		};
		const shown = () => {
			if (document.visibilityState === "visible") return used();
			clearTimeout(idle);
			idle = undefined;
			setInUse(false);
		};
		shown();
		document.addEventListener("visibilitychange", shown);
		for (const use of USES) window.addEventListener(use, used, { passive: true, capture: true });
		return () => {
			clearTimeout(idle);
			document.removeEventListener("visibilitychange", shown);
			for (const use of USES) window.removeEventListener(use, used, { capture: true });
		};
	}, []);
	return inUse;
}

export function ViewingPart({ where: { session } }: ComposerButtonProps) {
	const inUse = useInUse();
	useHeld(Viewing, inUse && session !== undefined ? { session } : undefined, NOTHING);
	return null;
}
