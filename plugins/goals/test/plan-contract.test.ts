// The copy of Plan's contract against the plugin's own, where this repository holds it. A host joins the two only at the
// same fingerprint, and says nothing to anyone where they differ but a line in its log.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { DEFAULT_PLAN, SessionPlan } from "../plan-contract.ts";

const PLAN = new URL("../../plan/contract.ts", import.meta.url);

it("reads the plan the Plan plugin serves", { skip: !existsSync(PLAN) && "no Plan plugin here" }, async () => {
	const plan: { DEFAULT_PLAN: string; SessionPlan: { name: string; version: number; fingerprint: string } } =
		await import(PLAN.href);
	assert.equal(DEFAULT_PLAN, plan.DEFAULT_PLAN);
	assert.equal(SessionPlan.name, plan.SessionPlan.name);
	assert.equal(SessionPlan.version, plan.SessionPlan.version);
	assert.equal(SessionPlan.fingerprint, plan.SessionPlan.fingerprint);
});
