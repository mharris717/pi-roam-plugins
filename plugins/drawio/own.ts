// Names only this plugin's facets share.

/** The MIME type of the diagram files' extensions. */
export const DIAGRAM_TYPES = ["drawio", "dio"].map((extension) => ({
	extension,
	type: "application/vnd.jgraph.mxfile",
}));

/** The most characters of XML the tools and the viewer read. */
export const DIAGRAM_MAX = 16 * 1024 * 1024;
