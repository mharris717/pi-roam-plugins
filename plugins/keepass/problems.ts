// The plugin's own refusals.

import { type MessageData, PluginError } from "@earendil-works/pi-roam/v1";
import { keepassPlugin } from "./plugin.ts";

/** A refusal with a code of this plugin's, English for logs and agents and `message` for people. */
export function refusal(code: string, text: string, message: MessageData): PluginError {
	return new PluginError(keepassPlugin.id(code), `keepass: ${text}`, { message });
}
