// Web facet for `rcarmo.sample`: registers the counter's view and translations.
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type ThingViewProps, thingPage, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { CounterKind, CounterView } from "./contract.ts";
import { SampleIcon } from "./icon.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, CounterKind, {
		title: messages.message("kindTitle"),
		icon: SampleIcon,
		views: [
			{ id: CounterView, title: messages.message("view"), area: "main", component: CounterScreen, read: ["count"] },
		],
	});
	self.contribute(Translations, messages.translations);
});

function CounterScreen({ held }: ThingViewProps<typeof CounterKind, ["count"]>) {
	const { count } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	return (
		<Stack gap="small">
			<SampleIcon size={28} />
			<Text data-counter-count={count}>{count}</Text>
			{write !== undefined && (
				<Button
					data-counter-increment
					pending={action.pending}
					onClick={() => action.run((ctx) => write.increment(ctx))}
				>
					{t("increment")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
