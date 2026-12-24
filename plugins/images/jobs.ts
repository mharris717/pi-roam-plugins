// What the image thread can be asked: one job a thread, its answer the thread's only message.
import type { ImageEngine } from "./engine.ts";
import { answerLaid, type LayJob, type LayMade, type RegionJob, type RegionMade, regionFound } from "./inpaint-job.ts";
import { type ProcessJob, type ProcessMade, processed } from "./process-job.ts";

export type ImageJob = ProcessJob | RegionJob | LayJob;
export type ImageMade = ProcessMade | RegionMade | LayMade;
/** What job `J` makes. */
export type MadeBy<J extends ImageJob> = J extends ProcessJob
	? ProcessMade
	: J extends RegionJob
		? RegionMade
		: LayMade;

export function doJob(engine: ImageEngine, job: ImageJob): Promise<ImageMade> {
	switch (job.kind) {
		case "process":
			return processed(engine, job);
		case "region":
			return regionFound(engine, job);
		case "lay":
			return answerLaid(engine, job);
	}
}
