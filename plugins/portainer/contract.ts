// The Portainer endpoint kind (`rcarmo.portainer.endpoint`): one Portainer server, its address and connection health, and
// the workflows each tick gives. The API key goes in through `configure` and never comes back out of the server facet.

import {
	admin,
	bool,
	described,
	editor,
	type IdOf,
	int,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PluginError,
	participant,
	type Static,
	str,
	union,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { portainerPlugin } from "./plugin.ts";
import { WorkflowNameSchema } from "./workflows.ts";

export { messages } from "./messages.ts";

/** An endpoint's fleet page (`rcarmo.portainer.fleet`). */
export const FleetView = portainerPlugin.view("fleet");

const EndpointUrl = str({ min: 1, max: 2048 });

export const HealthSchema = obj({
	status: oneOf("unknown", "ok", "error"),
	version: union([str(), nul()]),
	environments: union([int({ min: 0 }), nul()]),
	message: union([str(), nul()]),
	checkedAt: union([str(), nul()]),
});

export type Health = Static<typeof HealthSchema>;

export const UNKNOWN_HEALTH: Health = {
	status: "unknown",
	version: null,
	environments: null,
	message: null,
	checkedAt: null,
};

export const WorkflowCall = obj({ workflow: WorkflowNameSchema, params: map(unknown()) });
export const WorkflowAnswer = obj({ result: unknown() });

/** What a raw request takes. */
export const REQUEST_FIELDS = {
	method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE"),
	path: described(
		str({ min: 5, max: 2048 }),
		"A path under /api/, such as /api/endpoints/1/docker/containers/json, without its query.",
	),
	query: opt(described(map(str({ max: 4096 })), "The query's values by name, as text.")),
	body: opt(described(unknown(), "The body, sent as JSON.")),
};

export const RequestCall = obj(REQUEST_FIELDS);

export type RequestCall = Static<typeof RequestCall>;

export const RequestAnswer = obj({ status: int(), body: unknown() });

export const EndpointInput = obj({ url: EndpointUrl, allowInsecureTls: opt(bool()) });
export type EndpointInput = Static<typeof EndpointInput>;

export const EndpointKind = portainerPlugin.thing("endpoint", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { url: str(), allowInsecureTls: bool(), hasKey: bool(), health: HealthSchema },
	methods: {
		/** Tests the address and the key now, and keeps the outcome as `health`. */
		check: method(obj({}), HealthSchema),
		/** Runs a workflow of the `read` tick. */
		look: method(WorkflowCall, WorkflowAnswer),
		/** Runs a workflow of the `inspect` tick: logs, Compose files and configuration. */
		examine: method(WorkflowCall, WorkflowAnswer),
		/** Runs a workflow of the `operate` tick: whatever changes the fleet. */
		run: method(WorkflowCall, WorkflowAnswer),
		/** Sends one raw Portainer API request with the endpoint's key. */
		send: method(RequestCall, RequestAnswer),
		/**
		 * Changes the address and, with `key`, the API key. A saved key never follows to another address, nor to weaker TLS
		 * checks: either change without a new `key` forgets it.
		 */
		configure: method(
			obj({ url: EndpointUrl, allowInsecureTls: bool(), key: opt(str({ min: 1, max: 4096 })) }),
			HealthSchema,
		),
		/** Forgets the API key. */
		clearKey: method(),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["url", "allowInsecureTls", "hasKey", "health", "check", "look"],
			atLeast: viewer,
		},
		inspect: { label: messages.message("tickInspect"), gives: ["read", "examine"], atLeast: participant },
		operate: { label: messages.message("tickOperate"), gives: ["inspect", "run"], atLeast: editor },
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "configure", "clearKey"],
			atLeast: editor,
		},
		request: { label: messages.message("tickRequest"), gives: ["operate", "send"], atLeast: admin },
	},
	input: EndpointInput,
});

export type EndpointId = IdOf<typeof EndpointKind>;
export const EndpointId = str<EndpointId>();

/** A refusal whose words are for the person or agent who caused it. */
export function portainerError(message: string): PluginError {
	return new PluginError(portainerPlugin.id("failed"), message);
}

/**
 * Normalises a Portainer address: a bare host becomes `https://<host>:9443`, a trailing slash or `/api` goes, and
 * credentials, queries and other schemes are refused.
 */
export function normaliseUrl(input: string): string {
	const text = input.trim();
	const bare = !/^[a-z][a-z0-9+.-]*:\/\//i.test(text);
	let url: URL;
	try {
		url = new URL(bare ? `https://${text}` : text);
	} catch {
		throw portainerError("Enter Portainer's address, such as https://portainer.example:9443.");
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw portainerError("Portainer's address must start with https:// or http://.");
	}
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
		throw portainerError("Portainer's address can't carry a user name, a password, a query or a fragment.");
	}
	if (bare && url.port === "" && !/:443(\/|$)/.test(text)) url.port = "9443";
	const path = url.pathname.replace(/\/+$/, "").replace(/\/api$/, "");
	return `${url.origin}${path}`;
}
