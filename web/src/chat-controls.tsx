import { useRef, useState, type ReactNode } from "react";

import {
  TabsTrigger,
  Button,
  ClockIcon,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  XIcon,
  useSidebar,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverDescription,
  GitPullRequestIcon,
  ChevronDownIcon,
  SidebarSimpleIcon,
  ExternalLinkIcon,
  CopyIcon,
} from "@flora/florets";

import { ChatOrganizationActions } from "./chat-organization-actions";
import type { Chat, Usage, ContextUsage } from "./chat-schemas";
import { ChatSummary } from "./chat-summary";
import { ChatViewMenu } from "./chat-view-menu";
import { ContextUsagePopover } from "./context-usage";
import { PullCount, PullList } from "./pull-links";
import type { PullSummary } from "./pull-schemas";
import { RuntimeMenu, StopMachineItem } from "./runtime-controls";

/** Shows saved chat metadata and linked pull requests. */
export function ChatTitle({
  title,
  projectLink,
  chat,
  pulls,
  tabbed = false,
  active = true,
}: {
  tabbed?: boolean;
  active?: boolean;
  title: string;
  projectLink?: ReactNode;
  chat: Chat | undefined;
  pulls: PullSummary | undefined;
}) {
  const titleButton = (
    <Button
      variant={tabbed && active ? "secondary" : "ghost"}
      size="sm"
      className="chat-title inline-flex max-w-full min-w-0 shrink items-center px-2 text-sm font-normal tracking-normal text-foreground! hover:bg-control-hover aria-expanded:bg-control-hover"
      aria-label={title}
    >
      <span className="truncate">{title}</span>
    </Button>
  );
  return (
    <ChatSummary
      chat={chat}
      projectLink={projectLink}
      title={title}
      pulls={pulls}
      trigger={
        tabbed ? (
          <TabsTrigger
            value="chat"
            data-workspace-view="chat"
            variant="control"
            render={titleButton}
          />
        ) : (
          titleButton
        )
      }
    />
  );
}

export { ChatViewMenu } from "./chat-view-menu";

