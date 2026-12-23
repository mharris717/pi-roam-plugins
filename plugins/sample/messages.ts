// Localized UI labels for `rcarmo.sample`.

import { samplePlugin } from "./plugin.ts";

export const messages = samplePlugin.messages({
	en: {
		kindTitle: "Sample Counter",
		view: "Count",
		tickRead: "Read",
		tickWrite: "Count",
		increment: "+1",
	},
	de: {
		kindTitle: "Beispielzähler",
		view: "Stand",
		tickRead: "Lesen",
		tickWrite: "Zählen",
		increment: "+1",
	},
});
