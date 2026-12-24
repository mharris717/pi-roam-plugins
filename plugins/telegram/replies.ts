// What the bot says in Telegram for itself, apart from an agent's answers: plain text, no markup.

export const replies = {
	start: (chat: number, topic: number) =>
		`This chat's id is ${chat}${topic === 0 ? "" : `, this topic's ${topic}`}.\n\n` +
		"It isn't linked to a session yet. Link it in Pi Roam, in the Telegram bot's settings.",
	startLinked: (chat: number, topic: number) =>
		`This chat's id is ${chat}${topic === 0 ? "" : `, this topic's ${topic}`}.\n\n` +
		"It is linked to a Pi Roam session: write here and the agent gets it. /stop stops what the agent is doing.",
	notLinked: "This chat isn't linked to a session. Link it in Pi Roam, in the Telegram bot's settings.",
	stopped: "Stopped.",
	nothingToStop: "Nothing is running.",
	noAccess: "Whoever linked this chat may no longer send to the session, so your message wasn't delivered.",
	sessionUnavailable: "The session can't be reached (it may be archived), so your message wasn't delivered.",
	asks: (question: string, choices: readonly string[]) =>
		[`The agent asks: ${question}`, choices.map((choice) => `• ${choice}`).join("\n"), "Write your answer here."]
			.filter((part) => part !== "")
			.join("\n\n"),
	asksInRoam: "The agent is waiting for someone's answer in Pi Roam. Open the session's request there.",
	commandStop: "Stop what the agent is doing",
	commandId: "Show this chat's id and whether it is linked",
	noAnswer: "The agent finished without an answer.",
	cutOff: "(The answer reached the model's length limit and was cut off here.)",
	runFailed: "The agent's run failed. Open the session in Pi Roam to see why.",
	runStopped: "The agent was stopped before it answered.",
	fileTooBig: (name: string) => `${name} is over Telegram's 20 MB limit for bots, so the agent didn't get it.`,
	fileFailed: (name: string) => `${name} couldn't be passed on, so the agent didn't get it.`,
	fileNoMachine: (name: string) => `The session works on no machine, so the agent didn't get ${name}.`,
	outFileFailed: (name: string) => `(${name} couldn't be sent here.)`,
	unsupported: "Only text, photos and files are passed on.",
} as const;
