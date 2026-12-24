// The Draw.io plugin on a session's worker: the agents' diagram tools (`rcarmo__drawio__diagram__validate`,
// `rcarmo__drawio__diagram__inspect`), each while its switch is on. Agents read and write the files themselves, with the
// tools they have; these say whether the XML draws as meant and what is on it. Both only read what they are given.

import {
	agentTool,
	arr,
	bool,
	defineFacet,
	described,
	int,
	lit,
	num,
	obj,
	oneOf,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { inspect, validate } from "./check.ts";
import { DIAGRAM_SWITCHES, DiagramKind } from "./contract.ts";
import { DIAGRAM_MAX } from "./own.ts";

/** The namespace's one line in every request's `codemode` section. */
const DESCRIPTION = "Checks and outlines draw.io diagrams (.drawio, .dio, .drawio.svg): mxGraph XML.";

/** What both tools need, on demand; code mode drops it past 400 characters. */
const INSTRUCTIONS =
	"Write uncompressed XML: <mxfile><diagram id name><mxGraphModel><root><mxCell id=0/><mxCell id=1 parent=0/>, then " +
	"shapes (vertex=1 parent=1, an mxGeometry x y width height as=geometry) and connectors (edge=1 parent=1 source " +
	"target, an mxGeometry relative=1 as=geometry). Keep ids when editing: people edit the same file live. Validate " +
	"before you write a file.";

export default defineFacet((_host, self) => {
	switchedTools(self, DiagramKind, [validateTool(), inspectTool()]);
	switchesTools(self, DiagramKind, {
		description: DESCRIPTION,
		instructions: INSTRUCTIONS,
		names: DIAGRAM_SWITCHES,
		seed: "Draw.io",
	});
});

const Xml = described(
	str({ max: DIAGRAM_MAX }),
	"The diagram's text: a .drawio or .dio file's, an .svg's holding a diagram, or a bare <mxGraphModel>.",
);

const VerdictAnswer = obj({
	valid: bool(),
	pages: int({ min: 0 }),
	shapes: int({ min: 0 }),
	connectors: int({ min: 0 }),
	findings: arr(
		obj({
			level: oneOf("error", "warning"),
			message: str(),
			line: opt(int({ min: 1 })),
			page: opt(str()),
			cell: opt(str()),
		}),
	),
	more: int({ min: 0 }),
});

function validateTool() {
	return defineTool({
		name: agentTool(DiagramKind.name, "validate"),
		description:
			"Checks a draw.io diagram's XML: well-formed, its pages, cell ids, parents, geometry and connectors' ends. " +
			"`valid` is false for errors draw.io refuses or drops cells for; each finding has its line, page and cell. " +
			"In an SVG or a compressed page, lines count within the diagram's own XML.",
		parameters: obj({ xml: Xml }),
		structuredOutputSchema: VerdictAnswer,
		replay: "safe",
		execute: async ({ xml }) => {
			const verdict = await validate(xml);
			return answered({ ...verdict, findings: [...verdict.findings] });
		},
	});
}

const OutlineAnswer = obj({
	kind: lit("diagram"),
	pages: arr(
		obj({
			id: str(),
			name: str(),
			layers: arr(obj({ id: str(), name: str() })),
			shapes: arr(
				obj({
					id: str(),
					label: str(),
					parent: str(),
					x: num(),
					y: num(),
					width: num(),
					height: num(),
					style: str(),
				}),
			),
			connectors: arr(obj({ id: str(), label: str(), source: opt(str()), target: opt(str()) })),
			more: int({ min: 0 }),
		}),
	),
});

function inspectTool() {
	return defineTool({
		name: agentTool(DiagramKind.name, "inspect"),
		description:
			"Outlines a draw.io diagram, compressed ones too: each page's layers, shapes (label, place, size, style) and " +
			"connectors (label, source, target), at most 500 cells a page (`more` counts the rest). Return only what you " +
			"need from it. Fails with the line for XML that can't be read.",
		parameters: obj({ xml: Xml }),
		structuredOutputSchema: OutlineAnswer,
		replay: "safe",
		execute: async ({ xml }) =>
			answered({
				kind: "diagram" as const,
				pages: (await inspect(xml)).map((page) => ({
					...page,
					layers: [...page.layers],
					shapes: [...page.shapes],
					connectors: [...page.connectors],
				})),
			}),
	});
}
