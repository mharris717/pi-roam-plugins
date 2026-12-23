// Server facet for `rcarmo.sample`: persists a versioned integer value per counter thing.
import { defineFacet, int } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CounterKind } from "./contract.ts";
import { samplePlugin } from "./plugin.ts";

const Count = samplePlugin.thingValue(CounterKind, "count", { version: 1, schema: int(), empty: 0 });

export default defineFacet((host) => {
	thingServer(host, CounterKind, {
		values: [Count],
		implement: ({ thing, self }) => {
			const count = Count.at(self, thing);
			return {
				count: () => count.value,
				increment: (ctx) => count.update((n) => n + 1, ctx),
			};
		},
	});
});
