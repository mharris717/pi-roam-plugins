// The notes on a page over stand-ins: a Dream's states, what Read alone shows, refusals, recall, and the settings.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, NO_TIME, PluginError } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import {
	type ConfigPatch,
	type DreamConfig,
	type DreamResult,
	type DreamStatus,
	NotesKind,
	NotesView,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { dreamPlugin } from "../plugin.ts";
import dreamWeb from "../web.tsx";

const pi = ids.workspace("pi");
const notes = ids.thing("n1", NotesKind);
const AT = ids.epochMs(Date.UTC(2026, 0, 2, 3, 0));

const IDLE: DreamStatus = {
	index: { files: 12, chunks: 34, bytes: 2_048, skipped: 0, checkedAt: AT, error: null },
	running: null,
	last: null,
	lastDreamAt: NO_TIME,
	nextDreamAt: NO_TIME,
	undoAt: NO_TIME,
};
const DONE: DreamResult = {
	outcome: "done",
	cause: null,
	detail: "",
	trigger: "nightly",
	startedAt: AT,
	endedAt: AT,
	sessions: 3,
	waiting: 2,
	written: ["topics/db.md", "MEMORY.md"],
	pruned: ["topics/old.md"],
	refused: ["huge.md: it was not shown whole"],
	session: ids.session("s1"),
};

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let refusing: boolean;
let calls: string[];
let status: ReturnType<typeof standInValue<DreamStatus>>;
let config: ReturnType<typeof standInValue<DreamConfig>>;

beforeEach(async () => {
	refusing = false;
	calls = [];
	status = standInValue<DreamStatus>(IDLE);
	config = standInValue<DreamConfig>({ location: null, nightly: false, nightlyAt: 180, days: 7, model: null });
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: notes, kind: NotesKind.name, name: "Notes", ticks: ["read", "run", "edit"] }],
			},
			serve: [
				standIn(NotesKind, ({ self }) => ({
					config: () => config.watch(self),
					status: () => status.watch(self),
					map: () => standInValue("").watch(self),
					query: async ({ query }) => {
						calls.push(`query ${query}`);
						const text = "Run `make rollback`.\n<b>raw</b>";
						return {
							results:
								query === "none"
									? []
									: [
											{
												chunkId: "a.md:5-7@x",
												sourceRevision: "0".repeat(64),
												path: "a.md",
												startLine: 5,
												endLine: 7,
												text,
											},
										],
						};
					},
					get: async () => {
						throw new Error("the page gets nothing");
					},
					dream: async () => {
						if (refusing) {
							throw new PluginError(dreamPlugin.id("dreaming"), "dream: busy", {
								message: messages.message("alreadyDreaming"),
							});
						}
						calls.push("dream");
						return null;
					},
					stop: async () => {
						calls.push("stop");
						return null;
					},
					undo: async () => {
						calls.push("undo");
						return { kept: ["a.md"] };
					},
					rebuild: async () => {
						calls.push("rebuild");
						return null;
					},
					configure: async (patch: ConfigPatch) => {
						calls.push(`configure ${JSON.stringify(patch)}`);
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "rcarmo.dream", facet: dreamWeb }],
			address: `/w/${pi}/t/${notes}?view=${NotesView}`,
		},
		context,
	);
	page.render(<Page />);
	await page.screen.findByText("No Dream yet");
});
afterEach(() => page.close(context));

const button = (name: string) => page.screen.queryByRole("button", { name });

it("shows the index's coverage, and dreams and rebuilds on a press", async () => {
	assert.equal(document.querySelector("[data-dream-index]")?.getAttribute("data-dream-index"), "12");
	page.screen.getByText("34");
	page.screen.getByText("2 KB");
	await page.user.click(button("Dream now")!);
	await page.user.click(button("Rebuild index")!);
	await waitFor(() => assert.deepEqual(calls, ["dream", "rebuild"]));
	assert.deepEqual(page.errors, []);
});

it("suggests nightly Dreams only while they are off", async () => {
	page.screen.getByText(/turn on nightly Dreams/);
	status.set({ ...IDLE, nextDreamAt: AT });
	await page.screen.findByText(/^The first one runs at the time below/);
	assert.ok(page.screen.queryByText(/turn on nightly Dreams/) === null);
});

