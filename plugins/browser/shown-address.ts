// How a web address shows in the agent tools' lines.

/** `address` without what may sign in there: its user, query and fragment. None when it is no web address. */
export function shownAddress(address: string | undefined): string | undefined {
	if (address === undefined || !URL.canParse(address)) return undefined;
	const { protocol, origin, pathname } = new URL(address);
	return protocol === "http:" || protocol === "https:" ? `${origin}${pathname}` : undefined;
}
