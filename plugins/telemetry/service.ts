// Graphite Carbon TCP delivery and interval roll-up service for `rcarmo.telemetry`
// (adapted from Kintsugi's `TokenTelemetry` under MIT license).

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import { PluginError } from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_CARBON_PORT,
	DEFAULT_INTERVAL_MINUTES,
	DEFAULT_METRIC_PREFIX,
	graphiteSegment,
	parseTelemetryConfig,
	type TelemetryConfig,
	type TelemetryStatus,
	telemetryMetricPrefix,
} from "./contract.ts";
import type { WorkerCounter, WorkerReportArgs } from "./own.ts";
import { telemetryPlugin } from "./plugin.ts";
import { MAX_SEND_BYTES, TokenTelemetryStore } from "./store.ts";

export type CarbonSender = (host: string, port: number, payload?: string) => Promise<void>;

export type ProviderSlugResolver = (counter: WorkerCounter) => Promise<string>;

const TICK_INTERVAL_MS = 30_000;
const CONNECT_TIMEOUT_MS = 5_000;

/**
 * Sends Carbon plaintext lines (`<path> <value> <epoch>\n`) over TCP.
 * Note: Carbon plaintext acknowledges TCP write completion, not Whisper disk persistence.
 */
export async function sendCarbon(host: string, port: number, payload = ""): Promise<void> {
	if (!host.trim()) {
		throw new PluginError(telemetryPlugin.id("missing-host"), "Enter a Graphite host before testing the connection.");
	}
	if (Buffer.byteLength(payload) > MAX_SEND_BYTES) {
		throw new PluginError(telemetryPlugin.id("batch-too-large"), "Graphite batch exceeds the 4 MiB transport limit.");
	}
	await new Promise<void>((resolve, reject) => {
		const socket = createConnection({ host, port });
		let settled = false;
		const finish = (err?: Error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			if (err) reject(err);
			else resolve();
		};
		const timeout = setTimeout(() => {
			const err = new Error("Graphite connection timed out after 5 seconds.");
			socket.destroy(err);
			finish(err);
		}, CONNECT_TIMEOUT_MS);
		socket.once("connect", () => socket.end(payload));
		socket.once("error", (err) => finish(err instanceof Error ? err : new Error(String(err))));
		socket.once("close", (hadError) => {
			if (!hadError) finish();
		});
	});
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
	await chmod(tmp, 0o600).catch(() => {});
	await rename(tmp, path);
}

/** Derives a canonical provider slug from a Pi Roam `KindName` and optional display name. */
export function providerSlugFromKind(kind: string | undefined, name?: string | undefined): string | undefined {
	if (!kind) return undefined;
	if (kind === "pi.providers.compatible") {
		return name?.trim() ? graphiteSegment(name) : "compatible";
	}
	if (kind.startsWith("pi.providers.")) {
		return graphiteSegment(kind.slice("pi.providers.".length));
	}
	if (kind === "pi.radius.models") {
		return "radius";
	}
	if (kind.endsWith(".faux") || kind === "faux") {
		return name?.trim() ? graphiteSegment(name) : "faux";
	}
	const dot = kind.lastIndexOf(".");
	return dot > 0 && dot < kind.length - 1 ? graphiteSegment(kind.slice(dot + 1)) : graphiteSegment(kind);
}

export interface TokenTelemetryOptions {
	readonly dataDir: string;
	readonly defaultInstance?: string | undefined;
	readonly now?: () => number;
	readonly send?: CarbonSender;
	readonly tickMs?: number;
	readonly onChange?: () => void;
}

export class TokenTelemetryService {
	readonly dataDir: string;
	readonly #configPath: string;
	readonly #dbPath: string;
	readonly #now: () => number;
	readonly #send: CarbonSender;
	readonly #tickMs: number;
	readonly #onChange: (() => void) | undefined;
	readonly #defaultInstance: string;

	#configuration?: TelemetryConfig;
	#configurationLoad?: Promise<void>;
	#store?: TokenTelemetryStore;
	#timer?: ReturnType<typeof setTimeout>;
	#tail: Promise<void> = Promise.resolve();
	#failure = "";
	#closed = false;

