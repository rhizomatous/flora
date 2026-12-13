import { createContext, useContext } from "react";

import type { Message } from "./chat-schemas";
import type { Pull, PullSummary } from "./pull-schemas";

export function referencePullURL({ repository, number }: { repository: string; number: number }) {
  return `https://github.com/${repository.toLowerCase()}/pull/${number}`;
}

export const ChatPullContext = createContext<PullSummary | undefined>(undefined);

export function useLinkedPull(href: string | undefined) {
  const summary = useContext(ChatPullContext);
  const match =
    /^https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/pull\/([1-9][0-9]*)(?:[/?#]|$)/i.exec(
      href ?? "",
    );
  if (!match) return;
  const canonical = `https://github.com/${match[1]}/pull/${match[2]}`.toLowerCase();
  return summary?.items.find((pull) => pull.url.toLowerCase() === canonical);
}

export type PullTabSources = { pulls: PullSummary | undefined; messages: Message[] };
export type PullTab = Pull & { referencedRepository?: string };

// Mentions can point to PRs outside this chat's linked PR list. Only include
// them in open tabs, and prefer the linked PR's checks and metadata when available.
export function openPullTabs(urls: string[], { pulls, messages }: PullTabSources) {
  const tabs = new Map<string, PullTab>();
  for (const pull of pulls?.items ?? []) {
    if (urls.includes(pull.url)) tabs.set(pull.url, pull);
  }
  if (tabs.size < urls.length) {
    for (const message of messages) {
      for (const ref of message.Payload.references ?? []) {
        if (ref.kind !== "pr") continue;
        const url = referencePullURL(ref);
        if (!urls.includes(url) || tabs.has(url)) continue;
        tabs.set(url, {
          url,
          number: ref.number,
          repository: ref.repository,
          referencedRepository: ref.repository,
          draft: ref.status === "draft",
          state: ref.status === "draft" ? "open" : (ref.status ?? "unknown"),
        });
      }
    }
  }
  return [...tabs.values()];
}
