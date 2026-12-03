import { useEffect, useRef, useState } from "react";

// oxlint-disable-next-line import/default -- Vite supplies the worker bundle URL as a virtual default export.
import workerURL from "./notification-worker.ts?worker&url";

const preferenceKey = "flora-system-notifications";

function preference() {
  try {
    return localStorage.getItem(preferenceKey) === "true";
  } catch {
    return false;
  }
}
function permission() {
  return typeof Notification === "undefined" ? "default" : Notification.permission;
}

async function registration() {
  const registered = await navigator.serviceWorker.register(workerURL);
  if (registered.active) return registered;
  const installing = registered.installing ?? registered.waiting;
  if (!installing) throw new Error("Notification service is unavailable.");
  await new Promise<void>((resolve, reject) => {
    function changed() {
      if (installing?.state === "activated" || installing?.state === "redundant") {
        installing.removeEventListener("statechange", changed);
        if (installing.state === "activated") resolve();
        else reject(new Error("Notification service could not start."));
      }
    }
    installing.addEventListener("statechange", changed);
    changed();
  });
  return registered;
}

export function useSystemNotifications() {
  const supported =
    typeof Notification !== "undefined" && window.isSecureContext && "serviceWorker" in navigator;
  const [selected, setSelected] = useState(preference);
  const [access, setAccess] = useState(permission);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const service = useRef<Promise<ServiceWorkerRegistration> | undefined>(undefined);
  const enabled = supported && selected && access === "granted";

  useEffect(() => {
    function refresh() {
      setAccess(permission());
      setSelected(preference());
    }
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function change(next: boolean) {
    setBusy(true);
    setError("");
    try {
      if (next) {
        await Notification.requestPermission();
        const granted = permission();
        setAccess(granted);
        if (granted !== "granted") {
          if (granted === "denied") {
            setError("Allow notifications in your browser’s site settings.");
          }
          return;
        }
        service.current ??= registration();
        await service.current;
      }
      localStorage.setItem(preferenceKey, String(next));
      setSelected(next);
    } catch {
      service.current = undefined;
      setError("Could not update system notifications. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function show({
    title,
    body,
    tag,
    href,
  }: {
    title: string;
    body: string;
    tag: string;
    href: string;
  }) {
    if (!supported || !selected) return;
    const current = permission();
    setAccess(current);
    if (current !== "granted") {
      const message = "Allow notifications in your browser’s site settings.";
      setError(message);
      throw new Error(message);
    }
    try {
      service.current ??= registration();
      const ready = await service.current;
      if (!preference()) return;
      await ready.showNotification(title, { body, tag, silent: true, data: { href } });
      setError("");
    } catch {
      service.current = undefined;
      setError("Could not send a system notification. Try again.");
      throw new Error("Could not send a system notification. Try again.");
    }
  }

  return { enabled, supported, permission: access, busy, error, change, show };
}

export type SystemNotifications = ReturnType<typeof useSystemNotifications>;