export function ChatHeaderActions({
  chat,
  pulls,
  sideOpen,
  onSideToggle,
  usage,
  diffsOpen,
  onDiffsChange,
  onFilesOpen,
  filesOpen,
  overviewActive,
}: {
  chat: Chat | undefined;
  pulls: PullSummary | undefined;
  sideOpen: boolean;
  onSideToggle: () => void;
  usage: Usage | undefined;
  diffsOpen: boolean;
  onDiffsChange: (open: boolean) => void;
  onFilesOpen: () => void;
  filesOpen: boolean;
  overviewActive: boolean;
}) {
  const { isMobile } = useSidebar();
  const [usageOpen, setUsageOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const [copyState, setCopyState] = useState("Copy link");
  const costUnavailable = usage?.costUSD === undefined || usage.costUSD === null;
  const refreshFailed =
    usage?.collection === "history_unavailable" || usage?.collection === "runtime_stopped";
  const cost = usage?.costUSD;
  let costLabel = "Usage";
  if (cost !== undefined && cost !== null) {
    costLabel = cost > 0 && cost < 0.01 ? "<$0.01" : `$${cost.toFixed(2)}`;
  }
  // Keep the drawer open if the phone rotates to a wider layout.
  const showDrawer = isMobile || usageOpen;
  const Description = showDrawer ? DrawerDescription : PopoverDescription;
  const usageDetails = (
    <>
      {refreshFailed && (
        <Description>
          {usage.steps > 0 ? "Showing saved usage. Couldn’t refresh." : "Couldn’t refresh usage."}
        </Description>
      )}
      {!refreshFailed && costUnavailable && <Description>No usage yet.</Description>}
      {usage && usage.steps > 0 && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          {(
            [
              ["Input tokens", usage.input],
              ["Output tokens", usage.output],
              ["Reasoning tokens", usage.reasoning],
              ["Cache read", usage.cacheRead],
              ["Cache write", usage.cacheWrite],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="text-right tabular-nums">{value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
  async function copyLink() {
    try {
      const link = new URL(window.location.href);
      if (chat) {
        const query = link.hash.includes("?") ? `?${link.hash.split("?")[1]}` : "";
        link.hash = `chats/${chat.PublicID}${query}`;
      }
      await navigator.clipboard.writeText(link.href);
      setCopyState("Link copied");
    } catch {
      setCopyState("Could not copy link");
    }
  }
  return (
    <>
      <ChatViewMenu
        chatID={chat?.ID}
        pulls={pulls}
        diffsOpen={diffsOpen}
        onDiffsChange={onDiffsChange}
        onFilesOpen={onFilesOpen}
        filesOpen={filesOpen}
        overviewActive={overviewActive}
      />
      <span className="ml-auto" />
      {showDrawer ? (
        <Drawer open={usageOpen} onOpenChange={setUsageOpen} showSwipeHandle>
          <DrawerContent finalFocus={more}>
            <DrawerHeader className="flex-row items-center justify-between pt-2">
              <DrawerTitle>Model usage</DrawerTitle>
              <DrawerClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
                <XIcon />
              </DrawerClose>
            </DrawerHeader>
            <div className="flex flex-col gap-3 overflow-y-auto px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
              {!costUnavailable && <p>Estimated cost {costLabel}</p>}
              {usageDetails}
            </div>
          </DrawerContent>
        </Drawer>
      ) : (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="compact"
                aria-label="Estimated chat cost"
                title={costUnavailable ? "Model usage" : `Estimated cost: ${costLabel}`}
              />
            }
          >
            {costLabel}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72">
            <PopoverTitle className="text-base font-semibold">Model usage</PopoverTitle>
            {usageDetails}
          </PopoverContent>
        </Popover>
      )}
      <ChatOrganizationActions chat={chat} label="More chat actions" triggerRef={more}>
        {isMobile && (
          <DropdownMenuItem
            onClick={() => {
              setUsageOpen(true);
            }}
          >
            <ClockIcon />
            Usage
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          nativeButton={false}
          render={
            <a href={window.location.hash} target="_blank" rel="noreferrer">
              <ExternalLinkIcon />
              Open in new tab
            </a>
          }
        />
        <DropdownMenuItem
          onClick={() => {
            void copyLink();
          }}
        >
          <CopyIcon />
          {copyState}
        </DropdownMenuItem>
        {chat && <StopMachineItem key={chat.ID} id={chat.ID} />}
        <DropdownMenuSeparator />
      </ChatOrganizationActions>
      {!sideOpen && <SidePanelToggle open={false} onClick={onSideToggle} />}
    </>
  );
}

/** Runtime actions use saved chat state; context uses the latest reported model call. */
export function ChatComposerFooter({
  id,
  contextUsage,
  busy,
  onControl,
}: {
  id: string;
  contextUsage: ContextUsage | undefined;
  busy: boolean;
  blocked: boolean;
  stopped: boolean;
  onControl: (action: "interrupt" | "stop") => void;
}) {
  return (
    <div className="composer-runtime flex items-center gap-1 px-2 py-0.5 text-muted-foreground">
      <RuntimeMenu
        key={id}
        id={id}
        onStop={() => {
          onControl("stop");
        }}
        disabled={busy}
      />
      <ContextUsagePopover key={`context-${id}`} id={id} usage={contextUsage} />
    </div>
  );
}

export function ChatReviewStrip({
  children,
  pulls,
}: {
  children: ReactNode;
  pulls: PullSummary | undefined;
}) {
  const [open, setOpen] = useState(false);
  const count = pulls?.items.length ?? 0;
  return (
    <div className="composer-review flex flex-col items-center gap-1.5 pb-1.5">
      <div className="composer-accessories flex min-h-7 items-center justify-center gap-1.5">
        {children}
        {(count > 0 || (pulls?.error ?? "") !== "") && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant="secondary"
                  size="sm"
                  className="composer-accessory group h-7 gap-1.5 border border-border px-2.5 text-xs [&_svg]:size-[13px]!"
                  aria-label={`Linked pull requests${pulls ? ` (${count})` : ""}`}
                >
                  {count > 0 ? <PullCount pulls={pulls?.items ?? []} /> : <GitPullRequestIcon />}
                  <ChevronDownIcon
                    className="rotate-180 text-muted-foreground group-aria-expanded:rotate-0"
                    aria-hidden="true"
                  />
                </Button>
              }
            />
            <PopoverContent
              onClickCapture={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest("a[data-pr-state]") &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.shiftKey &&
                  !event.altKey
                ) {
                  setOpen(false);
                }
              }}
              side="top"
              align="center"
              density="compact"
              className="max-h-[50dvh] w-96! max-w-[calc(100vw-24px)]!"
            >
              <PopoverTitle>Linked pull requests</PopoverTitle>
              <PopoverDescription className="sr-only">
                Saved GitHub pull requests for this chat.
              </PopoverDescription>
              <PullList summary={pulls} />
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}

export { ChatTurnNavigation } from "./chat-turn-navigation";

export { ChatPullContext as ChatPullProvider } from "./pull-context";

export function SidePanelToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={open ? "Close side panel" : "Open side panel"}
      title={open ? "Close side panel" : "Open side panel"}
      aria-expanded={open}
      onClick={onClick}
    >
      <SidebarSimpleIcon mirrored />
    </Button>
  );
}
