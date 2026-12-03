import { useEffect, useEffectEvent, useState } from "react";

import { latestOrganization, organizationEvent } from "./chat-organization";
import { feedSchema, chatSchema, type Chat, type Completion } from "./chat-schemas";
import { isExpired, request } from "./request";
import { latestRead, readEvent, viewedSchema } from "./sidebar-status";
import { useCompletionSound } from "./sound";
import { useSystemNotifications } from "./system-notifications";

export type Toast = Completion & { title: string; publicChatID: string };

export function notificationTitle(kind: Completion["Kind"]) {
  return {
    "turn.completed": "Work complete",
    "turn.failed": "Chat failed",
    "notification.question": "Answer needed",
    "notification.approval": "Approval needed",
  }[kind];
}

function stillRelevant(event: Completion, chat: Chat | undefined) {
  if (!chat) return false;
  if (event.Kind === "notification.question") return chat.Status === "waiting";
  if (event.Kind === "notification.approval") {
    return chat.Status === "waiting" || chat.Status === "working";
  }
  if (event.Kind === "turn.failed") return chat.Status === "failed";
  return true;
}

/**
 * Polls the app-wide feed that supplies both the chat list and alerts. The cursor
 * survives navigation and connection failures, but each fresh page skips earlier notifications.
 * Chat feed state resets when `authenticated` changes.
 */
export function useNotifications(authenticated: boolean, sound: boolean, onExpired: () => void) {
  const [chats, setChats] = useState<Chat[]>();
  const [error, setError] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const audio = useCompletionSound(sound);
  const system = useSystemNotifications();
  const notify = useEffectEvent(async (event: Toast) => {
    const href = `/#chats/${encodeURIComponent(event.publicChatID)}`;
    if (
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      window.location.hash === href.slice(1)
    ) {
      return;
    }
    try {
      await system.show({
        title: notificationTitle(event.Kind),
        body: event.title,
        tag: `flora-${event.ChatID}`,
        href,
      });
    } catch {
      /* Settings displays delivery errors. */
    }
  });
  const play = useEffectEvent(audio.play);
  const expire = useEffectEvent(onExpired);
  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    let loading = false;
    let cursor: number | undefined;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const feed = await request(
          feedSchema,
          cursor === undefined ? "notifications" : `notifications?after=${cursor}`,
        );
        if (!active) return;
        const fresh = (feed.notifications ?? feed.completions).filter(
          (e) => e.Sequence > (cursor ?? feed.cursor),
        );
        cursor = feed.cursor;
        setChats((saved) =>
          feed.chats.map((chat) =>
            latestRead(
              latestOrganization(
                chat,
                saved?.find((row) => row.ID === chat.ID),
              ),
              saved?.find((row) => row.ID === chat.ID),
            ),
          ),
        );
        setError("");
        setToasts((rows) =>
          rows.filter((event) =>
            stillRelevant(
              event,
              feed.chats.find((chat) => chat.ID === event.ChatID),
            ),
          ),
        );
        if (fresh.length === 0) return;
        const latest = new Map(fresh.map((event) => [event.ChatID, event]));
        const completed = [...latest.values()].flatMap((event) => {
          const chat = feed.chats.find((row) => row.ID === event.ChatID);
          return chat ? [{ ...event, title: chat.Title, publicChatID: chat.PublicID }] : [];
        });
        setToasts((rows) => [...rows.filter((event) => !latest.has(event.ChatID)), ...completed]);
        if (completed.length > 0) play();
        for (const event of completed) void notify(event);
      } catch (error_) {
        if (!active) return;
        setError(
          "Chat updates and completion notifications disconnected. Reconnecting automatically…",
        );
        if (isExpired(error_)) expire();
      } finally {
        loading = false;
      }
    };
    const organize = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const parsed = chatSchema.safeParse(event.detail);
      if (!parsed.success) return;
      const chat = parsed.data;
      setChats((rows) => {
        const saved = rows ?? [];
        if (!saved.some((row) => row.ID === chat.ID)) return [...saved, chat];
        return saved.map((row) =>
          row.ID === chat.ID ? latestRead(latestOrganization(chat, row), row) : row,
        );
      });
    };
    const read = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const parsed = viewedSchema.array().safeParse(event.detail);
      if (!parsed.success) return;
      const positions = new Map(parsed.data.map((item) => [item.chatID, item.revision]));
      setChats((rows) =>
        rows?.map((chat) => ({
          ...chat,
          LastViewedRevision: Math.max(chat.LastViewedRevision ?? 0, positions.get(chat.ID) ?? 0),
        })),
      );
    };
    window.addEventListener(readEvent, read);
    window.addEventListener(organizationEvent, organize);
    void load();
    const timer = setInterval(() => {
      void load();
    }, 1000);
    return () => {
      active = false;
      window.removeEventListener(readEvent, read);
      window.removeEventListener(organizationEvent, organize);
      clearInterval(timer);
      setChats(undefined);
      setToasts([]);
      setError("");
    };
  }, [authenticated]);

  function dismiss(sequence: number) {
    setToasts((rows) => rows.filter((row) => row.Sequence !== sequence));
  }
  return { chats, error, toasts, dismiss, audio, system };
}
