// The Draw.io plugin's texts people see: the viewer's name and status line, and its tools kind's Settings.

import { drawioPlugin } from "./plugin.ts";

/** The Draw.io plugin's texts, by key. */
export const messages = drawioPlugin.messages({
	en: {
		viewer: "Diagram",
		saved: "Saved",
		saving: "Saving…",
		viewOnly: "View only",
		opening: "Opening the diagram editor…",
		gone: "The file is gone. Your changes are kept here until it is back.",
		broken: (why: string) => `The file is not a diagram that can be read: ${why}`,
		failed: (why: string) => `Not saved: ${why}`,
		viewFailed: (why: string) => `The diagram can't be followed: ${why}`,
		retry: "Try again",
		refused: "The server refused the file.",
		noAnswer: "The diagram editor doesn't answer.",
		noEditor: (origin: string) =>
			`The diagram editor at ${origin} doesn't answer. Switch the viewer to Source to read the file, or have the ` +
			"server's owner point PI_ROAM_DRAWIO_URL at a copy of draw.io this browser reaches.",
		noImage: "The picture can't be shown.",
		editorTitle: (name: string) => `Diagram ${name}`,
		kindTitle: "Draw.io",
		toolsNote: "Agents can check and outline draw.io diagrams they write.",
		toolsHidden: "Disabled here: agents here and below get no diagram tools.",
		toolValidate: "Check diagram XML",
		toolInspect: "Outline pages, shapes and connectors",
	},
	de: {
		viewer: "Diagramm",
		saved: "Gespeichert",
		saving: "Speichert…",
		viewOnly: "Nur Ansicht",
		opening: "Der Diagrammeditor wird geöffnet…",
		gone: "Die Datei ist weg. Deine Änderungen bleiben hier, bis sie wieder da ist.",
		broken: (why: string) => `Die Datei ist kein lesbares Diagramm: ${why}`,
		failed: (why: string) => `Nicht gespeichert: ${why}`,
		viewFailed: (why: string) => `Dem Diagramm kann nicht gefolgt werden: ${why}`,
		retry: "Erneut versuchen",
		refused: "Der Server hat die Datei abgelehnt.",
		noAnswer: "Der Diagrammeditor antwortet nicht.",
		noEditor: (origin: string) =>
			`Der Diagrammeditor unter ${origin} antwortet nicht. Zeige die Quelle der Datei, oder lass den Besitzer des ` +
			"Servers PI_ROAM_DRAWIO_URL auf eine Kopie von draw.io setzen, die dieser Browser erreicht.",
		noImage: "Das Bild kann nicht angezeigt werden.",
		editorTitle: (name: string) => `Diagramm ${name}`,
		kindTitle: "Draw.io",
		toolsNote: "Agenten können draw.io-Diagramme prüfen und gliedern, die sie schreiben.",
		toolsHidden: "Hier deaktiviert: Agenten hier und darunter bekommen keine Diagrammwerkzeuge.",
		toolValidate: "Diagramm-XML prüfen",
		toolInspect: "Seiten, Formen und Verbinder auflisten",
	},
});