	constructor(options: TokenTelemetryOptions) {
		this.dataDir = options.dataDir;
		this.#configPath = join(options.dataDir, "telemetry", "config.json");
		this.#dbPath = join(options.dataDir, "telemetry", "usage.sqlite");
		this.#now = options.now ?? Date.now;
		this.#send = options.send ?? sendCarbon;
		this.#tickMs = options.tickMs ?? TICK_INTERVAL_MS;
		this.#onChange = options.onChange;
		const candidate = options.defaultInstance ? graphiteSegment(options.defaultInstance) : "";
		this.#defaultInstance = candidate && candidate !== "unknown" ? candidate : `piroam-${randomUUID().slice(0, 8)}`;
	}

	#database(): TokenTelemetryStore {
		this.#store ??= new TokenTelemetryStore(this.#dbPath);
		return this.#store;
	}

	#serialize<T>(run: () => Promise<T>): Promise<T> {
		const result = this.#tail.then(run);
		this.#tail = result.then(
			() => {},
			() => {},
		);
		return result;
	}

	#notify(): void {
		this.#onChange?.();
	}

	async config(): Promise<TelemetryConfig> {
		if (!this.#configuration) {
			this.#configurationLoad ??= (async () => {
				try {
					const raw = JSON.parse(await readFile(this.#configPath, "utf8")) as Record<string, unknown>;
					// Upgrade configs written without an explicit prefix field.
					if (raw && typeof raw === "object" && !("prefix" in raw)) {
						raw.prefix = DEFAULT_METRIC_PREFIX;
					}
					this.#configuration = parseTelemetryConfig(raw);
				} catch (error) {
					if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
						this.#report(error);
					}
					this.#configuration = {
						enabled: false,
						host: "",
						port: DEFAULT_CARBON_PORT,
						prefix: DEFAULT_METRIC_PREFIX,
						instance: this.#defaultInstance,
						intervalMinutes: DEFAULT_INTERVAL_MINUTES,
					};
				}
			})();
			await this.#configurationLoad;
		}
		return { ...this.#configuration! };
	}

	async epoch(): Promise<number> {
		const cfg = await this.config();
		const db = this.#store ?? (cfg.enabled || existsSync(this.#dbPath) ? this.#database() : undefined);
		return Number(db?.state("epoch") ?? (cfg.enabled ? 1 : 0));
	}

	async status(): Promise<TelemetryStatus> {
		const config = await this.config();
		const db = this.#store ?? (config.enabled || existsSync(this.#dbPath) ? this.#database() : undefined);
		const lastSuccessRaw = db?.state("lastSuccess");
		return {
			config,
			metricPrefix: telemetryMetricPrefix(config),
			pendingSeries: db?.pending() ?? 0,
			queuedBatches: db?.queued() ?? 0,
			queuedBytes: db?.spoolBytes() ?? 0,
			lastSuccess: lastSuccessRaw ? new Date(Number(lastSuccessRaw)).toISOString() : null,
			lastError: this.#failure || db?.state("lastError") || null,
			droppedBatches: Number(db?.state("droppedBatches") ?? 0),
		};
	}

	async configure(input: unknown): Promise<TelemetryStatus> {
		const next = parseTelemetryConfig(input);
		return this.#serialize(async () => {
			const current = await this.config();
			const db = this.#database();
			if (
				(db.queued() > 0 || db.pending() > 0) &&
				(next.host !== current.host ||
					next.port !== current.port ||
					next.prefix !== current.prefix ||
					next.instance !== current.instance)
			) {
				throw new PluginError(
					telemetryPlugin.id("pending-exports-locked"),
					"Pending exports belong to the saved destination, prefix, and instance. Flush or discard them before changing those fields.",
				);
			}
			const now = this.#now();
			if (next.enabled && !current.enabled) {
				const nextEpoch = Number(db.state("epoch") ?? 0) + 1;
				db.transaction(() => {
					db.clearBaselines();
					db.setState("epoch", String(nextEpoch));
					db.setState("enabledAt", String(now));
					db.setState("lastBatch", String(now));
					db.trim(now);
				});
			} else {
				db.transaction(() => db.trim(now));
			}
			await writeJsonAtomic(this.#configPath, next);
			this.#configuration = next;
			this.#schedule();
			this.#notify();
			return this.status();
		});
	}

	async ingestWorkerReport(
		session: string,
		report: WorkerReportArgs,
		resolveProvider: ProviderSlugResolver,
	): Promise<void> {
		return this.#serialize(async () => {
			if (this.#closed) return;
			const config = await this.config();
			if (!config.enabled) return;
			const db = this.#database();
			const activeEpoch = Number(db.state("epoch") ?? 1);
			// Drop stale worker reports generated before the latest enablement transition.
			if (report.epoch !== activeEpoch) return;

			const now = this.#now();
			const resolveAll = async (items: readonly WorkerCounter[]) => {
				const resolved: { id: string; provider: string; model: string; usage: WorkerCounter["usage"] }[] = [];
				for (const item of items) {
					let slug = db.providerSlug(item.providerRef, now);
					if (!slug) {
						slug = await resolveProvider(item);
						if (slug && slug !== "unknown") {
							db.saveProviderSlug(item.providerRef, slug, now);
						}
					}
					resolved.push({
						id: item.id,
						provider: slug || graphiteSegment(item.providerRef),
						model: item.model,
						usage: item.usage,
					});
				}
				return resolved;
			};

			const sourceKey = `session:${activeEpoch}:${session}`;
			const isNewSource = !db.hasSource(sourceKey);
			const baselineItems = isNewSource ? await resolveAll(report.baseline) : [];
			const currentItems = await resolveAll(report.current);

			const pendingBefore = db.pending();
			db.transaction(() => {
				if (!db.hasSource(sourceKey)) {
					for (const record of baselineItems) {
						db.counter(sourceKey, record, true, now);
					}
				}
				db.markSource(sourceKey, now);
				for (const record of currentItems) {
					db.counter(sourceKey, record, false, now);
				}
			});
			if (db.pending() !== pendingBefore) {
				this.#notify();
			}
		});
	}

	async flush(force = false): Promise<number> {
		return this.#serialize(async () => {
			const config = await this.config();
			if (this.#closed || (!config.enabled && !force)) return 0;
			if (force && !config.host) {
				throw new PluginError(
					telemetryPlugin.id("missing-host"),
					"Save a Graphite host before flushing pending metrics.",
				);
			}
			const db = this.#database();
			const now = this.#now();
			const intervalElapsed = now - Number(db.state("lastBatch") ?? 0) >= config.intervalMinutes * 60_000;
			db.transaction(() => {
				if (force || intervalElapsed) {
					db.batch(config, now);
				} else {
					db.trim(now);
				}
			});
			const batches = db.nextBatches();
			if (batches.length === 0) {
				this.#notify();
				return 0;
			}
			await this.#send(config.host, config.port, batches.map((b) => b.payload).join(""));
			const deliveredAt = this.#now();
			db.transaction(() => {
				for (const b of batches) {
					db.delivered(b.id, deliveredAt);
				}
			});
			this.#failure = "";
			this.#notify();
			return batches.length;
		});
	}

	async test(input: unknown): Promise<void> {
		const config = parseTelemetryConfig(input);
		await this.#send(config.host, config.port, "");
	}

	async discard(confirmed: boolean): Promise<TelemetryStatus> {
		if (!confirmed) {
			throw new PluginError(
				telemetryPlugin.id("discard-unconfirmed"),
				"Confirm that pending telemetry exports should be discarded.",
			);
		}
		return this.#serialize(async () => {
			const db = this.#database();
			db.transaction(() => db.discard());
			this.#failure = "";
			this.#notify();
			return this.status();
		});
	}

	#report(error: unknown): void {
		this.#failure = error instanceof Error ? error.message : String(error);
		try {
			this.#store?.setState("lastError", this.#failure);
		} catch {
			// Ignore secondary SQLite errors during error persistence.
		}
		this.#notify();
	}

	#schedule(): void {
		clearTimeout(this.#timer);
		if (this.#closed || !this.#configuration?.enabled) return;
		this.#timer = setTimeout(() => {
			void this.flush(false)
				.catch((error) => this.#report(error))
				.finally(() => this.#schedule());
		}, this.#tickMs);
		this.#timer.unref?.();
	}

	async start(): Promise<void> {
		await this.#serialize(async () => {
			const config = await this.config();
			const now = this.#now();
			if (config.enabled) {
				const db = this.#database();
				db.transaction(() => {
					if (!db.state("enabledAt")) {
						if (!db.state("epoch")) db.setState("epoch", "1");
						db.setState("enabledAt", String(now));
						db.setState("lastBatch", String(now));
					}
					db.trim(now);
				});
			} else if (existsSync(this.#dbPath)) {
				const db = this.#database();
				db.transaction(() => db.trim(now));
			}
		});
		this.#schedule();
		this.#notify();
	}

	async close(): Promise<void> {
		this.#closed = true;
		clearTimeout(this.#timer);
		await this.#tail;
		this.#store?.close();
		this.#store = undefined;
	}
}
