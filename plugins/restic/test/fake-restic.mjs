#!/usr/bin/env node
// Stands in for `restic` where the tests need answers a real repository can't give on demand (a hang, an old version,
// a restore that loses a file) and where no Restic is installed. Its lines are Restic 0.20's own.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const line = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const fail = (code, message) => {
	process.stderr.write(`${JSON.stringify({ message_type: "exit_error", code, message })}\n`);
	process.exit(code);
};
const command = args.find((arg, index) => !arg.startsWith("-") && args[index - 1] !== "--retry-lock");
const location = process.env.RESTIC_REPOSITORY ?? "";
const mode = location.split("/").at(-1);

// What it was asked, for the tests to read. Its environment is never written anywhere.
if (process.env.FAKE_RESTIC_LOG) appendFileSync(process.env.FAKE_RESTIC_LOG, `${args.join(" ")}\n`);
if (process.argv.some((arg) => arg.includes("correct horse"))) fail(1, "the password is in the arguments");
const WRITES = ["init", "backup", "check", "restore"].includes(command) || args.includes("--prune");
if (args.includes("--no-lock") === WRITES) fail(1, `${command}: the wrong kind of lock`);
if (command === "version") {
	line({ message_type: "version", version: process.env.LANG === "old" ? "0.16.5" : "0.20.0" });
	process.exit(0);
}
if (process.env.RESTIC_PASSWORD !== "correct horse") fail(12, "Fatal: wrong password or no key found");
if (mode === "nowhere") fail(10, "Fatal: repository does not exist");
if (mode === "throttled" && command === "snapshots") {
	const say = (text) => process.stderr.write(`Load(<key/aa>) ${text}\n`);
	const failed = "returned error, retrying after 914ms: 503 Service Unavailable";
	say(failed);
	say("operation successful after 1 retries");
	// Longer than a command may go on failing.
	await new Promise((resolve) => setTimeout(resolve, 15_500));
	say(failed);
	say("operation successful after 1 retries");
}
if (mode === "away") {
	const say = () =>
		process.stderr.write("Stat(<config/>) returned error, retrying after 914ms: Stat: key=correct horse no\n");
	say();
	setInterval(say, 50);
	await new Promise(() => {});
}
if (mode === "locked") fail(11, "Fatal: unable to create lock");
if (mode === "leaky") fail(1, `Fatal: denied for ${process.env.RESTIC_PASSWORD} ${process.env.AWS_SECRET_ACCESS_KEY}`);

const id = (digit) => digit.repeat(64);
const snapshot = (digit, day, extra = {}) => ({
	time: `2026-12-${day}T03:00:00Z`,
	tree: id("f"),
	paths: ["/home"],
	hostname: "nas",
	username: "root",
	id: id(digit),
	short_id: digit.repeat(8),
	...extra,
});
const older = snapshot("a", "20");
const newer = snapshot("b", "21", {
	tags: ["nightly"],
	summary: { total_files_processed: 2, total_bytes_processed: 11 },
});
const node = (type, path, size) => ({
	name: path.split("/").at(-1),
	type,
	path,
	size,
	mtime: older.time,
	struct_type: "node",
});
const files = [node("file", "/home/a.txt", 5), node("file", "/home/docs/b.txt", 6)];
const contents = { "/home/a.txt": "hello", "/home/docs/b.txt": "world!" };

switch (command) {
	case "cat":
		process.stdout.write(`${JSON.stringify({ version: 2, id: id(mode === "other" ? "d" : "c") }, null, 2)}\n`);
		break;
	case "snapshots":
		if (mode === "slow") setInterval(() => {}, 1_000);
		else line([older, newer]);
		break;
	case "ls":
		if (mode === "slow") {
			setInterval(() => {}, 1_000);
			break;
		}
		line({ ...newer, struct_type: "snapshot" });
		if (args.includes("--recursive")) files.forEach(line);
		else if (args.at(-1) === "/home") [node("dir", "/home"), files[0], node("dir", "/home/docs")].forEach(line);
		break;
	case "diff":
		line({ message_type: "change", path: "/home/a.txt", modifier: "M" });
		line({ message_type: "change", path: "/home/docs/b.txt", modifier: "+" });
		line({ message_type: "change", path: "/home/old", modifier: "-" });
		line({
			message_type: "statistics",
			source_snapshot: older.id,
			target_snapshot: newer.id,
			added: { bytes: 11 },
			removed: { bytes: 3 },
		});
		break;
	case "forget":
		if (args.includes("--keep-tag=none") && !args.includes("--keep-last"))
			fail(1, 'refusing to delete last snapshot of snapshot group "host nas"');
		if (args.includes("--prune")) {
			line([{ tags: null, host: "nas", paths: ["/home"], keep: [newer], remove: [older] }]);
			line({ message_type: "summary", bytes: { remove_total: 700 } });
			break;
		}
		if (args.includes("--keep-tag=none")) {
			const reasons = [{ snapshot: newer, matches: ["last snapshot"] }];
			line([{ tags: null, host: "nas", paths: ["/home"], keep: [newer], remove: [older], reasons }]);
			break;
		}
		line([{ tags: null, host: "nas", paths: ["/home"], keep: [newer], remove: [older] }]);
		break;
	case "restore": {
		const target = args[args.indexOf("--target") + 1];
		for (const { path } of files) {
			if (mode === "lossy" && path === "/home/a.txt") continue;
			mkdirSync(dirname(join(target, path)), { recursive: true });
			writeFileSync(join(target, path), contents[path]);
		}
		line({ message_type: "summary" });
		break;
	}
	case "init":
		line({ message_type: "initialized", id: id("c") });
		break;
	case "stats":
		line({ total_size: 100, total_uncompressed_size: 250, snapshots_count: 2 });
		break;
	case "unlock":
		break;
	case "check":
		if (mode === "broken") {
			process.stderr.write(`${JSON.stringify({ message_type: "error", error: { message: "pack is gone" } })}\n`);
			line({ message_type: "summary", num_errors: 1, suggest_repair_index: true });
			process.exit(1);
		}
		line({ message_type: "summary", num_errors: 0 });
		break;
	case "backup": {
		line({
			message_type: "status",
			percent_done: 0.5,
			total_files: 4,
			files_done: 2,
			total_bytes: 40,
			bytes_done: 20,
		});
		if (mode === "endless") {
			setInterval(() => {}, 1_000);
			break;
		}
		const unreadable = args.includes("/unreadable");
		if (unreadable) {
			const error = { message: "permission denied" };
			process.stderr.write(`${JSON.stringify({ message_type: "error", error, item: "/unreadable/x" })}\n`);
		}
		line({
			message_type: "summary",
			files_new: 1,
			files_changed: 2,
			data_added_packed: 30,
			total_files_processed: 4,
			total_bytes_processed: 40,
			...(args.includes("--skip-if-unchanged") ? {} : { snapshot_id: id("e") }),
		});
		process.exitCode = unreadable ? 3 : 0;
		break;
	}
	default:
		fail(1, `unexpected command ${command}`);
}
