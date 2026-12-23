// The sample counter kind (`rcarmo.sample.counter`): a shared number in a workspace or session.
import { editor, int, method, participant, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { samplePlugin } from "./plugin.ts";

/** A counter's view (`rcarmo.sample.counter`). */
export const CounterView = samplePlugin.view("counter");

/** A counter thing: its count state and increment method. */
export const CounterKind = samplePlugin.thing("counter", {
	version: 1,
	make: { atLeast: editor },
	state: { count: int() },
	methods: {
		/** Adds one to the count. */
		increment: method(),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["count"], atLeast: viewer },
		write: { label: messages.message("tickWrite"), gives: ["read", "increment"], atLeast: participant },
	},
});
