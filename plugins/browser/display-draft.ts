// A display's password before the display is made: a person's page stages it here for a handle, and the make takes it by
// that handle, so the password is no part of a make's input. In memory, bound to the person, dropped after a while.

import { randomBytes } from "node:crypto";
import {
	type Admission,
	type AdmitSelf,
	allow,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { DisplayKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { DisplayDraft } from "./own.ts";

/** How long a staged password waits for its make. */
const KEPT_MS = 15 * 60_000;

/** How many passwords one person may have waiting: past it, the oldest goes. */
const STAGED_MAX = 5;

type Entry = { readonly person: PersonId; readonly password: Buffer; readonly timer: ReturnType<typeof setTimeout> };

/** The staged passwords, by handle. */
export class Staging {
	readonly #entries = new Map<string, Entry>();

	/** Stages `password` for `person`; its handle. */
	put(person: PersonId, password: string): string {
		const own = [...this.#entries].filter(([, entry]) => entry.person === person);
		if (own.length >= STAGED_MAX) this.#drop(own[0]![0]);
		const handle = randomBytes(16).toString("hex");
		const timer = setTimeout(() => this.#drop(handle), KEPT_MS);
		timer.unref();
		this.#entries.set(handle, { person, password: Buffer.from(password, "utf8"), timer });
		return handle;
	}

	/** `person`'s password under `handle`, taken (the caller clears it); refused when it is gone or another's. */
	take(person: PersonId | undefined, handle: string): Buffer {
		const entry = this.#entries.get(handle);
		if (entry === undefined || entry.person !== person) {
			throw invalid("args", "browser: no such staged password", { message: messages.message("staleHandle") });
		}
		clearTimeout(entry.timer);
		this.#entries.delete(handle);
		return entry.password;
	}

	#drop(handle: string): void {
		const entry = this.#entries.get(handle);
		if (entry === undefined) return;
		clearTimeout(entry.timer);
		entry.password.fill(0);
		this.#entries.delete(handle);
	}
}

/** Serves `DisplayDraft` on `host`; answers the passwords staged through it. */
export function serveDisplayDraft(host: FacetHost<PiRoamPrincipal>): Staging {
	const staging = new Staging();
	host.serve(
		DisplayDraft,
		(_params, principal) => {
			// Admitted only for a person (`admitMaker`): the principal is one.
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			return { stagePassword: async ({ password }) => ({ handle: staging.put(person, password) }) };
		},
		{ admit: admitMaker },
	);
	return staging;
}

const MAKER: Admission<Record<never, never>> = allow({});
const NO_MAKER = deny("browser: may not make remote displays here", messages.message("noMake"));

/** `DisplayDraft`'s admission, live: a person who may make a remote display in `workspace`. */
function admitMaker(
	{ workspace }: { readonly workspace: WorkspaceId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<object>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "person") return constant(NO_MAKER);
	return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
		const makes = Object.hasOwn(answers, workspace) ? answers[workspace]?.makes : undefined;
		return makes?.includes(DisplayKind.name) === true ? MAKER : NO_MAKER;
	});
}
