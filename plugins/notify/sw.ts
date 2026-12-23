// The service worker a Web Push channel's devices run: shows what arrives and opens the session it is about. Served
// from the channel's own scope (`workerScope`), beside Pi Roam's own worker, and controls no page.

export const SERVICE_WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
	let note = {};
	try {
		note = event.data ? event.data.json() : {};
	} catch {}
	event.waitUntil(
		self.registration.showNotification(String(note.title || "Pi Roam"), {
			body: String(note.message || ""),
			icon: "/icons/icon-192.png",
			tag: note.tag || undefined,
			renotify: Boolean(note.tag),
			requireInteraction: note.priority === "high",
			silent: note.priority === "low",
			data: { path: typeof note.path === "string" ? note.path : "/" },
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const url = new URL(event.notification.data?.path || "/", self.location.origin);
	if (url.origin !== self.location.origin) return;
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			const open = windows.find((client) => client.url === url.href);
			if (open) return open.focus();
			return self.clients.openWindow(url.href);
		})(),
	);
});
`;
