// Records session usage for `rcarmo.usage` and answers the Usage app's report from the ledger.

import { join } from "node:path";
import { addDays, dayOf, dayOfId, daysBetween, daysInMonth, monthOf, monthsBetween } from "./calendar.ts";
import {
	addTotals,
	type Bucket,
	emptyTotals,
	MAX_SESSION_ROWS,
	type Month,
	type ProviderRow,
	type Range,
	type Report,
	type SessionRow,
	type Totals,
	type WorkspaceRow,
} from "./contract.ts";
import type { Counter } from "./own.ts";
import { type GroupedRow, type ProviderName, type SessionPlace, UsageStore } from "./store.ts";

/** Reads current names from Pi Roam; `undefined` for what no longer exists. */
export interface Directory {
	providers(ids: readonly string[]): Promise<ReadonlyMap<string, ProviderName | undefined>>;
	sessions(ids: readonly string[]): Promise<ReadonlyMap<string, SessionPlace | undefined>>;
}

export interface UsageServiceOptions {
	readonly dataDir: string;
	readonly directory: Directory;
	readonly now?: () => number;
	readonly onChange?: () => void;
}

const BUDGET = "monthlyBudget";
const TRACKING_SINCE = "trackingSince";

function byCost(a: { readonly totals: Totals }, b: { readonly totals: Totals }): number {
	return b.totals.cost - a.totals.cost || b.totals.total - a.totals.total;
}

export class UsageService {
	readonly #store: UsageStore;
	readonly #directory: Directory;
	readonly #now: () => number;
	readonly #onChange: () => void;

	constructor({ dataDir, directory, now = Date.now, onChange = () => {} }: UsageServiceOptions) {
		this.#store = new UsageStore(join(dataDir, "usage", "usage.sqlite"));
		this.#directory = directory;
		this.#now = now;
		this.#onChange = onChange;
		if (this.#store.state(TRACKING_SINCE) === undefined) this.#store.setState(TRACKING_SINCE, dayOf(now()));
	}

	record(session: string, opening: boolean, counters: readonly Counter[]): void {
		const at = { today: dayOf(this.#now()), opening, madeOn: dayOfId(session) };
		const changed = this.#store.transaction(
			() => counters.filter((counter) => this.#store.record(session, counter, at)).length > 0,
		);
		if (changed) this.#onChange();
	}

	setBudget(monthly: number | null): void {
		if (monthly === null) this.#store.deleteState(BUDGET);
		else this.#store.setState(BUDGET, String(monthly));
		this.#onChange();
	}

	async report(range: Range): Promise<Report> {
		const today = dayOf(this.#now());
		const from = rangeStart(range, today);
		const rows = this.#store.grouped(from);
		await this.#refreshNames(rows);

		const totals = emptyTotals();
		for (const row of rows) addTotals(totals, row.totals);
		const trackingSince = this.#store.state(TRACKING_SINCE) ?? today;
		return {
			range,
			unit: range === "all" ? "month" : "day",
			buckets: this.#buckets(from, today, trackingSince),
			totals,
			undated: range === "all" ? this.#store.undated() : emptyTotals(),
			providers: this.#providers(rows),
			...this.#places(rows),
			month: this.#month(today, trackingSince),
			trackingSince,
		};
	}

	close(): void {
		this.#store.close();
	}

	/** Saves the current names, so a provider, workspace or session deleted later keeps the last one it had. */
	async #refreshNames(rows: readonly GroupedRow[]): Promise<void> {
		const [providers, sessions] = await Promise.all([
			this.#directory.providers([...new Set(rows.map((row) => row.provider).filter((id) => id !== ""))]),
			this.#directory.sessions([...new Set(rows.map((row) => row.session))]),
		]);
		this.#store.transaction(() => {
			for (const [id, provider] of providers) if (provider !== undefined) this.#store.saveProvider(id, provider);
			for (const [id, session] of sessions) {
				const last = session ?? this.#store.session(id) ?? { name: "", path: [] };
				this.#store.saveSession(id, { ...last, exists: session !== undefined });
			}
		});
	}

	#buckets(from: string | undefined, today: string, trackingSince: string): Bucket[] {
		const days = this.#store.daily(from);
		const buckets = new Map<string, { cost: number; tokens: number }>();
		const starts =
			from === undefined ? monthsBetween(days[0]?.day ?? trackingSince, today) : daysBetween(from, today);
		for (const start of starts) buckets.set(start, { cost: 0, tokens: 0 });
		for (const { day, cost, tokens } of days) {
			const bucket = buckets.get(from === undefined ? monthOf(day) : day);
			if (bucket === undefined) continue; // recorded under a clock that ran ahead of today's
			bucket.cost += cost;
			bucket.tokens += tokens;
		}
		return [...buckets].map(([start, sums]) => ({ start, ...sums }));
	}

