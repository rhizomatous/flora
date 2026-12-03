/// <reference lib="webworker" />

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- This entry is bundled only as a service worker.
export const worker = globalThis as unknown as ServiceWorkerGlobalScope;

worker.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data: unknown = event.notification.data;
  if (
    typeof data !== "object" ||
    data === null ||
    !("href" in data) ||
    typeof data.href !== "string"
  ) {
    return;
  }
  const url = new URL(data.href, worker.location.origin);
  if (
    url.origin !== worker.location.origin ||
    !(url.hash === "#chats" || url.hash.startsWith("#chats/"))
  ) {
    return;
  }
  event.waitUntil(openChat(url.href));
});

async function openChat(href: string) {
  const windows = await worker.clients.matchAll({ type: "window", includeUncontrolled: true });
  const existing = windows.find((client) => new URL(client.url).origin === worker.location.origin);
  if (existing) {
    await existing.navigate(href);
    await existing.focus();
  } else {
    await worker.clients.openWindow(href);
  }
}
