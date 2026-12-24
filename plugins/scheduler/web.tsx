// The scheduler plugin's web facet: a task's screen and make step, the Schedules pane of a session, and how a
// scheduled prompt shows in a transcript.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { toolCards } from "./cards.ts";
import { ScheduledPrompt, TaskKind, TaskView } from "./contract.ts";
import { SchedulesPane } from "./contract.web.ts";
import { SchedulerIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { PromptEntry } from "./prompt-entry.tsx";
import { SchedulesPane as SchedulesPaneView } from "./schedules-pane.tsx";
import { TaskMake } from "./task-fields.tsx";
import { TASK_READ, TaskScreen } from "./task-view.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	toolCards(self);
	thingPage(self, TaskKind, {
		title: messages.message("kindTitle"),
		icon: SchedulerIcon,
		make: { component: TaskMake },
		views: [{ id: TaskView, title: messages.message("view"), area: "main", component: TaskScreen, read: TASK_READ }],
	});
	self.contribute(SessionParts, [
		sidePart({
			token: SchedulesPane,
			title: messages.message("paneTitle"),
			icon: SchedulerIcon,
			component: SchedulesPaneView,
		}),
	]);
	entryRenderer(self, ScheduledPrompt, PromptEntry);
});
