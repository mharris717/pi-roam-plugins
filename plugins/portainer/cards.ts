// The agent tools' lines in the transcript: what each call did, and the name it was given, in place of the tool's full
// name and its thing's id.

import { agentTool, type FacetSelf, type MessageData } from "@earendil-works/pi-roam/v1";
import { type CardCall, type Label, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { EndpointKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Each tool: its line's icon, its words, and the argument the line names after them. */
const CARDS: readonly (readonly [string, Label["kind"], MessageData, string | undefined])[] = [
	["endpoint-list", "read", messages.message("cardEndpointList"), undefined],
	["endpoint-resolve", "read", messages.message("cardEndpointResolve"), "environment"],
	["endpoint-inspect", "read", messages.message("cardEndpointInspect"), "environment"],
	["endpoint-ping", "read", messages.message("cardEndpointPing"), "environment"],
	["endpoint-docker-info", "read", messages.message("cardEndpointDockerInfo"), "environment"],
	["endpoint-docker-version", "read", messages.message("cardEndpointDockerVersion"), "environment"],
	["endpoint-system-df", "read", messages.message("cardEndpointSystemDf"), "environment"],
	["stack-list", "read", messages.message("cardStackList"), undefined],
	["stack-resolve", "read", messages.message("cardStackResolve"), "stack"],
	["stack-file", "read", messages.message("cardStackFile"), "stack"],
	["stack-create-standalone", "tool", messages.message("cardStackCreateStandalone"), "name"],
	["stack-update", "edit", messages.message("cardStackUpdate"), "stack"],
	["stack-pull-and-update", "tool", messages.message("cardStackPullAndUpdate"), "stack"],
	["stack-start", "tool", messages.message("cardStackStart"), "stack"],
	["stack-stop", "tool", messages.message("cardStackStop"), "stack"],
	["stack-delete", "tool", messages.message("cardStackDelete"), "stack"],
	["container-list", "read", messages.message("cardContainerList"), undefined],
	["container-resolve", "read", messages.message("cardContainerResolve"), "container"],
	["container-inspect", "read", messages.message("cardContainerInspect"), "container"],
	["container-compose", "read", messages.message("cardContainerCompose"), "container"],
	["container-mounts", "read", messages.message("cardContainerMounts"), "container"],
	["container-logs", "read", messages.message("cardContainerLogs"), "container"],
	["container-stats", "read", messages.message("cardContainerStats"), "container"],
	["container-start", "tool", messages.message("cardContainerStart"), "container"],
	["container-stop", "tool", messages.message("cardContainerStop"), "container"],
	["container-restart", "tool", messages.message("cardContainerRestart"), "container"],
	["container-exec", "command", messages.message("cardContainerExec"), "container"],
	["container-upgrade", "tool", messages.message("cardContainerUpgrade"), "container"],
	["container-delete", "tool", messages.message("cardContainerDelete"), "container"],
	["container-upgrade-many", "tool", messages.message("cardContainerUpgradeMany"), undefined],
	["image-list", "read", messages.message("cardImageList"), undefined],
	["image-inspect", "read", messages.message("cardImageInspect"), "image"],
	["image-pull", "tool", messages.message("cardImagePull"), "image"],
	["image-update-check", "read", messages.message("cardImageUpdateCheck"), "image"],
	["image-delete", "tool", messages.message("cardImageDelete"), "image"],
	["image-prune", "tool", messages.message("cardImagePrune"), undefined],
	["network-list", "read", messages.message("cardNetworkList"), undefined],
	["network-inspect", "read", messages.message("cardNetworkInspect"), "network"],
	["network-create", "tool", messages.message("cardNetworkCreate"), "name"],
	["network-delete", "tool", messages.message("cardNetworkDelete"), "network"],
	["volume-list", "read", messages.message("cardVolumeList"), undefined],
	["volume-inspect", "read", messages.message("cardVolumeInspect"), "volume"],
	["volume-create", "tool", messages.message("cardVolumeCreate"), "name"],
	["volume-delete", "tool", messages.message("cardVolumeDelete"), "volume"],
	["volume-prune", "tool", messages.message("cardVolumePrune"), undefined],
	["request", "tool", messages.message("cardRequest"), "path"],
];

/** Gives each agent tool its line. */
export function toolCards(self: FacetSelf): void {
	for (const [tool, kind, verb, key] of CARDS) {
		toolCard(self, agentTool(EndpointKind.name, tool), {
			describe: (call) => {
				const object = named(call, key);
				return object === undefined ? { kind, verb } : { kind, verb, object };
			},
		});
	}
}

/** What the call names, when it names one thing in its argument `key`. */
function named(call: CardCall, key: string | undefined): string | undefined {
	const value = key === undefined || call.args.kind !== "object" ? undefined : call.args.value[key];
	return typeof value === "string" || typeof value === "number" ? String(value) || undefined : undefined;
}
