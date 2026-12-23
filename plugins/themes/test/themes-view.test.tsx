import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { Theme as ChromeTheme } from "@earendil-works/pi-roam/v1/web/chrome";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { PalettePreference, TintPreference } from "../contract.ts";
import themesWeb from "../web.tsx";

const pi = ids.workspace("pi");

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

let page: PageStandIns;

beforeEach(async () => {
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
			},
			preferences: [
				[PalettePreference, "default"],
				[TintPreference, ""],
				[ChromeTheme, "system"],
			],
			builtIns: ["things", "chrome", "commands", "preferences"],
			facets: [{ name: "rcarmo.themes", facet: themesWeb }],
			address: "/?modal=pi.chrome.me/themes",
		},
		context,
	);
	page.render(<Root />);
});

afterEach(async () => {
	await page.close(context);
	delete document.documentElement.dataset.piTheme;
	delete document.documentElement.dataset.piTint;
	delete document.documentElement.dataset.colorScheme;
});

it("renders the Themes swatch gallery, switches palettes live, and supports Default accent tinting", async () => {
	await waitFor(() => assert.ok(document.querySelector("[data-themes-gallery]") !== null, "renders Themes gallery"));
	assert.ok(document.querySelector("[data-themes-icon]") !== null, "renders the Pi Mosaic & Wire ThemesIcon");
	assert.equal(document.querySelectorAll("[data-theme-card]").length, 56, "renders all 56 theme cards");

	const draculaCard = document.querySelector<HTMLButtonElement>('[data-theme-card="dracula"]');
	assert.ok(draculaCard !== null);
	await page.user.click(draculaCard);

	await waitFor(() => {
		assert.equal(document.documentElement.dataset.piTheme, "dracula");
		assert.equal(document.documentElement.dataset.colorScheme, "dark");
		assert.equal(document.documentElement.style.getPropertyValue("--semantic-color-background-canvas"), "#282a36");
	});

	// Clicking a Default tint swatch returns to Default and applies the custom accent tint.
	const emeraldSwatch = document.querySelector<HTMLButtonElement>('[data-themes-tint-swatch="#469b6e"]');
	assert.ok(emeraldSwatch !== null);
	await page.user.click(emeraldSwatch);

	await waitFor(() => {
		assert.equal(document.documentElement.dataset.piTheme, undefined);
		assert.equal(document.documentElement.dataset.piTint, "#469b6e");
		assert.equal(
			document.documentElement.style.getPropertyValue("--semantic-color-background-fill-selected"),
			"#469b6e",
		);
	});

	assert.deepEqual(page.errors, []);
});
