import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { fireEvent, waitFor } from "@testing-library/dom";
import {
	COMPOSER_HEIGHT_STORAGE_KEY,
	ComposerResizePreference,
	FocusTitlePreference,
	formatFocusDocumentTitle,
	HideInvitePreference,
} from "../contract.ts";
import powertoysWeb from "../web.tsx";

const pi = ids.workspace("pi");

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

let page: PageStandIns;

beforeEach(async () => {
	localStorage.removeItem(COMPOSER_HEIGHT_STORAGE_KEY);
	delete document.documentElement.dataset.powertoysHideInvite;
	document.title = "Pi";
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
			},
			preferences: [
				[ComposerResizePreference, true],
				[HideInvitePreference, true],
				[FocusTitlePreference, true],
			],
			builtIns: [
				"things",
				"chrome",
				"commands",
				"preferences",
				"sessions",
				"transcript",
				"mentions",
				"layout",
				"coding",
			],
			facets: [{ name: "rcarmo.powertoys", facet: powertoysWeb }],
			address: "/?modal=pi.chrome.me/powertoys",
		},
		context,
	);
	page.render(<Root />);
});

afterEach(async () => {
	localStorage.removeItem(COMPOSER_HEIGHT_STORAGE_KEY);
	delete document.documentElement.dataset.powertoysHideInvite;
	document.title = "Pi";
	await page.close(context);
});

it("renders the PowerToys preference section checkboxes, updates document.title, resizes compose boxes, and tears down cleanly", async () => {
	await waitFor(() => {
		assert.ok(document.querySelector("[data-powertoys-settings]") !== null, "renders PowerToys preference section");
		assert.ok(document.querySelector("[data-powertoys-composer-handle]") !== null, "attaches thumb dragger");
		assert.equal(document.documentElement.dataset.powertoysHideInvite, "", "sets hide-invite root attribute");
		assert.ok(
			document.title.startsWith("PowerToys - "),
			`updates browser title with active modal section (got ${JSON.stringify(document.title)})`,
		);
	});
	assert.ok(
		document.querySelector('[role="dialog"] [data-powertoys-icon]') !== null,
		"renders PowertoysIcon on section tab",
	);
	assert.equal(
		document.querySelector("[data-powertoys-settings] [data-powertoys-icon]"),
		null,
		"omits plugin icon inside dialog content pane",
	);

	const field = document.querySelector<HTMLElement>("[data-composer-field]")!;
	const handle = field.querySelector<HTMLElement>("[data-powertoys-composer-handle]")!;

	// Drag upward by 120px from y=400 to y=280 -> 34 + 120 = 154px
	fireEvent.mouseDown(handle, { button: 0, clientY: 400 });
	fireEvent.mouseMove(document, { clientY: 280 });
	fireEvent.mouseUp(document);
	assert.equal(field.style.getPropertyValue("--powertoys-composer-height"), "154px");

	// Drag downward past minimum -> clamps cleanly to compact 34px single-line height
	fireEvent.mouseDown(handle, { button: 0, clientY: 280 });
	fireEvent.mouseMove(document, { clientY: 500 });
	fireEvent.mouseUp(document);
	assert.equal(field.style.getPropertyValue("--powertoys-composer-height"), "34px");

	const findCheck = (attr: string) =>
		document.querySelector<HTMLElement>(`[${attr}][role="checkbox"], [${attr}] [role="checkbox"]`);

	const resizeCheckbox = findCheck("data-powertoys-composer-resize-checkbox");
	const hideInviteCheckbox = findCheck("data-powertoys-hide-invite-checkbox");
	const focusTitleCheckbox = findCheck("data-powertoys-focus-title-checkbox");
	assert.ok(resizeCheckbox !== null && hideInviteCheckbox !== null && focusTitleCheckbox !== null);

	await page.user.click(resizeCheckbox);
	await page.user.click(hideInviteCheckbox);
	await page.user.click(focusTitleCheckbox);

	await waitFor(
		() => {
			assert.equal(
				document.querySelector("[data-powertoys-composer-handle]"),
				null,
				"handle removed when unchecked",
			);
			assert.equal(field.style.getPropertyValue("--powertoys-composer-height"), "", "custom property removed");
			assert.equal(document.documentElement.dataset.powertoysHideInvite, undefined, "hide-invite attribute removed");
			assert.ok(
				!document.title.startsWith("PowerToys - "),
				`restores host document.title (got ${JSON.stringify(document.title)})`,
			);
		},
		{ timeout: 3000 },
	);

	assert.deepEqual(page.errors, []);
});

it("formats contextual browser titles across sessions, focused panes, turn statuses, projects, and modals", () => {
	const container = document.createElement("div");
	container.innerHTML = `<div data-coding-session="s1"><div data-focused=""><span data-active=""><span data-pane-title="">Terminals</span></span></div></div>`;

	assert.equal(
		formatFocusDocumentTitle(container, { name: "Refactor auth", status: "idle" }, "Pi"),
		"Refactor auth - Terminals",
	);
	assert.equal(
		formatFocusDocumentTitle(container, { name: "Refactor auth", place: "Backend", status: "working" }, "Pi"),
		"⟳ Refactor auth - Terminals · Backend",
	);
	assert.equal(
		formatFocusDocumentTitle(container, { name: "Refactor auth", status: "needs-you" }, "Pi"),
		"● Refactor auth - Terminals",
	);

	const modal = document.createElement("div");
	modal.setAttribute("role", "dialog");
	modal.innerHTML = "<h2>Themes</h2>";
	container.append(modal);
	assert.equal(
		formatFocusDocumentTitle(container, { name: "Refactor auth", status: "idle" }, "Pi"),
		"Themes - Refactor auth - Terminals",
	);
});
