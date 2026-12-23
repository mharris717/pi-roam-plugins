import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import { CATALOG_ICONS_CSP, CATALOG_ICONS_ORIGIN } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

it("builds cleanly as a Pi Roam server facet and declares the catalog icon CSP origin", async () => {
	const loaded = await pluginFacet(ROOT, "server", context, { root: REPO_ROOT });
	assert.equal(typeof loaded.facet.setup, "function");
	assert.deepEqual(CATALOG_ICONS_CSP["img-src"], [CATALOG_ICONS_ORIGIN]);
});
