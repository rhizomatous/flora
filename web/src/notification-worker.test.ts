import { afterEach, expect, test, vi } from "vitest";

type Click = {
  notification: { data: unknown; close: () => void };
  waitUntil: (work: Promise<unknown>) => void;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("notification clicks focus the existing app on the requested chat", async () => {
  let click: ((event: Click) => void) | undefined;
  const client = {
    url: "https://flora.test/#settings",
    navigate: vi.fn().mockResolvedValue(null),
    focus: vi.fn().mockResolvedValue(null),
  };
  const openWindow = vi.fn();
  vi.stubGlobal("addEventListener", (_name: string, listener: (event: Click) => void) => {
    click = listener;
  });
  vi.stubGlobal("location", { origin: "https://flora.test" });
  vi.stubGlobal("clients", { matchAll: vi.fn().mockResolvedValue([client]), openWindow });
  await import("./notification-worker");
  const pending: Promise<unknown>[] = [];
  const close = vi.fn<() => void>();
  click?.({
    notification: { data: { href: "/#chats/FLOR-12" }, close },
    waitUntil: (work) => {
      pending.push(work);
    },
  });
  await Promise.all(pending);
  expect(client.navigate).toHaveBeenCalledWith("https://flora.test/#chats/FLOR-12");
  expect(client.focus).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(openWindow).not.toHaveBeenCalled();
});

test("notification clicks open a new app window and reject external destinations", async () => {
  let click: ((event: Click) => void) | undefined;
  const openWindow = vi.fn().mockResolvedValue(null);
  vi.stubGlobal("addEventListener", (_name: string, listener: (event: Click) => void) => {
    click = listener;
  });
  vi.stubGlobal("location", { origin: "https://flora.test" });
  vi.stubGlobal("clients", { matchAll: vi.fn().mockResolvedValue([]), openWindow });
  await import("./notification-worker");
  const pending: Promise<unknown>[] = [];
  for (const href of ["https://example.test/#chats/FLOR-12", "/#settings", "/#chats/FLOR-12"]) {
    click?.({
      notification: { data: { href }, close: vi.fn<() => void>() },
      waitUntil: (work) => {
        pending.push(work);
      },
    });
  }
  await Promise.all(pending);
  expect(openWindow).toHaveBeenCalledExactlyOnceWith("https://flora.test/#chats/FLOR-12");
});
