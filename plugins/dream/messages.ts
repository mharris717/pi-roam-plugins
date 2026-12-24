// Dream's words, for people (sentence case per Pi Roam `docs/names.md`).

import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { dreamPlugin } from "./plugin.ts";

const WHEN = { dateStyle: "medium", timeStyle: "short" } as const;

export const messages = dreamPlugin.messages({
	en: {
		kindTitle: "Dream notes",
		view: "Notes",
		tickRead: "Read",
		tickRun: "Dream",
		tickEdit: "Edit",

		// Refusals
		sourceStale: (path: string) => `${path} changed since it was cited. Search again.`,
		noPassage: "That passage doesn't exist.",
		folderUnreadable: (why: string) => `The notes folder can't be read: ${why}`,
		alreadyDreaming: "A Dream is under way already.",
		peopleOnly: "Only a person can turn on nightly Dreams.",

		// Settings
		settingsNote:
			"Agents here search the Markdown in this folder. A Dream reads recent sessions below this place and writes what matters into the notes.",
		folder: "Notes folder",
		chooseFolder: "Choose a folder",
		folderMissing: "Choose the notes folder.",
		nightly: "Dream every night",
		nightlyNote: "Runs as you: it reads the sessions here that you can read. Private sessions are left out.",
		nightlyAt: "Time",
		nightlyAtNote: "On the server's clock.",
		days: "Sessions from the last",
		dayCount: (days: number) => (days === 1 ? "1 day" : `${days} days`),

		modelNote: "Without a model, a Dream uses the one new sessions here start with.",

		// The view
		dreamNow: "Dream now",
		stop: "Stop",
		undo: "Undo",
		undoTitle: "Undo the last Dream's changes?",
		undoText: "Notes go back to what they were before it. A note changed since stays as it is.",
		kept: (paths: string) => `Changed since, so left as they are: ${paths}`,
		rebuild: "Rebuild index",
		openSession: "Open the Dream session",
		phaseOrient: "Reading the notes",
		phaseSignal: "Reading recent sessions",
		phaseConsolidate: "Consolidating",
		phasePrune: "Writing the notes",
		idle: "No Dream yet",
		idleNote: "Dream now, or turn on nightly Dreams in the settings.",
		idleNightly: "The first one runs at the time below, or press Dream now.",
		done: (at: number) => `Dreamed ${formatTime(at, WHEN)}`,
		undone: (at: number) => `Undone: the Dream of ${formatTime(at, WHEN)}`,
		skipped: (at: number) => `Skipped ${formatTime(at, WHEN)}`,
		failed: (at: number) => `Failed ${formatTime(at, WHEN)}`,
		stoppedAt: (at: number) => `Stopped ${formatTime(at, WHEN)}`,
		byHand: "By hand",
		byNight: "Nightly",
		dreamsHeading: "Dreams",
		startedBy: "Started",
		sessionsRead: "Sessions read",
		sessionsWaiting: "Sessions left for the next Dream",
		notesWritten: "Notes written",
		notesPruned: "Notes pruned",
		refusedHeading: "Changes left out",
		lastDream: "Last finished Dream",
		never: "Never",
		nextDream: "Next nightly Dream",
		off: "Off",
		indexHeading: "Index",
		indexedNotes: "Notes indexed",
		indexedPassages: "Passages",
		indexedSize: "Size",
		skippedFiles: "Files left out",
		skippedFilesNote: "Larger than 1 MB, unreadable, or past 5,000 files.",
		checkedAt: "Last checked",
		searchHeading: "Search the notes",
		searchLabel: "Search",
		searchPlaceholder: "Words to find",
		noResults: "Nothing matches.",
		lines: (path: string, start: number, end: number) =>
			start === end ? `${path}, line ${start}` : `${path}, lines ${start} to ${end}`,
		when: (at: number) => formatTime(at, WHEN),
		count: (count: number) => formatNumber(count),
		size: (bytes: number) => `${formatNumber(bytes / 1024, { maximumFractionDigits: 1 })} KB`,

		// Why a Dream was skipped or failed
		causeQuiet: "No session said anything new.",
		causeNoFolder: "The notes folder can't be read.",
		causeNoAccess: "The person it runs for may no longer Dream here.",
		causeNoModel: "There is no model here to dream with. Choose one in the settings.",
		causeModelFailed: "The model didn't answer. The Dream session says why.",
		causeTimedOut: "The model took more than 30 minutes.",
		causeBadAnswer: "The model's answer had no notes in the form Dream reads. No note was changed.",
		causeInterrupted: "The server stopped while it ran.",
		causeStopped: "It was stopped before it was done.",
		causeFailed: "Something went wrong.",

		cardQuery: "Searched Dream notes",
		cardQueryNow: "Searching Dream notes",
		cardGet: "Read a passage of Dream notes",
		cardGetNow: "Reading a passage of Dream notes",
	},
});
