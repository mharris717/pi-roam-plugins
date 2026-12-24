// Worker facet for `rcarmo.portainer`: offers every workflow as a typed Code Mode tool of the endpoint kind. A tool opens
// its endpoint for its call, as the session's agents, with the tick its workflow needs; no key ever reaches a worker.

import {
	agentTool,
	defineFacet,
	type JsonObject,
	type JsonValue,
	obj,
	type Schema,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { ANSWERS } from "./answers.ts";
import { EndpointId, EndpointKind, REQUEST_FIELDS, RequestAnswer } from "./contract.ts";
import { subjectOf } from "./shown-name.ts";
import { WORKFLOW_NAMES, WORKFLOWS, type WorkflowName, workflowVerb } from "./workflows.ts";

const ENDPOINT_FROM = `\`endpoint\` from ${agentTool(Workspace.name, "things")}`;

const INSTRUCTIONS = [
	`Each tool takes \`endpoint\`, the Portainer server (${ENDPOINT_FROM} of kind ${EndpointKind.name}), and answers \`{ result }\`.`,
	"`environment` is a Portainer environment's id or name; leave it out where there is only one Docker environment.",
	"Start with endpoint_list, stack_list or container_list; they are cheap and need only Read.",
	"Refresh a stack's containers with stack_pull_and_update. container_upgrade is for containers outside a stack; it puts the old container back if the new one stops or its health check doesn't pass, and says so in `status`. With a slow health check that takes minutes.",
	"Ask the person before anything that takes `confirm: true`, or that stops something they use.",
	"Variables show by name only: their values stay in Portainer.",
].join("\n");

export default defineFacet((_host, self) => {
	thingTools(self, EndpointKind, {
		description: "Portainer: Docker environments, Compose stacks, containers, images, networks and volumes.",
		instructions: INSTRUCTIONS,
		tools: () => [...WORKFLOW_NAMES.map(workflowTool), requestTool()],
	});
});

function workflowTool(name: WorkflowName) {
	const spec = WORKFLOWS[name];
	const changes = spec.tick === "operate";
	return defineTool({
		name: workflowVerb(name),
		description: `${spec.description} Answers \`{ result }\`. ${ENDPOINT_FROM}.`,
		parameters: obj({ endpoint: EndpointId, ...spec.fields }),
		structuredOutputSchema: obj({ result: ANSWERS[name] }) as Schema<{ result: JsonValue }>,
		...(changes ? {} : { replay: "safe" as const }),
		subject: ({ endpoint: _, ...params }, outcome) =>
			subjectOf(params as JsonObject, (outcome?.structuredOutput as { result?: JsonValue } | undefined)?.result),
		execute: async ({ endpoint, ...params }, _api, context) =>
			answered(
				(await chord(async (ctx) => {
					const call = { workflow: name, params };
					switch (spec.tick) {
						case "read":
							return (await getThingWith(EndpointKind, endpoint, "read", ctx)).look(call, ctx);
						case "inspect":
							return (await getThingWith(EndpointKind, endpoint, "inspect", ctx)).examine(call, ctx);
						case "operate":
							return (await getThingWith(EndpointKind, endpoint, "operate", ctx)).run(call, ctx);
					}
				}, context)) as { result: JsonValue },
			),
	});
}

function requestTool() {
	return defineTool({
		name: "request",
		description:
			"Sends one raw Portainer API request with the endpoint's key, for what no other tool covers. " +
			`Needs Admin on the endpoint. Answers \`{ status, body }\`. ${ENDPOINT_FROM}.`,
		parameters: obj({ endpoint: EndpointId, ...REQUEST_FIELDS }),
		structuredOutputSchema: RequestAnswer,
		subject: ({ path }) => ({ shown: path }),
		execute: async ({ endpoint, ...call }, _api, context) =>
			answered(
				(await chord(
					async (ctx) => (await getThingWith(EndpointKind, endpoint, "request", ctx)).send(call, ctx),
					context,
				)) as { status: number; body: JsonValue },
			),
	});
}
