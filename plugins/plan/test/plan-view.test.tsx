import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { changed, NEW_PLAN, planOf, type StoredPlan } from "../changes.ts";
import { type Plan, type PlanChange, SessionPlan } from "../contract.ts";
import { PlanIcon } from "../icon.tsx";
import { PlanSidePane } from "../plan-pane.tsx";

const pi = ids.workspace("pi");
const session = ids.session("s1");

const PANE = <PlanSidePane conversation={"1" as ConversationKey} route={undefined as never} session={session} />;

let page: PageStandIns;
let stored: StoredPlan;
let plan: ReturnType<typeof standInValue<Plan>>;
let sent: PlanChange[];
let refusing: boolean;

/** The plan changed, by the pane, the agent or somebody else. */
function change(made: PlanChange, by: "agent" | "person" = "agent") {
	stored = changed(stored, made, { at: Date.now(), by });
	plan.set(planOf(stored));
}
const write = (markdown: string) => change({ kind: "write", markdown });

async function open({ markdown = "# Ship\n\nWhy.\n\n- [ ] a\n- [ ] b\n- [ ] c\n", edit = true } = {}) {
	stored = changed(NEW_PLAN, { kind: "write", markdown }, { at: Date.now(), by: "agent" });
	plan = standInValue<Plan>(planOf(stored));
	page = await pageStandIns(
		{
			tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root" },
			serve: [
				{
					serve: (host) => {
						host.serve(
							SessionPlan,
							(_params, _principal, _admitted, self) => ({
								plan: plan.watch(self),
								change: async (asked) => {
									sent.push(asked);
									if (refusing) throw invalid("args", "refused");
									change(asked, "person");
									return planOf(stored);
								},
							}),
							{ admit: () => constant(edit ? allow({ granted: ["edit"] }) : allow({})) },
						);
					},
				},
			],
			builtIns: ["things", "preferences"],
			facets: [{ name: "rcarmo.plan", facet: defineFacet(() => {}) }],
			address: "/",
		},
		context,
	);
	page.render(PANE);
	await waitFor(() => assert.ok(document.querySelector("[data-plan-pane]") !== null));
}

const texts = () =>
	[...document.querySelectorAll<HTMLElement>("[data-plan-step]")].map((row) => row.textContent?.trim());
const glyphs = () =>
	[...document.querySelectorAll("[data-plan-glyph]")].map((glyph) => glyph.getAttribute("data-plan-glyph"));
const button = (name: string) => page.screen.getByRole("button", { name });
const editor = () => page.screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Plan as Markdown" });

beforeEach(() => {
	sent = [];
	refusing = false;
});
afterEach(() => page.close(context));

it("takes a step through its three marks, and shows how far the plan is", async () => {
	await open();
	const bar = page.screen.getByRole("progressbar", { name: "Steps done" });
	assert.equal(bar.getAttribute("aria-valuenow"), "0");
	await page.user.click(button("a: Pending. Mark as In progress"));
	await page.user.click(await page.screen.findByRole("button", { name: "a: In progress. Mark as Completed" }));
	await page.screen.findByText("1 of 3 done · 33%");
	assert.equal(bar.getAttribute("aria-valuenow"), "33");
	await page.user.click(button("b: Pending. Mark as In progress"));
	await waitFor(() => assert.deepEqual(glyphs(), ["completed", "in_progress", "pending"]));
	// Another step's mark leaves the one in progress alone.
	await page.user.click(button("c: Pending. Mark as Completed"));
	await waitFor(() => assert.deepEqual(glyphs(), ["completed", "in_progress", "completed"]));
	await page.user.click(button("c: Completed. Mark as Pending"));
	await page.user.click(button("a: Completed. Mark as Pending"));
	await page.screen.findByText("0 of 3 done · 0%");
	assert.deepEqual(page.errors, []);
});

it("shows the plan's text as Markdown around its steps", async () => {
	await open({ markdown: "# Ship\n\nWhy `now`.\n\n- [ ] run `x`\n\nThen\n\n- [ ] b" });
	page.screen.getByRole("heading", { name: "Ship" });
	assert.equal(page.screen.getByText("now").tagName, "CODE");
	assert.deepEqual(texts(), ["run x", "b"]);
	page.screen.getByText("Then");
});

it("shows a step's notes as words, however far they are set in", async () => {
	await open({ markdown: "- [ ] a\n  - [ ] b\n\n      note of `b`\n      - more\n- [ ] c\n\nAfter" });
	assert.equal(page.screen.getByText("b", { selector: "code" }).closest("pre"), null);
	assert.equal(page.screen.getByText("more").tagName, "LI");
	page.screen.getByText("After");
	assert.deepEqual(texts(), ["a", "b", "c"]);
});

