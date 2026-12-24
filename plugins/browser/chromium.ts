// Finding and starting Chromium. Each managed browser is a process of its own with a throwaway profile, headless, its
// debugging pipe on file descriptors 3 and 4, and every connection sent through the plugin's local gate (`egress.ts`).

import { type ChildProcess, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { VIEWPORT } from "./contract.ts";

/** The variable naming the Chromium to run, when the usual places are not where it is. */
export const CHROMIUM_VARIABLE = "PI_ROAM_CHROMIUM";

/** The variable an owner sets to `1` to run Chromium without its sandbox (root in a container). */
export const NO_SANDBOX_VARIABLE = "PI_ROAM_CHROMIUM_NO_SANDBOX";

/** Chromium's names on `PATH`, in order of preference. */
const NAMES = ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "microsoft-edge-stable"];

/** Where Chromium lives off `PATH`. */
const PLACES = [
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/snap/bin/chromium",
	"/usr/lib/chromium/chromium",
];

/** The Chromium to run: the one `PI_ROAM_CHROMIUM` names (and no other), else the first found; none when missing. */
export function findChromium(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const named = env[CHROMIUM_VARIABLE];
	if (named !== undefined && named !== "") return runnable(named) ? named : undefined;
	const folders = (env.PATH ?? "").split(delimiter).filter((folder) => folder !== "");
	const onPath = NAMES.flatMap((name) => folders.map((folder) => join(folder, name)));
	return [...onPath, ...PLACES].find(runnable);
}

function runnable(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** Chromium's features that are turned off. */
const FEATURES_OFF = [
	"Translate",
	"MediaRouter",
	"OptimizationHints",
	"AutofillServerCommunication",
	"DialMediaRouteProvider",
	// What Chromium itself asks for on a page's behalf, where interception does not see the address: reports, background
	// downloads, and the files of payment and sign-in providers.
	"Reporting",
	"NetworkErrorLogging",
	"DocumentReporting",
	"BackgroundFetch",
	"WebPayments",
	"FedCm",
];

/** A new profile's settings: 2 is "never load pages ahead", which interception would not see either. */
const PREFERENCES = { net: { network_prediction_options: 2 } };

/** Chromium's command line for a profile in `profile` whose connections all go through the gate at `port`. */
export function chromiumArguments(
	profile: string,
	port: number,
	env: NodeJS.ProcessEnv = process.env,
): readonly string[] {
	return [
		"--headless=new",
		"--remote-debugging-pipe",
		`--user-data-dir=${profile}`,
		`--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
		`--proxy-server=http://127.0.0.1:${port}`,
		// Chromium skips a proxy for loopback unless told not to: without this the gate would never see localhost.
		"--proxy-bypass-list=<-loopback>",
		// WebRTC would otherwise open UDP connections of its own around the gate.
		// Older ones know only the second name, and none says so of a name it does not know.
		"--webrtc-ip-handling-policy=disable_non_proxied_udp",
		"--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
		"--disable-quic",
		"--no-first-run",
		"--no-default-browser-check",
		"--no-pings",
		"--disable-background-networking",
		"--disable-component-update",
		"--disable-default-apps",
		"--disable-domain-reliability",
		"--disable-extensions",
		"--disable-sync",
		"--disable-breakpad",
		"--disable-dev-shm-usage",
		`--disable-features=${FEATURES_OFF.join(",")}`,
		"--metrics-recording-only",
		"--mute-audio",
		"--password-store=basic",
		"--use-mock-keychain",
		"--hide-scrollbars",
		...(env[NO_SANDBOX_VARIABLE] === "1" ? ["--no-sandbox"] : []),
		"about:blank",
	];
}

/** A Chromium that was started: its pipe's two ends, its end, and how to end it. */
export type Chromium = {
	readonly input: Readable;
	readonly output: Writable;
	/** Resolves once the process ended and its profile is gone. */
	readonly ended: Promise<void>;
	/** The last lines it wrote to stderr: why it ended, when it ends at once. */
	readonly said: () => string;
	/** Ends it and everything it started; safe to repeat. */
	readonly kill: () => void;
};

/** How much of Chromium's stderr is kept. */
const SAID_MAX = 4096;

/** Starts the Chromium at `path` with a new profile below `folder`, its connections through the gate at `port`. */
export async function startChromium(path: string, folder: string, port: number): Promise<Chromium> {
	await mkdir(folder, { recursive: true, mode: 0o700 });
	const profile = await mkdtemp(join(folder, "profile-"));
	await mkdir(join(profile, "Default"), { mode: 0o700 });
	await writeFile(join(profile, "Default", "Preferences"), JSON.stringify(PREFERENCES));
	const child = spawn(path, chromiumArguments(profile, port), {
		// A process group of its own (POSIX): `kill` ends its renderers and helpers with it.
		detached: process.platform !== "win32",
		stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
		env: chromiumEnvironment(process.env),
	});
	let said = "";
	child.stderr!.on("data", (chunk: Buffer) => {
		said = (said + chunk.toString("utf8")).slice(-SAID_MAX);
	});
	const exited = new Promise<void>((resolve) => {
		child.once("exit", () => resolve());
		child.once("error", (error) => {
			said += error.message;
			resolve();
		});
	});
	const kill = () => endGroup(child);
	// The server going without closing its plugins (a crash of the process) must not leave Chromium behind.
	process.once("exit", kill);
	const ended = exited.then(async () => {
		process.removeListener("exit", kill);
		kill();
		await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
	});
	return {
		output: child.stdio[3] as Writable,
		input: child.stdio[4] as Readable,
		ended,
		said: () => said.trim(),
		kill,
	};
}

/** The variables Chromium gets: what finds its libraries, fonts and temporary folder, never the server's secrets. */
function chromiumEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const kept = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "TEMP", "TMP", "LD_LIBRARY_PATH", "SystemRoot"];
	return Object.fromEntries(
		Object.entries(env).filter(([name]) => kept.includes(name) || name.startsWith("FONTCONFIG_")),
	);
}

/** Kills `child`'s process group (its own process on Windows); nothing when it is gone. */
function endGroup(child: ChildProcess): void {
	if (child.pid === undefined) return;
	try {
		if (process.platform === "win32") child.kill("SIGKILL");
		else process.kill(-child.pid, "SIGKILL");
	} catch {
		// Gone already.
	}
}
