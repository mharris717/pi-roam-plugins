// The test's own write to the stand-in's plan. `plan-contract.ts` lies beside this file once the stand-in is laid out
// (`planStub` in `loop.test.ts`): the plugin's own copy of what Plan serves.
import { arr, method, obj, oneOf, plugin, SessionId, str } from "@earendil-works/pi-roam/v1";

const Steps = arr(obj({ step: str(), status: oneOf("pending", "in_progress", "completed") }));

/** The stand-in's steps of a session, and the test's write to them. */
export const PlanWriter = plugin("rcarmo.plan").local("writer", {
	version: 1,
	params: { session: SessionId },
	members: { steps: Steps, write: method(obj({ steps: Steps })) },
});
