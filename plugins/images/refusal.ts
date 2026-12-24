// What the image tools refuse, in words the agent can act on. No imports: the image thread throws it too.

/** A refused call and why; the tools answer it as `rcarmo.images.refused` (`tools.ts`). */
export class ImageRefusal extends Error {
	readonly why: string;
	constructor(why: string) {
		super(`images: ${why}`);
		this.why = why;
	}
}