it("adds a step, and gives the words back when it was refused", async () => {
	await open();
	const field = page.screen.getByRole<HTMLInputElement>("textbox", { name: "Add a step" });
	await page.user.type(field, "d{Enter}");
	await waitFor(() => assert.deepEqual(texts(), ["a", "b", "c", "d"]));
	assert.equal(field.value, "");
	refusing = true;
	await page.user.type(field, "e{Enter}");
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]") !== null));
	assert.equal(field.value, "e");
});

it("saves the Markdown a person edits, from the revision they opened", async () => {
	await open({ markdown: "- [ ] a" });
	await page.user.click(button("Edit Markdown"));
	await page.user.type(editor(), "- [[x] b");
	await page.user.click(button("Save"));
	await waitFor(() => assert.deepEqual(texts(), ["a", "b"]));
	assert.deepEqual(sent, [{ kind: "write", markdown: "- [ ] a\n- [x] b", revision: 1 }]);
});

it("keeps a draft while the plan changes, and writes it over the plan only when told", async () => {
	await open({ markdown: "- [ ] a" });
	await page.user.click(button("Edit Markdown"));
	await page.user.type(editor(), "- [[ ] mine");
	write("- [x] a\n- [ ] theirs");
	await page.screen.findByText(/changed while you were editing/);
	assert.equal(editor().value, "- [ ] a\n- [ ] mine");
	assert.equal(page.screen.queryAllByRole("button", { name: "Save" }).length, 0);
	assert.equal(sent.length, 0);
	await page.user.click(button("Save mine anyway"));
	await waitFor(() => assert.deepEqual(texts(), ["a", "mine"]));

	refusing = true;
	await page.user.click(button("Edit Markdown"));
	await page.user.type(editor(), "- [[ ] mine");
	write("- [ ] latest");
	await page.user.click(await page.screen.findByRole("button", { name: "Save mine anyway" }));
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]") !== null));
	await page.user.click(button("Discard my draft"));
	assert.deepEqual(texts(), ["latest"]);
});

it("follows the plan in the editor until something is typed", async () => {
	await open({ markdown: "- [ ] a" });
	await page.user.click(button("Edit Markdown"));
	write("- [x] a");
	await waitFor(() => assert.equal(editor().value, "- [x] a\n"));
	assert.equal(page.screen.queryAllByText(/changed while you were editing/).length, 0);
	await page.user.type(editor(), "b{Backspace}");
	page.render(<span>elsewhere</span>);
	await page.screen.findByText("elsewhere");
	page.render(PANE);
	await waitFor(() => assert.deepEqual(texts(), ["a"]));
});

it("says when a draft is too long, and doesn't send it", async () => {
	await open({ markdown: "- [ ] a" });
	await page.user.click(button("Edit Markdown"));
	await page.user.click(editor());
	await page.user.paste("é".repeat(33_000));
	await page.screen.findByText("The plan is too long. It can hold up to 64 KB.");
	await page.user.click(button("Save"));
	assert.equal(sent.length, 0);
});

it("keeps a draft while the pane is away, and saves it with Ctrl+S", async () => {
	await open({ markdown: "- [ ] a" });
	await page.user.click(button("Edit Markdown"));
	await page.user.type(editor(), "- [[ ] mine");
	page.render(<span>elsewhere</span>);
	await page.screen.findByText("elsewhere");
	page.render(PANE);
	await waitFor(() => assert.equal(editor().value, "- [ ] a\n- [ ] mine"));
	await page.user.type(editor(), "{Control>}s{/Control}");
	await waitFor(() => assert.deepEqual(texts(), ["a", "mine"]));
	assert.equal(sent.length, 1);
});

it("says who changed the plan last, and puts the starter plan back once confirmed", async () => {
	await open();
	await page.screen.findByText(/^Updated by the agent, /);
	await page.user.click(button("a: Pending. Mark as In progress"));
	await page.screen.findByText(/^Edited, /);
	await page.user.click(button("Reset"));
	await page.screen.findByText("Reset this plan?");
	assert.equal(sent.length, 1);
	await page.user.click(document.querySelector<HTMLElement>("[data-things-confirm-go]")!);
	await waitFor(() => assert.equal(texts()[0], "Update this plan thoroughly with ongoing work"));
	assert.equal(page.screen.queryAllByRole("button", { name: "Reset" }).length, 0);
});

it("shows a reader the plan with nothing to press", async () => {
	await open({ edit: false });
	assert.deepEqual(texts(), ["a", "b", "c"]);
	assert.equal(page.screen.queryAllByRole("button").length, 0);
	assert.equal(page.screen.queryAllByRole("textbox").length, 0);
	assert.equal(page.screen.getAllByRole("img", { name: "Pending" }).length, 3);
});

it("has an icon that takes the text's color", async () => {
	await open();
	page.render(
		<span data-testid="icon">
			<PlanIcon />
		</span>,
	);
	const icon = await page.screen.findByTestId("icon");
	assert.match(icon.innerHTML, /^<svg.*currentColor/i);
});
