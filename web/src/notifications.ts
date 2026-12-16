import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";

import { latestOrganization, organizationEvent } from "./chat-organization";
import { feedSchema, chatSchema, type Chat, type Completion } from "./chat-schemas";
import { isExpired, request } from "./request";
import { latestRead, readEvent, viewedSchema } from "./sidebar-status";
import { useCompletionSound } from "./sound";
import { useSystemNotifications } from "./system-notifications";

type ChatNotification = Completion & { title: string; publicChatID: string };

export function notificationTitle(kind: Completion["Kind"]) {
  return {
    "turn.completed": "Work complete",
    "turn.failed": "Chat failed",
    "notification.question": "Answer needed",
    "notification.approval": "Approval needed",
    "notification.ci.passed": "CI passed",
    "notification.ci.attention": "CI needs attention",
  }[kind];
}

/**
 * Polls the app-wide feed that supplies both the chat list and alerts. The cursor
 * survives navigation and connection failures, but each fresh page skips earlier notifications.
 * Chat feed state resets when `authenticated` changes.
 */
export function useNotifications(authenticated: boolean, sound: boolean, onExpired: () => void) {
  const [chats, setChats] = useState<Chat[]>();
  const [error, setError] = useState("");
  const reload = useRef<(() => Promise<void>) | undefined>(undefined);
  const retry = useCallback(() => {
    void reload.current?.();
  }, []);
  const audio = useCompletionSound(sound);
  const system = useSystemNotifications();
  const notify = useEffectEvent(async (event: ChatNotification) => {
    const href = `/#chats/${encodeURIComponent(event.publicChatID)}`;
    const ci = event.Kind.startsWith("notification.ci.");
    const number = event.Payload?.url?.split("/").at(-1);
    const title =
      notificationTitle(event.Kind) + (ci && number !== undefined ? ` on PR #${number}` : "");
    if (ci && document.visibilityState === "visible") {
      toast(title, {
        description: event.Payload?.reason ?? event.title,
        action: {
          label: "Open chat",
          onClick: () => {
            window.location.hash = href.slice(1);
          },
        },
      });
    }
    if (
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      window.location.hash === href.slice(1)
    ) {
      return;
    }
    try {
      await system.show({
        title,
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
        if (fresh.length === 0) return;
        const latest = new Map(fresh.map((event) => [event.ChatID, event]));
        const completed = [...latest.values()].flatMap((event) => {
          const chat = feed.chats.find((row) => row.ID === event.ChatID);
          return chat ? [{ ...event, title: chat.Title, publicChatID: chat.PublicID }] : [];
        });
        if (completed.length > 0) play();
        for (const event of completed) void notify(event);
      } catch (error_) {
        if (!active) return;
        setError("Live updates unavailable");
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
    reload.current = load;
    void load();
    const timer = setInterval(() => {
      void load();
    }, 1000);
    return () => {
      active = false;
      reload.current = undefined;
      window.removeEventListener(readEvent, read);
      window.removeEventListener(organizationEvent, organize);
      clearInterval(timer);
      setChats(undefined);
      setError("");
    };
  }, [authenticated]);

  return { chats, error, audio, system, retry };
}
