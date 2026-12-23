import { describe, expect, test } from "bun:test";
import {
	buildTriageTargets,
	formatTriageComment,
	labelColorForSlug,
	triageIssue,
} from "./scripts/lib/triage-issue.mjs";

const SAMPLE_CATALOG = {
	plugins: [
		{
			slug: "sample",
			pluginName: "rcarmo.sample",
			title: "Sample Counter",
			description: "Starter reference plugin demonstrating a Pi Roam thing kind and live counter.",
			tags: ["sample", "starter", "template"],
			owner: { login: "rcarmo", url: "https://github.com/rcarmo" },
			contributors: [],
		},
		{
			slug: "restic",
			pluginName: "rcarmo.restic",
			title: "Restic",
			description: "Encrypted Restic repository browser, snapshot diffing, and restore drills.",
			tags: ["backup", "restic", "storage"],
			owner: { login: "alice", url: "https://github.com/alice" },
			contributors: [{ login: "bob", url: "https://github.com/bob" }],
		},
	],
};

const SAMPLE_MANIFEST = {
	icons: [
		{ slug: "brand", title: "pi-roam-plugins" },
		{
			slug: "proxmox",
			pluginName: "rcarmo.proxmox",
			title: "Proxmox",
			tierLabel: "INFRA",
			subtitle: "PVE Cluster & VMs",
			summary: "Proxmox VE cluster status dashboard and QEMU/LXC lifecycle controls.",
		},
	],
};

describe("issue maintainer triage", () => {
	const targets = buildTriageTargets(SAMPLE_CATALOG, SAMPLE_MANIFEST);

	test("matches shipped plugin by slug/description, resolves plugin:<slug> label, and pings @owner", () => {
		const res = triageIssue(targets, {
			title: "Snapshot diffing fails on Restic repo with S3 backend",
			body: "Running restore drill on rcarmo.restic throws an error.",
			author: "external-user",
			labels: [],
		});

		expect(res.matched).toBe(true);
		expect(res.top.plugin.slug).toBe("restic");
		expect(res.labelName).toBe("plugin:restic");
		expect(res.ownerLogin).toBe("alice");
		expect(res.comment).toContain("Notifying the plugin maintainer: @alice");
		expect(res.comment).toContain("`restic` (score:");
	});

	test("avoids self-pinging when the plugin owner files the issue themselves", () => {
		const res = triageIssue(targets, {
			title: "sample counter increment button layout",
			body: "Checking rcarmo.sample styling in narrow pane.",
			author: "rcarmo",
			labels: [],
		});

		expect(res.matched).toBe(true);
		expect(res.labelName).toBe("plugin:sample");
		expect(res.comment).toContain("Notifying the plugin maintainer: rcarmo (you filed this)");
		expect(res.comment).not.toContain("@rcarmo");
	});

	test("labels unshipped roadmap plugin matches without posting an owner-less comment", () => {
		const res = triageIssue(targets, {
			title: "Support LXC templates in Proxmox plugin",
			body: "When implementing plugins/proxmox, include container templates.",
			author: "contributor",
			labels: [],
		});

		expect(res.matched).toBe(true);
		expect(res.labelName).toBe("plugin:proxmox");
		expect(res.ownerLogin).toBeNull();
		expect(res.comment).toBeNull();
	});

	test("ignores unrelated low-signal issues below threshold", () => {
		const res = triageIssue(targets, {
			title: "Typo in LICENSE year",
			body: "Please check copyright header.",
			author: "someone",
			labels: [],
		});

		expect(res.matched).toBe(false);
		expect(res.labelName).toBeNull();
	});

	test("assigns deterministic 6-hex label color from slug", () => {
		expect(labelColorForSlug("sample")).toMatch(/^[0-9a-f]{6}$/);
		expect(labelColorForSlug("sample")).toBe(labelColorForSlug("sample"));
		expect(
			formatTriageComment({
				plugin: SAMPLE_CATALOG.plugins[1],
				ranked: [{ plugin: SAMPLE_CATALOG.plugins[1], score: 75 }],
				issueAuthor: "other",
			}),
		).toContain("@alice");
	});
});