	#providers(rows: readonly GroupedRow[]): ProviderRow[] {
		const providers = new Map<string, { totals: Totals; models: Map<string, Totals> }>();
		for (const { provider, model, totals } of rows) {
			let entry = providers.get(provider);
			if (entry === undefined) {
				entry = { totals: emptyTotals(), models: new Map() };
				providers.set(provider, entry);
			}
			addTotals(entry.totals, totals);
			entry.models.set(model, addTotals(entry.models.get(model) ?? emptyTotals(), totals));
		}
		return [...providers]
			.map(([provider, { totals, models }]) => ({
				provider,
				kind: "",
				name: "",
				...this.#store.provider(provider),
				totals,
				models: [...models].map(([model, sums]) => ({ model, totals: sums })).sort(byCost),
			}))
			.sort(byCost);
	}

	#places(rows: readonly GroupedRow[]): { workspaces: WorkspaceRow[]; sessions: SessionRow[] } {
		const perSession = new Map<string, Totals>();
		for (const { session, totals } of rows) {
			perSession.set(session, addTotals(perSession.get(session) ?? emptyTotals(), totals));
		}

		type Node = { row: WorkspaceRow; children: Map<string, Node> };
		const roots = new Map<string, Node>();
		const sessions: SessionRow[] = [];
		for (const [session, totals] of perSession) {
			const { name, path, exists } = this.#store.session(session) ?? { name: "", path: [], exists: false };
			sessions.push({
				session,
				name,
				place: { kind: path.at(-1)?.kind ?? "", name: path.at(-1)?.name ?? "" },
				exists,
				totals,
			});
			let level = roots;
			for (const [depth, place] of path.entries()) {
				let node = level.get(place.workspace);
				if (node === undefined) {
					const row = { ...place, depth, sessions: 0, exists: false, totals: emptyTotals() };
					node = { row, children: new Map() };
					level.set(place.workspace, node);
				}
				addTotals(node.row.totals, totals);
				node.row.sessions += 1;
				// A deleted session's path is the last one known: only a session still there proves its workspaces are,
				// and names them as they are now.
				if (exists) Object.assign(node.row, { exists: true, name: place.name });
				level = node.children;
			}
		}

		const workspaces: WorkspaceRow[] = [];
		const walk = (level: ReadonlyMap<string, Node>) => {
			for (const node of [...level.values()].sort((a, b) => byCost(a.row, b.row))) {
				workspaces.push(node.row);
				walk(node.children);
			}
		};
		walk(roots);
		return { workspaces, sessions: sessions.sort(byCost).slice(0, MAX_SESSION_ROWS) };
	}

	#month(today: string, trackingSince: string): Month {
		const first = `${monthOf(today)}-01`;
		const costs = new Map(this.#store.daily(first).map(({ day, cost }) => [day, cost]));
		const days = daysBetween(first, today).map((day) => costs.get(day) ?? 0);
		const spent = days.reduce((sum, cost) => sum + cost, 0);
		const length = daysInMonth(today);
		// Days before tracking started say nothing about the rate.
		const observed = daysBetween(trackingSince > first ? trackingSince : first, today).length;
		const budget = this.#store.state(BUDGET);
		return {
			month: monthOf(today),
			daysInMonth: length,
			days,
			spent,
			projected: spent + (spent / Math.max(1, observed)) * (length - days.length),
			budget: budget === undefined ? null : Number(budget),
		};
	}
}

/** The first day of `range`; `undefined` for all time. */
export function rangeStart(range: Range, today: string): string | undefined {
	switch (range) {
		case "7d":
			return addDays(today, -6);
		case "30d":
			return addDays(today, -29);
		case "month":
			return `${monthOf(today)}-01`;
		case "all":
			return undefined;
	}
}
