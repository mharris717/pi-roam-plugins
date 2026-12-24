// This browser as a device of a Web Push channel: its permission, the channel's service worker and its subscription.

import type { PushId, SubscriptionInput } from "./contract.ts";
import { workerScope, workerUrl } from "./own.ts";

/** Why this browser couldn't be added. */
export type DeviceProblem = "pushUnsupported" | "pushDenied" | "pushFailed";

export type DeviceAnswer =
	| { readonly kind: "subscribed"; readonly subscription: SubscriptionInput }
	| { readonly kind: "problem"; readonly problem: DeviceProblem };

/** Whether this browser gets push notifications at this address. */
export function pushSupported(): boolean {
	return (
		window.isSecureContext &&
		"serviceWorker" in navigator &&
		"PushManager" in window &&
		typeof Notification !== "undefined"
	);
}

/**
 * How long a browser gets to register: one that can't reach its push service may never answer, and a new profile's
 * first time can take half a minute.
 */
export const SUBSCRIBE_MS = 60_000;

/** Subscribes this browser to channel `channel`, asking for permission: call it from a press. */
export async function subscribeDevice(channel: PushId, vapidKey: string): Promise<DeviceAnswer> {
	if (!pushSupported()) return { kind: "problem", problem: "pushUnsupported" };
	if ((await Notification.requestPermission()) !== "granted") return { kind: "problem", problem: "pushDenied" };
	const late = Promise.withResolvers<DeviceAnswer>();
	const timer = setTimeout(() => late.resolve({ kind: "problem", problem: "pushFailed" }), SUBSCRIBE_MS);
	try {
		return await Promise.race([subscribe(channel, vapidKey), late.promise]);
	} catch {
		return { kind: "problem", problem: "pushFailed" };
	} finally {
		clearTimeout(timer);
	}
}

async function subscribe(channel: PushId, vapidKey: string): Promise<DeviceAnswer> {
	const registration = await navigator.serviceWorker.register(workerUrl(channel), { scope: workerScope(channel) });
	await active(registration);
	// One left from before may be another key's, or one the push service has ended: a new one replaces it.
	await (await registration.pushManager.getSubscription())?.unsubscribe();
	const subscription = await registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: bytesOf(vapidKey),
	});
	const { endpoint, keys } = subscription.toJSON();
	if (endpoint === undefined || keys?.p256dh === undefined || keys.auth === undefined)
		return { kind: "problem", problem: "pushFailed" };
	return { kind: "subscribed", subscription: { endpoint, p256dh: keys.p256dh, auth: keys.auth } };
}

/** Waits until `registration` has an active worker, which a subscription needs. */
async function active(registration: ServiceWorkerRegistration): Promise<void> {
	const worker = registration.active ?? registration.waiting ?? registration.installing;
	if (worker === null || worker.state === "activated") return;
	await new Promise<void>((resolve, reject) => {
		const check = () => {
			if (worker.state !== "activated" && worker.state !== "redundant") return;
			worker.removeEventListener("statechange", check);
			if (worker.state === "activated") resolve();
			else reject(new Error("notify: the service worker didn't start"));
		};
		worker.addEventListener("statechange", check);
		check();
	});
}

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
	const text = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
	return Uint8Array.from(text, (letter) => letter.charCodeAt(0));
}

/** The browsers told apart, the more particular first: most name Chrome or Safari too. */
const BROWSERS: readonly (readonly [mark: string, name: string])[] = [
	["Edg", "Edge"],
	["OPR/", "Opera"],
	["Firefox/", "Firefox"],
	["FxiOS", "Firefox"],
	["CriOS", "Chrome"],
	["Chrome/", "Chrome"],
	["Safari/", "Safari"],
];
const SYSTEMS: readonly (readonly [mark: string, name: string])[] = [
	["iPhone", "iPhone"],
	["iPad", "iPad"],
	["Android", "Android"],
	["Windows", "Windows"],
	["Mac OS X", "Mac"],
	["CrOS", "ChromeOS"],
	["Linux", "Linux"],
];

/** What to call the browser of `userAgent`: "Chrome on Android". */
export function deviceLabel(userAgent: string): string {
	const named = (marks: typeof BROWSERS) => marks.find(([mark]) => userAgent.includes(mark))?.[1];
	const browser = named(BROWSERS) ?? "Browser";
	const system = named(SYSTEMS);
	return system === undefined ? browser : `${browser} on ${system}`;
}
