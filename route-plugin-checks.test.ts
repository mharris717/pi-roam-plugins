import { describe, expect, test } from "bun:test";
import { selectPluginsForChangedFiles } from "./scripts/route-plugin-checks.ts";

describe("route-plugin-checks", () => {
	const slugs = ["alpha", "beta", "gamma"];

	test("routes single-plugin changes alongside catalog.json to that plugin only", () => {
		expect(selectPluginsForChangedFiles(["plugins/beta/server.ts", "catalog.json"], slugs)).toEqual(["beta"]);
	});

	test("routes shared script or root package changes to all plugins", () => {
		expect(selectPluginsForChangedFiles(["scripts/sync-catalog.ts", "plugins/alpha/web.tsx"], slugs)).toEqual(slugs);
	});
});
