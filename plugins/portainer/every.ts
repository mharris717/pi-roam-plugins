// Runs something now and again while the page is in sight.

import { useEffect, useEffectEvent } from "react";

/** Runs `act` at once and then every `ms` while `on` and the page is visible; `act` may change without starting over. */
export function useEvery(ms: number, act: () => void, on = true) {
	const run = useEffectEvent(act);
	useEffect(() => {
		if (!on) return;
		run();
		const again = () => {
			if (document.visibilityState === "visible") run();
		};
		const timer = setInterval(again, ms);
		document.addEventListener("visibilitychange", again);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", again);
		};
	}, [ms, on]);
}
