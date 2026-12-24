// What an agent tool's line names: a stack, a container and so on by its name, never by its id.

import type { JsonObject, JsonValue } from "@earendil-works/pi-roam/v1";

/** The parameters that name what a workflow acts on, the one it is about first. */
const NAMED = ["stack", "container", "image", "network", "volume", "name", "environment"] as const;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `value` when it is a name: not a number, nor a whole or shortened id (`d377dabad37f`, `sha256:…`). */
export function shownName(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const name = value.replace(/@sha256:.*$/, "");
	return name === "" || /^\d+$/.test(name) || /^(sha256:)?(?=.*\d)[0-9a-f]{12,}$/i.test(name) || UUID.test(name)
		? undefined
		: name;
}

/** What a finished call of a workflow keeps for its line: the name it was given, or for an id the one it answered. */
export function subjectOf(params: JsonObject, result: JsonValue | undefined): { readonly shown: string | null } {
	const key = NAMED.find((name) => params[name] !== undefined);
	const given = key === undefined ? undefined : shownName(params[key]);
	if (given !== undefined || key === undefined || key === "environment") return { shown: given ?? null };
	const answer = typeof result === "object" && result !== null && !Array.isArray(result) ? (result as JsonObject) : {};
	return { shown: shownName(answer.deleted) ?? shownName(answer.name) ?? null };
}
