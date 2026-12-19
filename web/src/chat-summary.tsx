import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import {
  ScrollArea,
  Popover,
  PopoverContent,
  PopoverTrigger,
  TreeStructureIcon,
} from "@flora/florets";

import { ChatModelSummary } from "./chat-model-summary";
import type { Chat } from "./chat-schemas";
import { chatStatus } from "./chat-status";
import { ModelIcon } from "./model-icon";
import { modelDisplayName } from "./model-label";
import { PullCount, PullList } from "./pull-links";
import type { PullSummary } from "./pull-schemas";
import { formatDuration } from "./transcript";

type SummaryProps = {
  chat: Chat | undefined;
  title: string;
  projectLink?: ReactNode;
  pulls: PullSummary | undefined;
  now?: number;
  sidebar?: boolean;
};

/** Title and sidebar previews show the same saved identity and useful related work. */
export function ChatSummary({ trigger, ...props }: SummaryProps & { trigger: ReactElement }) {
  const { sidebar = false } = props;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        const focused = popup.current?.contains(document.activeElement) === true;
        if (details.reason === "trigger-hover") {
          // Base UI disables tab navigation for hover opens. Control visibility here
          // so a pointer leaving the card also cannot dismiss a focused link.
          details.cancel();
          if (!next && focused) return;
        }
        if (details.reason === "escape-key" && focused) anchor.current?.focus();
        setOpen(details.reason === "trigger-press" ? !sidebar : next);
      }}
    >
      <PopoverTrigger
        ref={(node) => {
          anchor.current = node;
        }}
        render={trigger}
        nativeButton={!sidebar}
        {...(sidebar && { role: "link" })}
        openOnHover
        delay={sidebar ? 500 : 200}
        closeDelay={300}
        onFocus={() => {
          setOpen(true);
        }}
      />
      <PopoverContent
        ref={popup}
        initialFocus={false}
        finalFocus={false}
        align="start"
        alignOffset={sidebar ? 4 : 0}
        side={sidebar ? "right" : "bottom"}
        density="compact"
        className={
          sidebar
            ? "sidebar-chat-preview chat-summary-card"
            : "chat-title-card chat-summary-card font-normal"
        }
        aria-label={sidebar ? "Chat preview" : "Chat summary"}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("a")) setOpen(false);
        }}
      >
        <ScrollArea
          viewportClassName="max-h-[min(var(--available-height),calc(100dvh-24px))]"
          contentClassName="p-3"
        >
          <SummaryContent {...props} />
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

function SummaryContent({
  chat,
  title,
  projectLink,
  pulls,
  now: suppliedNow,
  sidebar = false,
}: SummaryProps) {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (suppliedNow !== undefined) return;
    const timer = setInterval(() => {
      setClock(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, [suppliedNow]);
  const age = chat ? Math.max(0, (suppliedNow ?? clock) - Date.parse(chat.UpdatedAt)) : Number.NaN;
  let relative = "";
  if (Number.isFinite(age)) {
    if (age < 60_000) relative = "Just now";
    else if (age < 3_600_000) relative = `${Math.floor(age / 60_000)}m ago`;
    else if (age < 86_400_000) relative = `${Math.floor(age / 3_600_000)}h ago`;
    else relative = `${Math.floor(age / 86_400_000)}d ago`;
  }
  return (
    <div className="chat-summary">
      <div className="chat-summary-meta">
        {chat && (
          <span className="chat-summary-id" aria-label={`Chat ID: ${chat.PublicID}`}>
            {chat.PublicID}
          </span>
        )}
        {chat && <ChatModelSummary key={chat.ID} chat={chat} />}
      </div>
      <p className="chat-summary-title">{title}</p>
      {projectLink}
      <div className="chat-summary-footer">
        <span title={chat && chatStatus(chat).description}>
          {chat ? chatStatus(chat).label : "Loading"}
        </span>
        {chat && relative && (
          <time dateTime={chat.UpdatedAt} title={new Date(chat.UpdatedAt).toLocaleString()}>
            {relative}
          </time>
        )}
        {!sidebar && (pulls?.items.length ?? 0) > 0 && <PullCount pulls={pulls?.items ?? []} />}
      </div>
      {sidebar && ((pulls?.items.length ?? 0) > 0 || (pulls?.error ?? "") !== "") && (
        <section aria-label="Pull requests" className="chat-summary-section">
          <p className="chat-summary-section-label">Pull requests</p>
          <PullList summary={pulls} chat={chat} />
        </section>
      )}
      {chat?.subagents && chat.subagents.length > 0 && (
        <section aria-label="Subagents" className="chat-summary-section">
          <p className="chat-summary-section-label">Subagents</p>
          <ul className="space-y-1">
            {chat.subagents.map((agent) => (
              <li key={agent.id}>
                <a
                  href={`#chats/${chat.PublicID}?subagent=${encodeURIComponent(agent.id)}`}
                  onClick={(event) => {
                    // Switching tabs within this chat should not add another Back step.
                    if (
                      window.location.hash.split("?")[0] === `#chats/${chat.PublicID}` &&
                      event.button === 0 &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      !event.shiftKey &&
                      !event.altKey
                    ) {
                      event.preventDefault();
                      window.location.replace(event.currentTarget.href);
                    }
                  }}
                  className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <TreeStructureIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block wrap-anywhere">{agent.title || "Delegated task"}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {agent.model && agent.model.model !== "" && (
                        <span
                          className="inline-flex min-w-0 items-center gap-1"
                          title={agent.model.model}
                        >
                          <ModelIcon
                            provider={agent.model.provider}
                            model={agent.model.model}
                            className="size-3"
                          />
                          <span className="truncate">{modelDisplayName(agent.model.model)}</span>
                        </span>
                      )}
                      <span>Subagent {agent.number}</span>
                      {agent.durationMs !== undefined && (
                        <span className="whitespace-nowrap" title="Latest task duration">
                          {formatDuration(agent.durationMs)}
                        </span>
                      )}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
