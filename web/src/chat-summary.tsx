import { useEffect, useRef, useState, type ReactElement } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@flora/florets";

import { ChatModelSummary } from "./chat-model-summary";
import type { Chat } from "./chat-schemas";
import { chatStatus } from "./chat-status";
import { PullCount, PullList } from "./pull-links";
import type { PullSummary } from "./pull-schemas";

type SummaryProps = {
  chat: Chat | undefined;
  title: string;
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
        <SummaryContent {...props} />
      </PopoverContent>
    </Popover>
  );
}

function SummaryContent({ chat, title, pulls, now: suppliedNow, sidebar = false }: SummaryProps) {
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
      <div className="chat-summary-footer">
        <span title={chat?.StatusReason}>{chat ? chatStatus(chat).label : "Loading"}</span>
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
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
            {chat.subagents.map((agent) => (
              <div key={agent.id} className="contents">
                <dt className="text-muted-foreground">Subagent {agent.number}</dt>
                <dd className="min-w-0 wrap-anywhere">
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
                    className="rounded-sm underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {agent.title || "Delegated task"}
                  </a>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