it("shows the phase of a Dream under way, and stops it", async () => {
	status.set({
		...IDLE,
		running: { phase: "consolidate", trigger: "manual", startedAt: AT, session: ids.session("s1") },
	});
	const now = await page.screen.findByText("Consolidating");
	assert.equal(now.getAttribute("aria-current"), "step");
	assert.ok(button("Dream now") === null);
	page.screen.getByText("Open the Dream session");
	await page.user.click(button("Stop")!);
	await waitFor(() => assert.deepEqual(calls, ["stop"]));
});

it("shows what a Dream wrote, pruned and left out, and why one failed", async () => {
	status.set({ ...IDLE, last: DONE, lastDreamAt: AT });
	for (const text of [
		"topics/db.md",
		"topics/old.md",
		"huge.md: it was not shown whole",
		"Nightly",
		"Sessions left for the next Dream",
	]) {
		await page.screen.findByText(text);
	}
	assert.ok(document.querySelector("[data-dream-session]") === null, "a finished Dream's session is archived");
	status.set({ ...IDLE, last: { ...DONE, outcome: "failed", cause: "failed", detail: "disk full" } });
	await page.screen.findByText(/Something went wrong\. disk full/);
	assert.ok(document.querySelector("[data-dream-session]") !== null);
});

it("takes the last Dream back once that is confirmed, and says what stayed", async () => {
	status.set({ ...IDLE, last: DONE, lastDreamAt: AT, undoAt: AT });
	await page.user.click(await page.screen.findByRole("button", { name: "Undo" }));
	await page.screen.findByText("Undo the last Dream's changes?");
	assert.deepEqual(calls, []);
	await page.user.click(document.querySelector("[data-dream-undo-ask]")!.querySelector("button:last-of-type")!);
	status.set({ ...IDLE, last: { ...DONE, undone: true } });
	await page.screen.findByText(/^Undone: the Dream of/);
	await page.screen.findByText("Changed since, so left as they are: a.md");
	assert.deepEqual(calls, ["undo"]);
	assert.ok(page.screen.queryByText("Notes written") === null, "what it wrote is gone");
	assert.ok(button("Undo") === null);
});

it("shows Read alone the status and the search, and no action", async () => {
	page.behavior.setTicks(notes, ["read"]);
	await waitFor(() => assert.ok(button("Dream now") === null));
	assert.ok(button("Rebuild index") === null);
	page.screen.getByText("No Dream yet");
	assert.ok(button("Search") !== null);
	// Dream's own sessions are private: a link would lead nowhere.
	status.set({ ...IDLE, last: { ...DONE, outcome: "failed", cause: "badAnswer", session: ids.session("s1") } });
	await page.screen.findByText(/^Failed/);
	assert.ok(page.screen.queryByText("Open the Dream session") === null);
	status.set(IDLE);
	await page.screen.findByText("No Dream yet");
	page.behavior.setTicks(notes, []);
	await waitFor(() => assert.ok(page.screen.queryByText("No Dream yet") === null));
});

it("says why a Dream was refused, and why the folder can't be read", async () => {
	refusing = true;
	await page.user.click(button("Dream now")!);
	await page.screen.findByText("A Dream is under way already.");
	status.set({ ...IDLE, index: { ...IDLE.index, error: "no such folder" } });
	await page.screen.findByText("The notes folder can't be read: no such folder");
	assert.ok((button("Dream now") as HTMLButtonElement).matches(":disabled, [aria-disabled=true]"));
});

it("searches the notes and shows each passage as text with its lines", async () => {
	const field = page.screen.getByPlaceholderText("Words to find");
	await page.user.type(field, "rollback{Enter}");
	await page.screen.findByText("a.md, lines 5 to 7");
	await page.screen.findByText(/<b>raw<\/b>/);
	await page.user.clear(field);
	await page.user.type(field, "none{Enter}");
	await page.screen.findByText("Nothing matches.");
	assert.deepEqual(calls, ["query rollback", "query none"]);
});
