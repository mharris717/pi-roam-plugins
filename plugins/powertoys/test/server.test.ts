import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { collectedByKey, BACKGROUND_CONTEXT as context, defineFacet } from "@earendil-works/pi-roam/v1";
import { readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { testPlugin } from "@earendil-works/pi-roam/v1/testing";
import {
	COMPOSER_HEIGHT_STORAGE_KEY,
	COMPOSER_MAX_HEIGHT_CAP,
	COMPOSER_MIN_HEIGHT_DESKTOP,
	COMPOSER_MIN_HEIGHT_MOBILE,
	ComposerResizePreference,
	clampComposerHeight,
	FocusTitlePreference,
	HideInvitePreference,
	readStoredComposerHeight,
	writeStoredComposerHeight,
} from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const preferencesStub = defineFacet((host) => {
	host.serve(Preferences, {
		compose: (entries, { report }) => collectedByKey(entries, ({ name }) => name, report),
	});
});

it("clamps manual composer heights to responsive desktop and mobile bounds and persists cleanly", () => {
	assert.equal(clampComposerHeight(10, { width: 1440, height: 1000 }), COMPOSER_MIN_HEIGHT_DESKTOP);
	assert.equal(clampComposerHeight(10, { width: 390, height: 844 }), COMPOSER_MIN_HEIGHT_MOBILE);
	assert.equal(clampComposerHeight(900, { width: 1440, height: 1200 }), COMPOSER_MAX_HEIGHT_CAP);
	assert.equal(clampComposerHeight(900, { width: 1280, height: 700 }), 350);
	assert.equal(clampComposerHeight(220, { width: 1280, height: 900 }), 220);

	const map = new Map<string, string>();
	const fakeStorage = {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
		removeItem: (k: string) => void map.delete(k),
	};
	assert.equal(readStoredComposerHeight(fakeStorage, { width: 1280, height: 900 }), null);
	writeStoredComposerHeight(240, fakeStorage);
	assert.equal(map.get(COMPOSER_HEIGHT_STORAGE_KEY), "240");
	assert.equal(readStoredComposerHeight(fakeStorage, { width: 1280, height: 900 }), 240);
	writeStoredComposerHeight(null, fakeStorage);
	assert.equal(readStoredComposerHeight(fakeStorage, { width: 1280, height: 900 }), null);
});

it("builds and loads the server facet, registering all three PowerToys preferences", async () => {
	const isolated = await mkdtemp(join(tmpdir(), "powertoys-isolated-"));
	await cp(ROOT, join(isolated, "powertoys"), { recursive: true });
	const tested = await testPlugin(
		join(isolated, "powertoys"),
		{ kind: "server", stubs: [{ name: "pi.preferences", facet: preferencesStub }] },
		context,
	);
	try {
		const declared = (await tested.host.registry(Preferences, context)).value;
		assert.equal(declared.get(ComposerResizePreference.name)?.value.default, true);
		assert.equal(declared.get(HideInvitePreference.name)?.value.default, true);
		assert.equal(declared.get(FocusTitlePreference.name)?.value.default, true);
		assert.equal(readPreferenceValue(ComposerResizePreference, { version: 1, value: false }), false);
		assert.equal(readPreferenceValue(HideInvitePreference, { version: 1, value: false }), false);
		assert.equal(readPreferenceValue(FocusTitlePreference, { version: 1, value: false }), false);
	} finally {
		await tested.close(context);
		await rm(isolated, { recursive: true, force: true });
	}
});
